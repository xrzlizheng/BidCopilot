from unittest.mock import MagicMock
from uuid import uuid4

from sqlalchemy.dialects import postgresql
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.identity.schemas import CurrentUser
from app.modules.opportunities.router import list_opportunities


async def test_list_and_count_search_tenant_titles_and_cached_text_as_literals() -> None:
    user = CurrentUser(uuid4(), uuid4(), "reader@example.com", "reader", [], [])
    session = MagicMock(spec=AsyncSession)
    session.execute.return_value = MagicMock()
    session.execute.return_value.scalars.return_value.all.return_value = []
    await list_opportunities(
        q=r"信息化_50%\A", explain=False, order_by="publish_at", page=1, page_size=20,
        user=user, session=session,
    )

    _, count, page = session.execute.await_args_list  # 采购人关注清单、总数、当前页
    for call in (count, page):
        compiled = call.args[0].compile(dialect=postgresql.dialect())
        sql = str(compiled)
        assert "opportunities.tenant_id =" in sql and user.tenant_id in compiled.params.values()
        assert "(opportunities.title ILIKE" in sql
        assert " OR opportunities.content_text ILIKE" in sql
        assert sql.count(" ESCAPE ") == 2
        assert list(compiled.params.values()).count(r"%信息化\_50\%\\A%") == 2
