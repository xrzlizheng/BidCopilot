from uuid import UUID

from sqlalchemy import select

from app.db.repository import TenantRepository
from app.modules.projects.models import BidProject, ResponseMatrix, ScoringItem, TenderConstraint


class ConstraintRepository(TenantRepository[TenderConstraint]):
    model = TenderConstraint


class MatrixRepository(TenantRepository[ResponseMatrix]):
    model = ResponseMatrix


class ScoringRepository(TenantRepository[ScoringItem]):
    model = ScoringItem


class ProjectRepository(TenantRepository[BidProject]):
    model = BidProject

    async def first_for_opportunity(self, opportunity_id: UUID) -> BidProject | None:
        stmt = self.scoped(select(BidProject)).where(BidProject.opportunity_id == opportunity_id)
        return await self.session.scalar(stmt.order_by(BidProject.created_at, BidProject.id).limit(1))


def opportunity_project_key(tenant_id: UUID, opportunity_id: UUID) -> str:
    # 与既有自动立项使用相同锁名，滚动更新时也能互斥。
    return f"opportunity-auto-project:{tenant_id}:{opportunity_id}"
