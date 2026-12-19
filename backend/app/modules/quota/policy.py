"""配额策略 seam：项目/席位/AI 篇数/AI 字数上限。

社区版为不限量空实现；企业版用 overlay 覆盖同路径文件，
转发到 platform.plan_service 的 tenant_plans 套餐计量（超限 429）。
调用方只依赖本模块的函数签名，不感知版本差异。
"""

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession


async def enforce_project_limit(session: AsyncSession, tenant_id: Any) -> None:
    return None


async def enforce_seat_limit(session: AsyncSession, tenant_id: Any) -> None:
    return None


async def enforce_ai_piece_limit(
    session: AsyncSession, tenant_id: Any, *, amount: int = 1
) -> None:
    return None


async def enforce_ai_word_limit(
    session: AsyncSession, tenant_id: Any, *, amount: int = 0
) -> None:
    return None


@asynccontextmanager
async def project_creation_guard(session: AsyncSession, tenant_id: Any) -> AsyncIterator[None]:
    # 传入实际创建项目的写事务；社区版不限量，直通。
    yield


@asynccontextmanager
async def seat_creation_guard(session: AsyncSession, tenant_id: Any) -> AsyncIterator[None]:
    # 传入新增或激活成员的写事务；社区版不限量，直通。
    yield
