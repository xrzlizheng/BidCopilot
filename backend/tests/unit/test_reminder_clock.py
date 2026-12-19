from datetime import UTC, datetime, timedelta
from unittest.mock import AsyncMock, MagicMock
from uuid import uuid4

import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.identity.models import User
from app.modules.projects import reminders
from app.modules.projects.models import BidProject, ProjectReadinessItem, ProjectReminder

NOW = datetime(2026, 12, 19, 13, 30, tzinfo=UTC)


@pytest.mark.parametrize(
    "entry",
    [
        {"at": "2026年12月26日"},
        {"deadline_at": "2026-12-26"},
        {"at": "2026-12-26", "deadline_at": "2026-12-26T25:00"},
        {"deadline_at": "2026-12-26T10:30", "needs_confirmation": True},
        {"deadline_at": "2026-12-26T10:30", "relative_days": 7},
        {"deadline_at": "2026-12-26T10:30", "resolved_from": "公告发布日"},
    ],
)
def test_timeline_never_invents_a_deadline_from_date_or_estimate(entry) -> None:
    assert reminders._parse_node_time(entry) is None


@pytest.mark.parametrize("raw", ["2026-12-26T00:00", "2026-12-25T16:00:00Z", "2026-12-26 00:00+08:00"])
def test_timeline_respects_explicit_clock_and_timezone(raw) -> None:
    assert reminders._parse_node_time({"deadline_at": raw}) == datetime(2026, 12, 25, 16, tzinfo=UTC)


@pytest.fixture
def clock(monkeypatch):
    project = BidProject(
        id=uuid4(), tenant_id=uuid4(), owner_id=uuid4(), name="投标项目",
        internal_deadline=NOW - timedelta(days=1),
    )
    history: list[ProjectReminder] = []
    session = AsyncMock(spec=AsyncSession)
    notify = AsyncMock()
    monkeypatch.setattr(reminders.NotificationService, "notify", notify)

    def execute(statement):
        result = MagicMock()
        model = statement.column_descriptions[0]["entity"]
        if model is BidProject:
            result.scalars.return_value = [project]
        elif model is User:
            result.scalars.return_value = [project.owner_id]
        elif model is ProjectReadinessItem:
            result.scalars.return_value = [ProjectReadinessItem(
                owner_id=project.owner_id, collaborator_ids=[str(uuid4())],
            )]
        elif model is ProjectReminder:
            params = statement.compile().params
            rows = [
                row for row in history
                if row.node == params.get("node_1", row.node)
                and row.offset_days == params.get("offset_days_1", row.offset_days)
            ]
            result.scalars.return_value = rows
            result.scalar_one.return_value = next(iter(rows), None)
        else:
            result.scalar_one_or_none.return_value = None
            result.scalars.return_value = []
        return result

    session.execute.side_effect = execute
    session.add.side_effect = history.append

    async def scan(at=NOW):
        return await reminders.scan_due_project_reminders(
            session, now=at, tenant_id=project.tenant_id
        )

    return project, history, notify, scan


async def test_each_node_counts_down_to_its_own_deadline(clock) -> None:
    project, _, notify, scan = clock
    project.bid_deadline = NOW + timedelta(days=6, hours=23)
    project.internal_deadline = None  # 默认内部缓冲 2 天
    await scan()
    messages = {c.kwargs["notification_type"]: c.kwargs for c in notify.await_args_list}
    bid = messages["project_reminder:bid_deadline"]
    assert "还有 6 天 23 小时" in bid["title"]
    assert "2026-12-26 20:30" in bid["body"]
    internal = messages["project_reminder:internal_deadline"]
    assert "还有 4 天 23 小时" in internal["title"]
    assert "2026-12-24 20:30" in internal["body"]


@pytest.mark.parametrize(
    ("remaining", "offset", "countdown"),
    [
        (timedelta(days=7), 7, "7 天"),
        (timedelta(days=3), 3, "3 天"),
        (timedelta(days=2, hours=23), 3, "2 天 23 小时"),
        (timedelta(days=1), 1, "1 天"),
        (timedelta(hours=5, minutes=42), 1, "5 小时 42 分钟"),
        (timedelta(minutes=7), 1, "7 分钟"),
        (timedelta(seconds=20), 1, "不足 1 分钟"),
    ],
)
async def test_late_creation_uses_only_current_window(clock, remaining, offset, countdown) -> None:
    project, history, notify, scan = clock
    project.bid_deadline = NOW + remaining
    assert await scan() == 1
    assert await scan() == 0
    notify.assert_awaited_once()
    assert countdown in notify.await_args.kwargs["title"]
    assert [row.offset_days for row in history] == [offset]


