"""合同修改的审计字段级 diff。"""

from decimal import Decimal
from types import SimpleNamespace

from app.modules.contracts.records_service import diff_record_fields
from app.modules.contracts.schemas import ContractRecordUpdate


def test_amount_change_records_before_and_after() -> None:
    record = SimpleNamespace(amount=Decimal("4700000.00"), title="某合同")
    changes = diff_record_fields(record, ContractRecordUpdate(amount=Decimal("4900000.00")))
    assert changes == {"amount": ["4700000.00", "4900000.00"]}


def test_unchanged_field_is_not_recorded() -> None:
    record = SimpleNamespace(amount=Decimal("4700000.00"))
    assert diff_record_fields(record, ContractRecordUpdate(amount=Decimal("4700000.00"))) == {}


def test_unset_fields_are_ignored() -> None:
    record = SimpleNamespace(amount=Decimal("4700000.00"), title="某合同")
    changes = diff_record_fields(record, ContractRecordUpdate(title="新标题"))
    assert list(changes) == ["title"]
    assert changes["title"] == ["某合同", "新标题"]
