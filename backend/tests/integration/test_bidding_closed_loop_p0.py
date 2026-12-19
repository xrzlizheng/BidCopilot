"""航线 A 业务闭环 P0 集成测试：最高限价、状态复盘同步与终态冻结、定价飞轮回流与 RBAC 保密边界。"""

from uuid import UUID

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import delete

from app.db.session import SessionLocal
from app.main import app
from app.modules.contracts.models import ContractFinding
from app.modules.system.models import TenantSetting
from tests.support import cleanup_tenants, login, seed_tenant_user

pytestmark = pytest.mark.integration

TENDER_100W = """
某市智慧政务平台招标文件
项目预算：人民币 100 万元。
投标截止时间：2099-12-31 09:00。
投标人须具备有效营业执照。
系统需满足政务云安全合规要求。
"""

AMENDMENT_80W = """
某市智慧政务平台补遗公告
项目预算：人民币 80 万元。
"""

COST_MODEL = {
    "direct_rate": "0.55",
    "indirect_rate": "0.10",
    "tax_rate": "0.06",
    "labor_rates": {"工程师": "1000"},
}


async def _seed_cost_model(tenant_id: UUID) -> None:
    async with SessionLocal() as session:
        session.add(
            TenantSetting(tenant_id=tenant_id, key="pricing_cost_model", value=COST_MODEL)
        )
        await session.commit()


async def _setup_project_with_strategy(
    client: AsyncClient, headers: dict[str, str], name: str, tender_text: str = TENDER_100W
) -> tuple[str, str]:
    project = await client.post("/api/v1/projects", json={"name": name}, headers=headers)
    assert project.status_code == 201, project.text
    project_id = project.json()["id"]

    uploaded = await client.post(
        f"/api/v1/projects/{project_id}/documents",
        files={"file": ("tender.txt", tender_text.encode(), "text/plain")},
        headers=headers,
    )
    assert uploaded.status_code == 200, uploaded.text

    strategy = await client.post(
        f"/api/v1/projects/{project_id}/pricing/strategy",
        json={
            "inputs": {
                "quote_amount": "900000",
                "other_direct_cost": "0",
                "labor_items": [{"role": "工程师", "days": "20"}],
                "include_narrative": False,
            }
        },
        headers=headers,
    )
    assert strategy.status_code == 200, strategy.text
    return project_id, strategy.json()["id"]


async def test_p0_budget_ceiling_quote_decision_and_compliance() -> None:
    tenant_id, _, email = await seed_tenant_user("p0-budget")
    try:
        await _seed_cost_model(tenant_id)
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            headers = await login(client, email)
            project_id, _ = await _setup_project_with_strategy(
                client, headers, "最高限价闭环项目"
            )

            # 1) 正式报价单超预算（120万 > 100万）必须 422 拦截
            over_quote = await client.post(
                f"/api/v1/projects/{project_id}/pricing/quote",
                json={"quote_amount": "1200000"},
                headers=headers,
            )
            assert over_quote.status_code == 422, over_quote.text
            assert "超过招标预算" in over_quote.json()["message"]

            ok_quote = await client.post(
                f"/api/v1/projects/{project_id}/pricing/quote",
                json={"quote_amount": "950000"},
                headers=headers,
            )
            assert ok_quote.status_code == 200, ok_quote.text

            # 2) 投决卡输入超预算报价（120万 > 100万）触发 OVER_BUDGET 硬否决且成本维度归零
            card = await client.post(
                f"/api/v1/projects/{project_id}/decision-card",
                json={
                    "inputs": {
                        "quote_amount": 1200000,
                        "estimated_cost": 500000,
                        "tax_rate": 0.06,
                    }
                },
                headers=headers,
            )
            assert card.status_code == 200, card.text
            card_body = card.json()
            assert card_body["computed_status"] == "No-Go"
            assert card_body["status"] == "No-Go"
            assert any(item["code"] == "OVER_BUDGET" for item in card_body["vetoes"])
            cost_dim = next(item for item in card_body["dimensions"] if item["key"] == "cost")
            assert cost_dim["score"] == 0.0

            # 3) 合规预检对照 PriceQuote：正文 80 万 vs 报价单 95 万 -> 报 QUOTE-ARITH-001
            outline = await client.post(
                f"/api/v1/projects/{project_id}/outline", headers=headers
            )
            assert outline.status_code == 200, outline.text
            section_id = outline.json()[0]["id"]
            patched = await client.patch(
                f"/api/v1/sections/{section_id}",
                json={
                    "content_json": [
                        {
                            "type": "paragraph",
                            "text": "投标总价：800000 元。我方完全满足招标文件所有要求。",
                        }
                    ]
                },
                headers=headers,
            )
            assert patched.status_code == 200, patched.text

            scan_diff = await client.post(
                f"/api/v1/projects/{project_id}/compliance/scan", headers=headers
            )
            assert scan_diff.status_code == 200, scan_diff.text
            diff_rules = {row["rule_id"] for row in scan_diff.json()["findings"]}
            assert "QUOTE-ARITH-001" in diff_rules

            # 4) 正文删去报价后上传 80 万预算补遗：报价单仍为 95 万 > 80 万 -> 触发 PRICE-OVER-BUDGET-001
            patched_no_price = await client.patch(
                f"/api/v1/sections/{section_id}",
                json={
                    "content_json": [
                        {
                            "type": "paragraph",
                            "text": "投标总价详见正式报价单。我方完全满足招标文件所有要求。",
                        }
                    ]
                },
                headers=headers,
            )
            assert patched_no_price.status_code == 200, patched_no_price.text

            amendment = await client.post(
                f"/api/v1/projects/{project_id}/documents",
                files={"file": ("amendment.txt", AMENDMENT_80W.encode(), "text/plain")},
                data={"document_kind": "amendment"},
                headers=headers,
            )
            assert amendment.status_code == 200, amendment.text

            scan_over = await client.post(
                f"/api/v1/projects/{project_id}/compliance/scan", headers=headers
            )
            assert scan_over.status_code == 200, scan_over.text
            over_rules = {row["rule_id"] for row in scan_over.json()["findings"]}
            assert "PRICE-OVER-BUDGET-001" in over_rules
    finally:
        await cleanup_tenants([tenant_id])