@pytest.mark.parametrize("remaining", [timedelta(days=8), timedelta(), timedelta(seconds=-1)])
async def test_no_initial_reminder_outside_window_or_at_deadline(clock, remaining) -> None:
    project, history, notify, scan = clock
    project.bid_deadline = NOW + remaining
    assert await scan() == 0
    notify.assert_not_awaited()
    assert history == []


async def test_same_window_change_corrects_once_even_when_moved_back(clock) -> None:
    project, history, notify, scan = clock
    original = NOW + timedelta(days=6, hours=23)
    project.bid_deadline = original
    assert await scan() == 1
    project.bid_deadline = original.astimezone(reminders.CST)
    assert await scan() == 0
    for due in (original - timedelta(days=1), original, original + timedelta(minutes=30)):
        project.bid_deadline = due
        assert await scan() == 1
        assert await scan() == 0
        assert "更正" in notify.await_args.kwargs["title"]
        assert due.astimezone(reminders.CST).strftime("%Y-%m-%d %H:%M") in notify.await_args.kwargs["body"]
        assert len(history) == 1
        assert history[0].scheduled_at == due - timedelta(days=7)
        assert history[0].attempts == 1
    assert notify.await_count == 4


async def test_cross_window_reversion_is_a_new_correction_even_on_same_tick(clock) -> None:
    project, _, notify, scan = clock
    for days in (6, 2, 6, 2):
        project.bid_deadline = NOW + timedelta(days=days)
        assert await scan() == 1
        assert await scan() == 0
    assert sum("更正" in call.kwargs["title"] for call in notify.await_args_list) == 3


async def test_failed_correction_retries_once_due_but_new_date_resets_backoff(clock) -> None:
    project, history, notify, scan = clock
    project.bid_deadline = NOW + timedelta(days=6)
    assert await scan() == 1
    project.bid_deadline -= timedelta(hours=1)
    notify.side_effect = RuntimeError("failed to notify")
    assert await scan() == 0
    assert await scan() == 0
    assert history[0].status == "failed" and history[0].attempts == 1
    for hours in (1, 2, 3):
        assert await scan(NOW + timedelta(hours=hours)) == 0
    assert history[0].attempts == 3 and notify.await_count == 4
    project.bid_deadline += timedelta(hours=2)
    notify.side_effect = None
    assert await scan(NOW + timedelta(hours=3)) == 1
    assert await scan(NOW + timedelta(hours=3)) == 0
    assert "更正" in notify.await_args.kwargs["title"]
    assert history[0].status == "sent" and history[0].attempts == 1


async def test_extension_outside_window_does_not_consume_later_reminder(clock) -> None:
    project, _, notify, scan = clock
    project.bid_deadline = NOW + timedelta(days=6)
    assert await scan() == 1
    project.bid_deadline = NOW + timedelta(days=12)
    assert await scan() == 1
    assert "更正" in notify.await_args.kwargs["title"]
    assert await scan() == 0
    for days in (7, 3, 1):
        at = project.bid_deadline - timedelta(days=days)
        assert await scan(at) == 1
        assert await scan(at) == 0
        assert "更正" not in notify.await_args.kwargs["title"]
        assert f"还有 {days} 天" in notify.await_args.kwargs["title"]
    assert notify.await_count == 5


@pytest.mark.parametrize("until_window", [timedelta(days=5), timedelta(minutes=30)])
async def test_failed_early_correction_does_not_block_only_configured_window(
    clock, monkeypatch, until_window,
) -> None:
    monkeypatch.setitem(reminders.DEFAULT_SETTINGS, "offsets", [7])
    project, history, notify, scan = clock
    project.bid_deadline = NOW + timedelta(days=6)
    assert await scan() == 1
    window = NOW + until_window
    project.bid_deadline = window + timedelta(days=7)
    notify.side_effect = RuntimeError("early correction failed")
    for hour in range(4):
        at = NOW + timedelta(hours=hour)
        if at < window:
            assert await scan(at) == 0
    # 进入窗口前，可能已经用完三次重试，也可能还在一小时退避期。
    failures = 3 if until_window.days else 1
    assert history[0].attempts == failures
    assert notify.await_count == 1 + failures
    notify.side_effect = None
    assert await scan(window) == 1
    assert await scan(window) == 0
    assert history[0].status == "sent" and history[0].attempts == 1
    assert "还有 7 天" in notify.await_args.kwargs["title"]


async def test_window_gets_its_own_bounded_retries_after_failed_early_correction(clock) -> None:
    project, history, notify, scan = clock
    project.bid_deadline = NOW + timedelta(days=6)
    assert await scan() == 1
    project.bid_deadline = NOW + timedelta(days=12)
    notify.side_effect = RuntimeError("unavailable")
    for start in (NOW, NOW + timedelta(days=5)):
        for hour in (0, 1, 2, 3):
            assert await scan(start + timedelta(hours=hour)) == 0
            assert history[0].attempts == min(hour + 1, 3)
    assert notify.await_count == 1 + 3 + 3
