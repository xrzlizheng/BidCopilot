"""限流退避的纯函数测试：调度器据此推迟下一次同步尝试。"""

from datetime import UTC, datetime, timedelta

from app.modules.opportunities.subscriptions import (
    RATE_LIMIT_BACKOFF_BASE,
    RATE_LIMIT_BACKOFF_MAX_FACTOR,
    _looks_rate_limited,
    rate_limit_backoff_deadline,
)

NOW = datetime(2026, 12, 14, 12, 0, tzinfo=UTC)


def test_rate_limited_source_status_is_detected() -> None:
    assert _looks_rate_limited("rate_limited", None) is True


def test_chinese_and_english_rate_limit_messages_are_detected() -> None:
    assert _looks_rate_limited("failed", "ip 限制") is True
    assert _looks_rate_limited("failed", "KeepRisk request failed: 429 rate limit") is True
    assert _looks_rate_limited("failed", "KeepRisk request failed: ReadTimeout") is False
    assert _looks_rate_limited("succeeded", None) is False


def test_deadline_is_double_interval_after_rate_limit() -> None:
    deadline = rate_limit_backoff_deadline(
        last_run_at=NOW,
        interval_minutes=60,
        status="failed",
        error_message="ip 限制",
    )
    assert deadline == NOW + timedelta(minutes=60 * RATE_LIMIT_BACKOFF_BASE)


def test_deadline_grows_exponentially_with_consecutive_failures() -> None:
    factors = []
    for failures in (1, 2, 3, 4):
        deadline = rate_limit_backoff_deadline(
            last_run_at=NOW,
            interval_minutes=60,
            status="failed",
            error_message="ip 限制",
            consecutive_failures=failures,
        )
        factors.append(int((deadline - NOW).total_seconds() // 60))
    # 1 次失败 → 2×，2 次 → 4×，3 次 → 8×，4 次 → 仍封顶 8×（120/240/480/480 分钟）
    assert factors == [120, 240, 480, 480]


def test_deadline_caps_at_max_factor() -> None:
    deadline = rate_limit_backoff_deadline(
        last_run_at=NOW,
        interval_minutes=60,
        status="failed",
        error_message="ip 限制",
        consecutive_failures=20,
    )
    assert deadline == NOW + timedelta(minutes=60 * RATE_LIMIT_BACKOFF_MAX_FACTOR)


def test_no_deadline_for_non_rate_limit_failures() -> None:
    assert (
        rate_limit_backoff_deadline(
            last_run_at=NOW,
            interval_minutes=60,
            status="failed",
            error_message="KeepRisk request failed: ReadTimeout",
        )
        is None
    )


def test_no_deadline_without_previous_run() -> None:
    assert (
        rate_limit_backoff_deadline(
            last_run_at=None,
            interval_minutes=60,
            status="rate_limited",
            error_message=None,
        )
        is None
    )
