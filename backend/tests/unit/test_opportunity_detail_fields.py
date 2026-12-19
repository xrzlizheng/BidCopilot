from app.modules.opportunities.detail_fields import extract_project_code


def test_extracts_code_behind_parenthetical() -> None:
    """真实合同公告：项目编号后跟长括注，编号在冒号之后。"""
    text = (
        "三、项目编号（或政府采购计划编号、采购计划备案文号等，如有）："
        "JH26-210600-03002\n四、项目名称：某市中心血站检测试剂采购项目\n"
    )
    assert extract_project_code(text) == "JH26-210600-03002"


def test_extracts_code_with_hyphens_and_slash() -> None:
    assert (
        extract_project_code("项目编号：SZJT-2026-0815/02 采购人：某局")
        == "SZJT-2026-0815/02"
    )


def test_ignores_placeholder_and_chinese_values() -> None:
    # 「见附件」「另见」这类中文说明不是编号，必须返回 None 而不是把中文当编号
    assert extract_project_code("项目编号：见附件一") is None
    assert extract_project_code("项目编号：详见招标公告正文第 3 页") is None
    assert extract_project_code("项目编号：") is None
    assert extract_project_code("") is None
    assert extract_project_code(None) is None


def test_ignores_pure_letters_without_digit() -> None:
    assert extract_project_code("项目编号：ABCDEFG") is None


def test_does_not_cross_line_break() -> None:
    text = "项目编号：\nJH26-210600-03002"
    assert extract_project_code(text) is None


def test_ignores_contract_number_only() -> None:
    """只有「合同编号」时不冒充项目编号。"""
    text = "一、合同编号：JH26-210600-03002-005-001\n"
    assert extract_project_code(text) is None