async def test_p0_status_result_sync_and_terminal_freeze() -> None:
    tenant_id, _, email = await seed_tenant_user("p0-freeze")
    try:
        await _seed_cost_model(tenant_id)
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            headers = await login(client, email)
            project_id, _ = await _setup_project_with_strategy(
                client, headers, "状态同步与冻结项目"
            )
            outline = await client.post(
                f"/api/v1/projects/{project_id}/outline", headers=headers
            )
            section_id = outline.json()[0]["id"]
            assert (
                await client.post(
                    f"/api/v1/projects/{project_id}/pricing/quote",
                    json={"quote_amount": "900000"},
                    headers=headers,
                )
            ).status_code == 200

            # 1) POST /status 标为 won 自动写入 BidResult 并在统计看板可见
            won = await client.post(
                f"/api/v1/projects/{project_id}/status",
                json={"status": "won"},
                headers=headers,
            )
            assert won.status_code == 200, won.text
            result_res = await client.get(
                f"/api/v1/projects/{project_id}/result", headers=headers
            )
            assert result_res.status_code == 200, result_res.text
            assert result_res.json()["outcome"] == "won"
            analytics = await client.get("/api/v1/analytics/bid-results", headers=headers)
            assert analytics.json()["summary"]["won"] == 1

            # 2) won 终态下，所有标前编标与报价写操作均被 409 冻结
            assert (
                await client.patch(
                    f"/api/v1/projects/{project_id}",
                    json={"buyer": "禁止改名"},
                    headers=headers,
                )
            ).status_code == 409
            assert (
                await client.post(
                    f"/api/v1/projects/{project_id}/documents",
                    files={"file": ("amendment.txt", AMENDMENT_80W.encode(), "text/plain")},
                    data={"document_kind": "amendment"},
                    headers=headers,
                )
            ).status_code == 409
            assert (
                await client.post(f"/api/v1/projects/{project_id}/outline", headers=headers)
            ).status_code == 409
            assert (
                await client.patch(
                    f"/api/v1/sections/{section_id}",
                    json={"content_text": "事后篡改内容"},
                    headers=headers,
                )
            ).status_code == 409
            assert (
                await client.post(
                    f"/api/v1/projects/{project_id}/pricing/strategy",
                    json={"inputs": {}},
                    headers=headers,
                )
            ).status_code == 409
            assert (
                await client.post(
                    f"/api/v1/projects/{project_id}/pricing/quote",
                    json={"quote_amount": "850000"},
                    headers=headers,
                )
            ).status_code == 409

            # 3) won 状态下标后合同审查与复盘更新仍放行
            contract_res = await client.post(
                f"/api/v1/projects/{project_id}/contract-reviews",
                files={
                    "file": (
                        "contract.txt",
                        "第一条 合同价款\n合同总价 900000 元。".encode(),
                        "text/plain",
                    )
                },
                headers=headers,
            )
            assert contract_res.status_code == 200, contract_res.text

            # 4) 标为 lost 并填入原因：BidResult 同步更新 outcome 与 loss_reason
            lost = await client.post(
                f"/api/v1/projects/{project_id}/status",
                json={"status": "lost", "reason": "技术分落后 5 分"},
                headers=headers,
            )
            assert lost.status_code == 200, lost.text
            lost_result = await client.get(
                f"/api/v1/projects/{project_id}/result", headers=headers
            )
            assert lost_result.json()["outcome"] == "lost"
            assert lost_result.json()["loss_reason"] == "technical"

            # 5) lost -> active 重新激活：清除旧复盘且解除编辑冻结
            reopened = await client.post(
                f"/api/v1/projects/{project_id}/status",
                json={"status": "active"},
                headers=headers,
            )
            assert reopened.status_code == 200, reopened.text
            assert (
                await client.get(f"/api/v1/projects/{project_id}/result", headers=headers)
            ).status_code == 404
            assert (
                await client.get("/api/v1/analytics/bid-results", headers=headers)
            ).json()["summary"]["total"] == 0
            assert (
                await client.patch(
                    f"/api/v1/sections/{section_id}",
                    json={"content_text": "重招后合法修改的正文。"},
                    headers=headers,
                )
            ).status_code == 200
    finally:
        async with SessionLocal() as session:
            await session.execute(
                delete(ContractFinding).where(ContractFinding.tenant_id == tenant_id)
            )
            await session.commit()
        await cleanup_tenants([tenant_id])


