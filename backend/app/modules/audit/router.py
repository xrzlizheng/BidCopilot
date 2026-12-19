from uuid import UUID

from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import get_session
from app.modules.audit.models import AuditEvent
from app.modules.audit.schemas import AuditEventResponse
from app.modules.audit.service import AuditService, summarize_missing_ranges
from app.modules.identity.deps import require_permission
from app.modules.identity.models import User
from app.modules.identity.schemas import CurrentUser

router = APIRouter(prefix="/api/v1/audit", tags=["audit"])


def _contains_pattern(value: str) -> str:
    """把用户输入当字面量做包含匹配：转义 LIKE 通配符，避免 `%` 扫全表。"""
    escaped = value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return f"%{escaped.strip()}%"


@router.get("/events")
async def list_events(
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=50, ge=1, le=200),
    action: str | None = None,
    resource_type: str | None = None,
    # 按操作人筛选：排查「某人都做了哪些操作」是审计的常见诉求，翻页找不可用。
    actor_id: UUID | None = None,
    user: CurrentUser = Depends(require_permission("audit:read")),
    session: AsyncSession = Depends(get_session),
) -> dict[str, object]:
    base = select(AuditEvent).where(AuditEvent.tenant_id == user.tenant_id)
    # 未筛选总量：前端要在「筛选后 0 条」时告诉用户本来有多少条。
    # 早前由前端再发一次不带筛选的请求，等于每次筛选都多打一次库，这里一并返回。
    unfiltered_total = (
        await session.execute(
            select(func.count())
            .select_from(AuditEvent)
            .where(AuditEvent.tenant_id == user.tenant_id)
        )
    ).scalar_one()
    count_statement = (
        select(func.count()).select_from(AuditEvent).where(AuditEvent.tenant_id == user.tenant_id)
    )
    if action:
        pattern = _contains_pattern(action)
        base = base.where(AuditEvent.action.ilike(pattern, escape="\\"))
        count_statement = count_statement.where(AuditEvent.action.ilike(pattern, escape="\\"))
    if resource_type:
        pattern = _contains_pattern(resource_type)
        base = base.where(AuditEvent.resource_type.ilike(pattern, escape="\\"))
        count_statement = count_statement.where(
            AuditEvent.resource_type.ilike(pattern, escape="\\")
        )
    if actor_id is not None:
        base = base.where(AuditEvent.actor_id == actor_id)
        count_statement = count_statement.where(AuditEvent.actor_id == actor_id)
    total = (await session.execute(count_statement)).scalar_one()
    events = (
        (
            await session.execute(
                base.order_by(AuditEvent.seq.desc()).offset((page - 1) * page_size).limit(page_size)
            )
        )
        .scalars()
        .all()
    )
    # 操作人可读化：actor_id 只是 UUID，审计页要能看出是谁操作的。
    # 只在本页涉及的 actor 里查一次用户表，避免逐条 JOIN 或 N+1。
    # 查不到映射说明账号已被删除——审计要保留历史，前端显示「已删除用户」而不是裸 UUID。
    actor_ids = {event.actor_id for event in events if event.actor_id}
    actors: dict[str, dict[str, str]] = {}
    if actor_ids:
        rows = (
            await session.execute(
                select(User.id, User.email, User.display_name, User.status).where(
                    User.tenant_id == user.tenant_id, User.id.in_(actor_ids)
                )
            )
        ).all()
        actors = {
            str(row.id): {
                "email": row.email,
                "display_name": row.display_name,
                "status": row.status,
            }
            for row in rows
        }
    return {
        "items": [AuditEventResponse.model_validate(event) for event in events],
        "actors": actors,
        "total": total,
        "unfiltered_total": unfiltered_total,
        "page": page,
        "page_size": page_size,
    }


@router.get("/verify")
async def verify_events(
    user: CurrentUser = Depends(require_permission("audit:read")),
    session: AsyncSession = Depends(get_session),
) -> dict[str, object]:
    events = (
        await session.execute(
            select(func.count())
            .select_from(AuditEvent)
            .where(AuditEvent.tenant_id == user.tenant_id)
        )
    ).scalar_one()
    valid, first_bad_seq, missing_ranges = await AuditService(session).verify_chain_details(
        user.tenant_id
    )
    return {
        "valid": valid,
        "events": events,
        "first_bad_seq": first_bad_seq,
        **summarize_missing_ranges(missing_ranges),
    }
