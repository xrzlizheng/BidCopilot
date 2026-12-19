from io import BytesIO

from docx import Document

from app.modules.file_check.anbiao import AnbiaoIdentity, scan_document
from app.modules.generation.dark_bid import scrub_metadata


def test_dark_export_title_roundtrip_keeps_real_metadata_check():
    def check(title):
        return scan_document(text="技术方案", filename="技术标.docx", metadata={"title": title},
                             identity=AnbiaoIdentity(terms=(), personals=()))

    doc = Document()
    doc.core_properties.title = "验收科技有限公司"
    assert check(doc.core_properties.title)[0]["rule_id"] == "BID-106"
    buf = BytesIO()
    doc.save(buf)
    reopened = Document(BytesIO(scrub_metadata(buf.getvalue())))
    assert not check(reopened.core_properties.title)