async def test_p0_manual_project_feeds_pricing_history_and_loss_quote() -> None:
    tenant_id, _, email = await seed_tenant_user("p0-flywheel")
    try:
        await _seed_cost_model(tenant_id)
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            headers = await login(client, email)
            company = await client.post(
                "/api/v1/companies",
                json={"name": "飞轮集成企业", "industry": "智慧城市"},
                headers=headers,
            )
            assert company.status_code == 201, company.text
            company_id = company.json()["id"]

            # 创建 5 个手工立项中标项目（无 opportunity_id）
            for index, win_amt in enumerate(
                ("800000", "850000", "880000", "900000", "920000"), start=1
            ):
                proj = await client.post(
                    "/api/v1/projects",
                    json={"name": f"手工历史中标项目-{index}", "company_id": company_id},
                    headers=headers,
                )
                assert proj.status_code == 201, proj.text
                pid = proj.json()["id"]
                assert (
                    await client.post(
                        f"/api/v1/projects/{pid}/documents",
                        files={"file": ("t.txt", TENDER_100W.encode(), "text/plain")},
                        headers=headers,
                    )
                ).status_code == 200
                res = await client.put(
                    f"/api/v1/projects/{pid}/result",
                    json={"outcome": "won", "win_amount": win_amt},
                    headers=headers,
                )
                assert res.status_code == 200, res.text

            # 创建 1 个手工立项报价失标项目，从正式报价单回流 0.960000 失标报价率
            loss_proj = await client.post(
                "/api/v1/projects",
                json={"name": "手工报价失标项目", "company_id": company_id},
                headers=headers,
            )
            loss_pid = loss_proj.json()["id"]
            assert (
                await client.post(
                    f"/api/v1/projects/{loss_pid}/documents",
                    files={"file": ("t.txt", TENDER_100W.encode(), "text/plain")},
                    headers=headers,
                )
            ).status_code == 200
            assert (
                await client.post(
                    f"/api/v1/projects/{loss_pid}/pricing/strategy",
                    json={
                        "inputs": {
                            "other_direct_cost": "0",
                            "labor_items": [{"role": "工程师", "days": "20"}],
                            "include_narrative": False,
                        }
                    },
                    headers=headers,
                )
            ).status_code == 200
            assert (
                await client.post(
                    f"/api/v1/projects/{loss_pid}/pricing/quote",
                    json={"quote_amount": "960000"},
                    headers=headers,
                )
            ).status_code == 200
            assert (
                await client.put(
                    f"/api/v1/projects/{loss_pid}/result",
                    json={"outcome": "lost", "loss_reason": "price"},
                    headers=headers,
                )
            ).status_code == 200

            # 目标新项目也是手工立项，检查价格带与失标样本回流
            target = await client.post(
                "/api/v1/projects",
                json={"name": "新手工测算项目", "company_id": company_id},
                headers=headers,
            )
            target_id = target.json()["id"]
            assert (
                await client.post(
                    f"/api/v1/projects/{target_id}/documents",
                    files={"file": ("t.txt", TENDER_100W.encode(), "text/plain")},
                    headers=headers,
                )
            ).status_code == 200

            band = await client.get(
                f"/api/v1/projects/{target_id}/pricing/price-band", headers=headers
            )
            assert band.status_code == 200, band.text
            band_body = band.json()
            assert band_body["industry"] == ["智慧城市"]
            assert band_body["industry_source"] == "company"
            assert band_body["price_band"]["status"] == "ok"
            assert band_body["price_band"]["sample_count"] == 5
            assert band_body["price_band"]["decided_count"] == 6
            assert band_body["price_band"]["price_loss_count"] == 1

            strat = await client.post(
                f"/api/v1/projects/{target_id}/pricing/strategy",
                json={
                    "inputs": {
                        "quote_amount": "880000",
                        "other_direct_cost": "0",
                        "labor_items": [{"role": "工程师", "days": "20"}],
                        "include_narrative": False,
                    }
                },
                headers=headers,
            )
            assert strat.status_code == 200, strat.text
            assert strat.json()["price_band"]["price_loss_quote_ratios"] == ["0.960000"]
    finally:
        await cleanup_tenants([tenant_id])


