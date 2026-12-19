import logging
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

from sqlalchemy import inspect, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.repository import TenantRepository
from app.modules.identity.models import Tenant, User
from app.modules.notifications.service import NotificationService
from app.modules.projects.models import BidProject, ProjectReadinessItem, ProjectReminder
from app.modules.projects.readiness import ReadinessRepository
from app.modules.projects.repository import ProjectRepository
from app.modules.projects.service import get_latest_constraint
from app.modules.system.models import TenantSetting
from app.modules.system.repository import SystemSettingRepository
from app.modules.tender.event_labels import CST
from app.modules.tender.event_labels import explicit_time as _parse_node_time

logger = logging.getLogger("bidcopilot.reminders")
# 显式标注 dict[str, Any]：不标注会推断成 dict[str, object]，
# 后续 list(...)/int(...) 收敛 object 值会触发 mypy call-overload。
DEFAULT_SETTINGS: dict[str, Any] = {"enabled": True, "offsets": [7, 3, 1], "buffer_days": 2}
NODE_LABELS = {
    "bid_deadline": "投标截止",
    "internal_deadline": "内部递交截止",
    "qa_deadline": "答疑截止",
    "deposit_deadline": "保证金截止",
    "opening": "开标",
}
NODE_KEYWORDS = {
    "qa_deadline": ("答疑", "澄清"),
    "deposit_deadline": ("保证金",),
    "opening": ("开标",),
}


class ReminderRepository(TenantRepository[ProjectReminder]):
    model = ProjectReminder


class _RecipientRepository(TenantRepository[User]):
    model = User


async def get_reminder_settings(session: AsyncSession, tenant_id: UUID) -> dict[str, Any]:
    row = (
        await session.execute(
            SystemSettingRepository(session, tenant_id).scoped(select(TenantSetting))
            .where(TenantSetting.key == "reminder_settings")
        )
    ).scalar_one_or_none()
    value: dict[str, Any] = dict(DEFAULT_SETTINGS)
    if row is not None and isinstance(row.value, dict):
        value.update(row.value)
    offsets = value.get("offsets")
    if not isinstance(offsets, list):
        offsets = list(DEFAULT_SETTINGS["offsets"])
    value["offsets"] = sorted(
        {
            int(offset)
            for offset in offsets
            if isinstance(offset, (int, float, str)) and str(offset).isdigit() and 0 < int(offset) <= 60
        },
        reverse=True,
    ) or list(DEFAULT_SETTINGS["offsets"])
    try:
        value["buffer_days"] = max(0, min(30, int(value.get("buffer_days", 2))))
    except (TypeError, ValueError):
        value["buffer_days"] = 2
    value["enabled"] = bool(value.get("enabled", True))
    return value


async def resolve_project_nodes(
    session: AsyncSession,
    project: BidProject,
    *,
    buffer_days: int,
) -> dict[str, datetime]:
    nodes: dict[str, datetime] = {}
    if project.bid_deadline is not None:
        nodes["bid_deadline"] = project.bid_deadline
    if project.internal_deadline is not None:
        nodes["internal_deadline"] = project.internal_deadline
    elif project.bid_deadline is not None:
        nodes["internal_deadline"] = project.bid_deadline - timedelta(days=buffer_days)
    constraint = await get_latest_constraint(session, project.tenant_id, project.id)
    timeline = (constraint.payload or {}).get("timeline") if constraint else []
    for node, keywords in NODE_KEYWORDS.items():
        for entry in timeline or []:
            if not isinstance(entry, dict):
                continue
            event = str(entry.get("event") or "")
            if not any(keyword in event for keyword in keywords):
                continue
            value = _parse_node_time(entry)
            if value is not None:
                nodes[node] = value
                break
    return nodes


async def _recipients(
    session: AsyncSession, tenant_id: UUID, project: BidProject
) -> list[UUID]:
    recipients: list[UUID] = []
    if project.owner_id is not None:
        recipients.append(project.owner_id)
    items = list(
        (
            await session.execute(
                ReadinessRepository(session, tenant_id).scoped(select(ProjectReadinessItem))
                .where(ProjectReadinessItem.project_id == project.id)
            )
        ).scalars()
    )
    for item in items:
        if item.owner_id is not None:
            recipients.append(item.owner_id)
        for value in item.collaborator_ids or []:
            try:
                recipients.append(UUID(str(value)))
            except (ValueError, TypeError):
                continue
    # 清单协作者是 JSON 中的 ID，发通知前需校验租户归属，不能只依赖清单本身的租户。
    candidates = list(dict.fromkeys(recipients))
    statement = _RecipientRepository(session, tenant_id).scoped(select(User.id)).where(
        User.id.in_(candidates)
    )
    members = set((await session.execute(statement)).scalars())
    return [user_id for user_id in candidates if user_id in members][:10]


