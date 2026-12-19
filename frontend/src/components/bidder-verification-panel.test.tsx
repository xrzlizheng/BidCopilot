import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { apiFetch } from "@/lib/api";
import { BidderVerificationPanel } from "./bidder-verification-panel";

vi.mock("@/lib/api", () => ({
  apiFetch: vi.fn(),
}));

const BATCH = {
  status: "ok",
  data: [
    {
      entName: "华为技术有限公司",
      creditCode: "914403001922038216",
      regStatus: "存续（在营、开业、在册）",
      legalPersonName: "赵明路",
      entScale: "大型",
      province: "广东",
      city: "深圳市",
    },
  ],
  source: "keeprisk-mcp",
  fetched_at: "2026-10-31T00:00:00Z",
  order_no: "order-batch-1",
  charged: true,
  api_calls: 0,
  billing_units: 0,
  warnings: [],
  error: null,
};

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("BidderVerificationPanel", () => {
  it("verifies the seeded bidders and lists unmatched names", async () => {
    vi.mocked(apiFetch).mockResolvedValueOnce(BATCH);
    render(
      <BidderVerificationPanel ownCompanyName="华为技术有限公司" competitor="未匹配企业" />,
    );

    fireEvent.click(screen.getByRole("button", { name: "批量核验" }));

    await waitFor(() => expect(apiFetch).toHaveBeenCalledTimes(1));
    const [url, init] = vi.mocked(apiFetch).mock.calls[0];
    expect(url).toBe("/company-intel/batch");
    expect(JSON.parse(String(init?.body)).ent_names).toEqual([
      "华为技术有限公司",
      "未匹配企业",
    ]);
    expect(await screen.findByText("914403001922038216")).toBeTruthy();
    expect(screen.getByText(/未返回（名称需核对）：未匹配企业/)).toBeTruthy();

    const row = screen.getByText("914403001922038216").closest("tr");
    expect(row).toBeTruthy();
    fireEvent.click(row as HTMLTableRowElement);
    expect(await screen.findByText(/投标主体情报/)).toBeTruthy();
  });

  it("compares 2-5 bidders and surfaces unknown risk", async () => {
    vi.mocked(apiFetch).mockResolvedValueOnce({
      ...BATCH,
      data: {
        ranking: [
          { entity: "华为技术有限公司", rank: 1, score: 93.7, risk_level: "unknown" },
        ],
        companies: [
          {
            entity: "华为技术有限公司",
            credit_score: { scores: { composite: { score: 93.7, level: "A" } } },
            risk_digest: {
              risk_summary: { overall_level: "green", red_count: 0, yellow_count: 0 },
            },
          },
        ],
        count: 1,
      },
    });
    render(
      <BidderVerificationPanel ownCompanyName="华为技术有限公司" competitor="中兴通讯股份有限公司" />,
    );

    fireEvent.click(screen.getByRole("button", { name: "企业对比（2–5 家）" }));

    await waitFor(() => expect(apiFetch).toHaveBeenCalledTimes(1));
    const [url, init] = vi.mocked(apiFetch).mock.calls[0];
    expect(url).toBe("/company-intel/compare");
    expect(JSON.parse(String(init?.body)).ent_names).toEqual([
      "华为技术有限公司",
      "中兴通讯股份有限公司",
    ]);
    expect((await screen.findAllByText("93.7")).length).toBeGreaterThan(0);
    expect(screen.getAllByText("待确认").length).toBeGreaterThan(0);
    expect(screen.getByText(/风险等级待确认/)).toBeTruthy();
    expect(screen.queryByText("unknown")).toBeNull();
  });

  it("窄屏以卡片展示企业对比排名与评分", async () => {
    vi.mocked(apiFetch).mockResolvedValueOnce({
      ...BATCH,
      data: {
        ranking: [
          { entity: "华为技术有限公司", rank: 1, score: 93.7, risk_level: "green" },
          { entity: "中兴通讯股份有限公司", rank: 2, score: 88.2, risk_level: "yellow" },
        ],
        companies: [
          {
            entity: "华为技术有限公司",
            credit_score: {
              scores: {
                composite: { score: 93.7, level: "A" },
                operational_score: { score: 90 },
                innovation_score: { score: 95 },
                financial_score: { score: 92 },
              },
            },
            risk_digest: {
              risk_summary: { overall_level: "green", red_count: 0, yellow_count: 1 },
            },
          },
        ],
        count: 1,
      },
    });
    render(
      <BidderVerificationPanel ownCompanyName="华为技术有限公司" competitor="中兴通讯股份有限公司" />,
    );

    fireEvent.click(screen.getByRole("button", { name: "企业对比（2–5 家）" }));

    const rankingCards = await screen.findByRole("region", { name: "企业对比排名卡片" });
    expect(within(rankingCards).getByText(/第 1 名 · 华为技术有限公司/)).toBeTruthy();
    expect(within(rankingCards).getByText(/综合评分：93\.7/)).toBeTruthy();
    expect(within(rankingCards).getByText("低风险")).toBeTruthy();

    const scoreCards = screen.getByRole("region", { name: "企业对比评分卡片" });
    expect(within(scoreCards).getByText("华为技术有限公司")).toBeTruthy();
    expect(within(scoreCards).getByText(/综合 93\.7/)).toBeTruthy();
    expect(within(scoreCards).getByText(/经营 90/)).toBeTruthy();
    expect(within(scoreCards).getByText(/风险摘要：低风险（红 0 \/ 黄 1）/)).toBeTruthy();
  });

  it("窄屏以卡片展示核验结果并可点选企业", async () => {
    vi.mocked(apiFetch).mockResolvedValueOnce(BATCH);
    render(
      <BidderVerificationPanel ownCompanyName="华为技术有限公司" competitor="未匹配企业" />,
    );

    fireEvent.click(screen.getByRole("button", { name: "批量核验" }));

    const mobile = await screen.findByRole("region", { name: "投标主体核验结果卡片" });
    expect(within(mobile).getByText("华为技术有限公司")).toBeTruthy();
    expect(within(mobile).getByText(/登记状态：存续/)).toBeTruthy();
    expect(within(mobile).getByText(/信用代码：914403001922038216/)).toBeTruthy();
    fireEvent.click(within(mobile).getByRole("button", { name: /华为技术有限公司/ }));
    expect(await screen.findByText(/投标主体情报/)).toBeTruthy();
  });

  it("批量核验失败显示中文错误说明并保留原始码", async () => {
    vi.mocked(apiFetch).mockResolvedValueOnce({
      ...BATCH,
      status: "unavailable",
      data: null,
      error: { code: "mcp_not_configured", message: "KEEPRISK_MCP_TOKEN is not configured" },
    });
    render(
      <BidderVerificationPanel ownCompanyName="华为技术有限公司" competitor="未匹配企业" />,
    );

    fireEvent.click(screen.getByRole("button", { name: "批量核验" }));

    expect(await screen.findByText(/MCP 接入未配置（mcp_not_configured）/)).toBeTruthy();
  });

  it("企业对比失败显示中文错误说明并保留原始码", async () => {
    vi.mocked(apiFetch).mockResolvedValueOnce({
      ...BATCH,
      status: "rate_limited",
      data: null,
      error: { code: "rate_limited", message: "ip 限制" },
    });
    render(
      <BidderVerificationPanel ownCompanyName="华为技术有限公司" competitor="中兴通讯股份有限公司" />,
    );

    fireEvent.click(screen.getByRole("button", { name: "企业对比（2–5 家）" }));

    expect(await screen.findByText(/请求限流（rate_limited）/)).toBeTruthy();
  });
});
