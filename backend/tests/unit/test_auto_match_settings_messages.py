"""自动匹配设置：阈值重叠必须给出可读的中文错误。"""

import pytest

from app.core.errors import ValidationAppError
from app.modules.opportunities.auto_match import validate_auto_match_settings


def test_settings_reject_overlapping_thresholds_with_chinese_message() -> None:
    with pytest.raises(ValidationAppError) as excinfo:
        validate_auto_match_settings({"recommend_min_score": 30, "skip_below_score": 40})
    message = str(excinfo.value)
    assert "跳过阈值" in message and "推荐阈值" in message
    assert "skip_below_score" not in message


def test_settings_accept_default_thresholds() -> None:
    settings = validate_auto_match_settings({})
    assert settings["recommend_min_score"] == 60
    assert settings["skip_below_score"] == 30
