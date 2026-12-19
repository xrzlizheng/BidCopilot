"""大纲去重：评分项已含「服务承诺」时不再追加固定章节。"""

from app.modules.generation.service import needs_commitment_section


def test_skips_when_scoring_section_already_covers_commitment() -> None:
    assert needs_commitment_section(["投标函", "资格证明文件", "技术方案响应", "服务承诺响应"]) is False


def test_adds_when_no_commitment_chapter_exists() -> None:
    assert needs_commitment_section(["投标函", "资格证明文件", "技术方案响应"]) is True


def test_blank_titles_do_not_count() -> None:
    assert needs_commitment_section(["投标函", ""]) is True
