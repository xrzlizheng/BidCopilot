"""模板草稿 readiness 与生成逻辑共用同一份「历史标书」判定口径。"""

from datetime import UTC, datetime
from uuid import uuid4

import pytest

from app.db.session import SessionLocal
from app.main import app  # noqa: F401  确保所有模型（含 companies 外键目标）已注册
from app.modules.identity.schemas import CurrentUser
from app.modules.knowledge.models import KnowledgeBase, KnowledgeDocument
from app.modules.knowledge.template_autogen import (
    MIN_SECTIONS,
    MIN_SOURCE_DOCUMENTS,
    template_draft_readiness,
)
from tests.support import cleanup_tenants, seed_tenant_user


async def _seed(tenant_id, user_id) -> KnowledgeBase:
    async with SessionLocal() as session:
        base = KnowledgeBase(
            tenant_id=tenant_id,
            name="就绪检查库",
            scope="tenant",
            owner_status="active",
            created_by=user_id,
        )
        session.add(base)
        await session.commit()
        await session.refresh(base)
        return base


async def _add_document(tenant_id, user_id, kb_id, *, kind: str, tags: list[str], status: str):
    async with SessionLocal() as session:
        doc = KnowledgeDocument(
            tenant_id=tenant_id,
            kb_id=kb_id,
            title=f"{kind}-{uuid4().hex[:6]}",
            kind=kind,
            filename="x.txt",
            size_bytes=10,
            file_hash=uuid4().hex,
            object_ref=f"knowledge/test/{uuid4().hex}.txt",
            status=status,
            text_content="第一章 概述\n第二章 方案",
            tags=tags,
            created_by=user_id,
            created_at=datetime.now(UTC),
        )
        session.add(doc)
        await session.commit()


@pytest.mark.integration
async def test_readiness_counts_case_and_history_tagged_documents() -> None:
    tenant_id, user_id, _ = await seed_tenant_user("draft-readiness")
    try:
        base = await _seed(tenant_id, user_id)
        await _add_document(tenant_id, user_id, base.id, kind="case", tags=[], status="parsed")
        # 类型不是 case，但带「历史标书」标签：后端口径应计入
        await _add_document(
            tenant_id, user_id, base.id, kind="product", tags=["历史标书"], status="parsed"
        )
        # 未解析完成的不计入
        await _add_document(tenant_id, user_id, base.id, kind="case", tags=[], status="failed")

        async with SessionLocal() as session:
            user = CurrentUser(
                id=user_id,
                tenant_id=tenant_id,
                email="x@example.com",
                display_name="t",
                roles=["tenant_admin"],
                permissions=["knowledge:read", "template:write"],
                tenant_name="t",
            )
            readiness = await template_draft_readiness(session, user, base.id)

        assert readiness["eligible_documents"] == 2
        assert readiness["required_documents"] == MIN_SOURCE_DOCUMENTS
        assert readiness["required_sections"] == MIN_SECTIONS
    finally:
        await cleanup_tenants([tenant_id])
