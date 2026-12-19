import asyncio
import contextlib
import importlib
from logging.config import fileConfig

from alembic import context
from sqlalchemy import pool, text
from sqlalchemy.engine import Connection
from sqlalchemy.ext.asyncio import async_engine_from_config

from app.config import get_settings
from app.db.base import Base
from app.modules.access import models as access_models  # noqa: F401
from app.modules.assets import models as asset_models  # noqa: F401
from app.modules.audit import models as audit_models  # noqa: F401
from app.modules.company_intel import watchlist_models as intel_watchlist_models  # noqa: F401
from app.modules.compliance import models as compliance_models  # noqa: F401
from app.modules.contracts import models as contract_models  # noqa: F401
from app.modules.costs import metering_models as cost_metering_models  # noqa: F401
from app.modules.costs import models as cost_models  # noqa: F401
from app.modules.evaluation import models as evaluation_models  # noqa: F401
from app.modules.generation import models as generation_models  # noqa: F401
from app.modules.identity import api_token_models as identity_api_token_models  # noqa: F401
from app.modules.identity import models as identity_models  # noqa: F401
from app.modules.knowledge import models as knowledge_models  # noqa: F401
from app.modules.notifications import models as notification_models  # noqa: F401
from app.modules.notifications import webhook_models as notification_webhook_models  # noqa: F401
from app.modules.opportunities import models as opportunity_models  # noqa: F401
from app.modules.org import models as org_models  # noqa: F401
from app.modules.pricing import models as pricing_models  # noqa: F401
from app.modules.projects import models as project_models  # noqa: F401
from app.modules.projects import receipt_models as project_receipt_models  # noqa: F401
from app.modules.system import models as system_models  # noqa: F401

# 企业版扩展点：overlay 提供 platform 模块时注入 tenant_plans 表元数据。
with contextlib.suppress(ImportError):
    importlib.import_module("app.modules.platform.plan_models")

config = context.config

if config.config_file_name is not None:
    fileConfig(config.config_file_name)

config.set_main_option("sqlalchemy.url", get_settings().DATABASE_URL.replace("%", "%%"))
target_metadata = Base.metadata


def run_migrations_offline() -> None:
    context.configure(
        url=config.get_main_option("sqlalchemy.url"),
        target_metadata=target_metadata,
        literal_binds=True,
        dialect_opts={"paramstyle": "named"},
    )
    with context.begin_transaction():
        context.run_migrations()


def do_run_migrations(connection: Connection) -> None:
    context.configure(connection=connection, target_metadata=target_metadata)
    with context.begin_transaction():
        # 多副本 Pod 同时启动 initContainer 时通过事务级 advisory lock 串行化迁移。
        connection.execute(text("SELECT pg_advisory_xact_lock(hashtext('bidcopilot:alembic'))"))
        context.run_migrations()


async def run_async_migrations() -> None:
    connectable = async_engine_from_config(
        config.get_section(config.config_ini_section, {}),
        prefix="sqlalchemy.",
        poolclass=pool.NullPool,
    )
    async with connectable.connect() as connection:
        await connection.run_sync(do_run_migrations)
    await connectable.dispose()


def run_migrations_online() -> None:
    asyncio.run(run_async_migrations())


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()