def _countdown(remaining: timedelta) -> str:
    hours, minutes = divmod(remaining.seconds // 60, 60)
    parts = ((remaining.days, "天"), (hours, "小时"), (minutes, "分钟"))
    return " ".join(f"{n} {unit}" for n, unit in parts if n) or "不足 1 分钟"


def _next_reminder(
    rows: list[ProjectReminder], offsets: list[int], due_at: datetime, now: datetime
) -> tuple[int, bool] | None:
    """每个节点只发当前窗口，已通知后改期则用一次更正代替本窗口提醒。"""
    offset = min((d for d in offsets if due_at - now <= timedelta(days=d)), default=None)
    # 旧版可能同一轮发送多档，sent_at 并列时优先检查当前窗口。
    latest = max(
        (row for row in rows if row.sent_at is not None),
        key=lambda row: (row.sent_at, row.offset_days == offset),
        default=None,
    )
    if latest is None or latest.sent_at is None:
        return (offset, False) if offset is not None else None

    # scheduled_at + 偏移量是发出提醒时的截止时间；不能只看唯一键或 sent 状态。
    previous_due = latest.scheduled_at + timedelta(days=latest.offset_days)
    if previous_due != due_at or latest.status != "sent":
        # 延期超过最远窗口也要更正，不能等到新窗口才纠正旧消息。
        return (offset if offset is not None else max(offsets), True)
    if offset is None:
        return None
    # 窗口外发出的更正不占用随后到点的正常提醒。
    if latest.offset_days == offset and latest.sent_at >= latest.scheduled_at:
        return None
    return offset, False


async def _send_reminder(
    session: AsyncSession,
    project: BidProject,
    node: str,
    due_at: datetime,
    recipients: list[UUID],
    *,
    now: datetime,
    correction: bool,
) -> None:
    service = NotificationService(session)
    label = NODE_LABELS.get(node, node)
    prefix = "【时间更正】" if correction else ""
    title = f"{prefix}{label}还有 {_countdown(due_at - now)}：{project.name}"[:200]
    body = (
        f"项目「{project.name}」的{label}{'已调整为' if correction else '为'} "
        f"{due_at.astimezone(CST).strftime('%Y-%m-%d %H:%M')}（北京时间），"
        f"请检查交标自查清单中的阻断项与责任人。"
    )
    for user_id in recipients:
        await service.notify(
            tenant_id=project.tenant_id,
            user_id=user_id,
            notification_type=f"project_reminder:{node}",
            title=title,
            body=body,
            resource_type="bid_project",
            resource_id=str(project.id),
        )


async def _remind_node(
    session: AsyncSession,
    project: BidProject,
    node: str,
    due_at: datetime,
    now: datetime,
    offsets: list[int],
    recipients: list[UUID],
) -> bool:
    tenant_id, project_id = project.tenant_id, project.id
    repo = ReminderRepository(session, tenant_id)
    statement = repo.scoped(select(ProjectReminder)).where(
        ProjectReminder.project_id == project_id, ProjectReminder.node == node
    )
    rows = list((await session.execute(statement)).scalars())
    plan = _next_reminder(rows, offsets, due_at, now)
    if plan is None:
        return False
    offset, correction = plan
    scheduled_at = due_at - timedelta(days=offset)
    row = next((r for r in rows if r.offset_days == offset), None)
    # 延期时提前更正和到窗提醒复用同一行及 scheduled_at，但不共用重试额度或退避。
    key = f"{project_id}:{node}:{offset}"
    if now < scheduled_at:
        key += ":early"
    attempts = 0
    if (
        row is not None
        and row.scheduled_at == scheduled_at
        and row.dedup_key == key
        and row.status != "sent"
    ):
        if row.attempts >= 3 or (row.next_retry_at and row.next_retry_at > now):
            return False
        attempts = row.attempts

    if row is None:
        row = ProjectReminder(
            tenant_id=tenant_id, project_id=project_id, node=node,
            offset_days=offset,
        )
        session.add(row)
    row.dedup_key = key
    row.scheduled_at = scheduled_at
    row.status = "pending"
    row.attempts = attempts + 1
    row.next_retry_at = None
    row.last_error = None
    # notify 会逐收件人提交，先固定本次排期，失败回滚后据此记录重试。
    await session.commit()
    try:
        await _send_reminder(
            session, project, node, due_at, recipients, now=now, correction=correction
        )
        row.status = "sent"
        # 同一时刻连续改期也要能判定哪条是最后一次通知（含跨窗口改回）。
        last_sent = max((r.sent_at for r in rows if r.sent_at is not None), default=None)
        row.sent_at = last_sent + timedelta(microseconds=1) if last_sent and last_sent >= now else now
        await session.commit()
        return True
    except Exception as exc:  # noqa: BLE001
        await session.rollback()
        failed = (
            await session.execute(statement.where(ProjectReminder.offset_days == offset))
        ).scalar_one()
        failed.status = "failed"
        failed.last_error = str(exc)[:500]
        failed.next_retry_at = now + timedelta(hours=1)
        await session.commit()
        logger.exception("project reminder failed: %s", key)
        return False


async def scan_due_project_reminders(
    session: AsyncSession,
    *,
    now: datetime | None = None,
    tenant_id: UUID | None = None,
) -> int:
    now = now or datetime.now(UTC)
    tenant_ids = [tenant_id] if tenant_id is not None else list(
        (await session.execute(select(Tenant.id))).scalars()
    )
    sent = 0
    for current_tenant in tenant_ids:
        settings = await get_reminder_settings(session, current_tenant)
        if not settings["enabled"]:
            continue
        statement = ProjectRepository(session, current_tenant).scoped(select(BidProject)).where(
            BidProject.status == "active",
            BidProject.owner_id.is_not(None),
            (BidProject.bid_deadline.is_not(None) | BidProject.internal_deadline.is_not(None)),
        )
        projects = list((await session.execute(statement.limit(500))).scalars())
        for project in projects:
            # 上次发送失败的 rollback 会使所有已加载项目失效，避免隐式异步 IO。
            if inspect(project).expired:
                await session.refresh(project)
            nodes = await resolve_project_nodes(
                session, project, buffer_days=int(settings["buffer_days"])
            )
            recipients = await _recipients(session, current_tenant, project)
            if not recipients:
                continue
            for node, due_at in nodes.items():
                if due_at.tzinfo is None:
                    due_at = due_at.replace(tzinfo=CST)
                if due_at <= now:
                    continue
                if inspect(project).expired:
                    await session.refresh(project)
                if await _remind_node(
                    session, project, node, due_at, now, settings["offsets"], recipients
                ):
                    sent += 1
    return sent