async def test_p0_rbac_pricing_confidentiality_and_compliance_contract_review() -> None:
    tenant_id, _, admin_email = await seed_tenant_user("p0-rbac-admin")
    _, _, manager_email = await seed_tenant_user("p0-rbac-mgr", "bid_manager", tenant_id)
    _, _, engineer_email = await seed_tenant_user("p0-rbac-eng", "bid_engineer", tenant_id)
    _, _, compliance_email = await seed_tenant_user("p0-rbac-comp", "compliance", tenant_id)
    try:
        await _seed_cost_model(tenant_id)
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            admin = await login(client, admin_email)
            manager = await login(client, manager_email)
            engineer = await login(client, engineer_email)
            compliance = await login(client, compliance_email)

            project_id, _ = await _setup_project_with_strategy(client, admin, "权限边界项目")
            assert (
                await client.post(
                    f"/api/v1/projects/{project_id}/pricing/quote",
                    json={"quote_amount": "850000"},
                    headers=admin,
                )
            ).status_code == 200

            # 1) bid_engineer 不可重算策略或生成报价单（403），读取时返回 200 脱敏视图（零 403 扰民）
            assert (
                await client.post(
                    f"/api/v1/projects/{project_id}/pricing/strategy",
                    json={"inputs": {}},
                    headers=engineer,
                )
            ).status_code == 403
            assert (
                await client.post(
                    f"/api/v1/projects/{project_id}/pricing/quote",
                    json={"quote_amount": "800000"},
                    headers=engineer,
                )
            ).status_code == 403

            eng_strategy = await client.get(
                f"/api/v1/projects/{project_id}/pricing/strategy/latest", headers=engineer
            )
            assert eng_strategy.status_code == 200, eng_strategy.text
            assert eng_strategy.json()["redacted"] is True
            assert eng_strategy.json()["cost"]["total_cost"] is None
            assert eng_strategy.json()["tiers"][0]["price"] is None
            assert eng_strategy.json()["inputs"] is None

            eng_sensitivity = await client.get(
                f"/api/v1/projects/{project_id}/pricing/sensitivity", headers=engineer
            )
            assert eng_sensitivity.status_code == 200, eng_sensitivity.text
            assert eng_sensitivity.json()["sensitivity"] is None
            assert eng_sensitivity.json()["redacted"] is True

            eng_quote = await client.get(
                f"/api/v1/projects/{project_id}/pricing/quote/latest", headers=engineer
            )
            assert eng_quote.status_code == 200, eng_quote.text
            assert eng_quote.json()["redacted"] is True
            assert eng_quote.json()["total_amount"] is None
            assert eng_quote.json()["items"] == []

            # 2) compliance 法务角色可直接上传合同审查并确认风险、导出审查清单
            contract_res = await client.post(
                f"/api/v1/projects/{project_id}/contract-reviews",
                files={
                    "file": (
                        "legal.txt",
                        "第一条 付款方式\n待业主付款后支付。".encode(),
                        "text/plain",
                    )
                },
                headers=compliance,
            )
            assert contract_res.status_code == 200, contract_res.text
            review_id = contract_res.json()["id"]
            finding_id = contract_res.json()["findings"][0]["id"]

            confirm_res = await client.patch(
                f"/api/v1/projects/{project_id}/contract-reviews/findings/{finding_id}",
                json={"status": "confirmed"},
                headers=compliance,
            )
            assert confirm_res.status_code == 200, confirm_res.text

            # 3) compliance 与 bid_manager 均可导出合同审查清单
            assert (
                await client.get(
                    f"/api/v1/projects/{project_id}/contract-reviews/{review_id}/export",
                    headers=compliance,
                )
            ).status_code == 200
            assert (
                await client.get(
                    f"/api/v1/projects/{project_id}/contract-reviews/{review_id}/export",
                    headers=manager,
                )
            ).status_code == 200
            assert (
                await client.post(
                    f"/api/v1/projects/{project_id}/pricing/quote",
                    json={"quote_amount": "860000"},
                    headers=manager,
                )
            ).status_code == 200
    finally:
        async with SessionLocal() as session:
            await session.execute(
                delete(ContractFinding).where(ContractFinding.tenant_id == tenant_id)
            )
            await session.commit()
        await cleanup_tenants([tenant_id])
