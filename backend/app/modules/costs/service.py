import hashlib
import json
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import SessionLocal
from app.modules.costs.models import CostLedger
from app.modules.opportunities.models import SourceSyncRun

FAILED_STATUSES = {"failed"}


def query_hash(value: Any) -> str:
    canonical = json.dumps(value, ensure_ascii=False, sort_keys=True, default=str)
    return hashlib.sha256(canonical.encode()).hexdigest()


async def record_gateway_call(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    pcode: str,
    operation: str,
    status: str,
    order_no: str | None,
    charged: bool,
    rows: int,
    query_hash_value: str | None = None,
    resource_type: str | None = None,
    resource_id: str | None = None,
    created_by: UUID | None = None,
) -> CostLedger:
    entry = CostLedger(
        tenant_id=tenant_id,
        pcode=pcode,
        operation=operation,
        status=status,
        order_no=order_no,
        charged=charged,
        rows=rows,
        query_hash=query_hash_value,
        resource_type=resource_type,
        resource_id=resource_id,
        created_by=created_by,
    )
    # 独立 session 记账：orderNo 重复时不污染调用方的业务事务。
    async with SessionLocal() as ledger_session:
        # 没有订单号（限流/不可用等失败）时唯一索引不生效，改按
        # (tenant, resource_type, resource_id, operation) 去重：
        # 同步服务提前记账后，路由层再记同一次调用会命中这里返回既有行。
        if order_no is None and resource_id:
            existing = (
                await ledger_session.execute(
                    select(CostLedger).where(
                        CostLedger.tenant_id == tenant_id,
                        CostLedger.order_no.is_(None),
                        CostLedger.resource_type == resource_type,
                        CostLedger.resource_id == resource_id,
                        CostLedger.operation == operation,
                    )
                )
            ).scalars().first()
            if existing is not None:
                return existing
        ledger_session.add(entry)
        try:
            await ledger_session.commit()
        except IntegrityError:
            await ledger_session.rollback()
            existing = (
                await ledger_session.execute(
                    select(CostLedger).where(
                        CostLedger.tenant_id == tenant_id,
                        CostLedger.order_no == order_no,
                    )
                )
            ).scalar_one_or_none()
            if existing is not None:
                return existing
            raise
        await ledger_session.refresh(entry)
    return entry


def _failed(status: str) -> bool:
    return status in FAILED_STATUSES or status not in {"ok", "empty", "succeeded"}


async def data_ops_summary(session: AsyncSession, tenant_id: UUID, days: int) -> dict[str, Any]:
    since = datetime.now(UTC) - timedelta(days=days)
    cost_rows = list(
        (
            await session.execute(
                select(CostLedger)
                .where(CostLedger.tenant_id == tenant_id, CostLedger.created_at >= since)
                .order_by(CostLedger.created_at.desc())
            )
        )
        .scalars()
        .all()
    )
    sync_rows = list(
        (
            await session.execute(
                select(SourceSyncRun)
                .where(SourceSyncRun.tenant_id == tenant_id, SourceSyncRun.created_at >= since)
                .order_by(SourceSyncRun.created_at.desc())
            )
        )
        .scalars()
        .all()
    )

    by_pcode: dict[str, dict[str, Any]] = {}
    by_day: dict[str, dict[str, Any]] = {}
    # 接入未配置时的失败（error_code=config_missing）根本没有发起网关请求，
    # 不能计入「调用次数 / 失败调用（网关接口）」；单独计数供界面说明。
    run_by_id = {str(run.id): run for run in sync_rows}
    config_missing_calls = 0
    effective_rows = []
    for row in cost_rows:
        run = (
            run_by_id.get(row.resource_id)
            if row.resource_type == "source_sync_run" and row.resource_id
            else None
        )
        if run is not None and run.error_code == "config_missing":
            config_missing_calls += 1
            continue
        effective_rows.append(row)
        bucket = by_pcode.setdefault(
            row.pcode,
            {"pcode": row.pcode, "calls": 0, "charged_calls": 0, "failed_calls": 0, "rows": 0},
        )
        bucket["calls"] += 1
        bucket["charged_calls"] += 1 if row.charged else 0
        bucket["failed_calls"] += 1 if _failed(row.status) else 0
        bucket["rows"] += row.rows
        day = row.created_at.strftime("%Y-%m-%d")
        day_bucket = by_day.setdefault(day, {"date": day, "calls": 0, "charged_calls": 0})
        day_bucket["calls"] += 1
        day_bucket["charged_calls"] += 1 if row.charged else 0

    sources: dict[tuple[str, str], dict[str, Any]] = {}
    for run in sync_rows:
        key = (run.source, run.pcode)
        bucket = sources.setdefault(
            key,
            {
                "source": run.source,
                "pcode": run.pcode,
                "runs": 0,
                "succeeded": 0,
                "failed": 0,
                # 接入未配置：同步流程已执行，但没有发起网关调用，单独计数。
                "not_started": 0,
                # 仍在执行 / 异常中断但未被清扫的 run 单独计数，不再混进「失败」。
                "in_flight": 0,
                "last_status": None,
                "last_error": None,
                "last_failed_error": None,
                "last_failed_at": None,
                "last_not_started_error": None,
                "last_not_started_at": None,
                # 供前端「重跑」定位原始查询
                "last_failed_run_id": None,
                "last_run_at": None,
            },
        )
        bucket["runs"] += 1
        if run.error_code == "config_missing":
            bucket["not_started"] += 1
            if bucket["last_not_started_at"] is None:
                bucket["last_not_started_at"] = run.created_at
                bucket["last_not_started_error"] = run.error_message
        elif run.status == "succeeded":
            bucket["succeeded"] += 1
        elif run.status in {"queued", "running"}:
            bucket["in_flight"] += 1
        else:
            bucket["failed"] += 1
            if bucket["last_failed_at"] is None:
                bucket["last_failed_at"] = run.created_at
                bucket["last_failed_error"] = run.error_message
                bucket["last_failed_run_id"] = str(run.id)
        if bucket["last_run_at"] is None:
            bucket["last_run_at"] = run.created_at
            bucket["last_status"] = run.status
            bucket["last_error"] = run.error_message
    source_list = []
    for bucket in sources.values():
        # 成功率只描述真正发起过的调用；未配置与进行中都不进入分母。
        bucket["attempted"] = bucket["succeeded"] + bucket["failed"]
        bucket["success_rate"] = (
            round(bucket["succeeded"] / bucket["attempted"] * 100, 1)
            if bucket["attempted"]
            else 0.0
        )
        source_list.append(bucket)

    return {
        "period_days": days,
        "costs": {
            "total_calls": len(effective_rows),
            "charged_calls": sum(1 for row in effective_rows if row.charged),
            "failed_calls": sum(1 for row in effective_rows if _failed(row.status)),
            "rows": sum(row.rows for row in effective_rows),
            "config_missing_calls": config_missing_calls,
            "by_pcode": sorted(by_pcode.values(), key=lambda item: item["calls"], reverse=True),
            "by_day": sorted(by_day.values(), key=lambda item: item["date"]),
            "recent": [
                {
                    "pcode": row.pcode,
                    "operation": row.operation,
                    "status": row.status,
                    "order_no": row.order_no,
                    "charged": row.charged,
                    "rows": row.rows,
                    "created_at": row.created_at,
                }
            for row in effective_rows[:50]
            ],
        },
        "sources": sorted(source_list, key=lambda item: item["source"]),
    }
