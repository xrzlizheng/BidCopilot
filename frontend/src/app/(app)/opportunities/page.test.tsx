import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { SearchParamsContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import { expect, it } from "vitest";

import OpportunitiesPage from "./page";

it("本地关键词筛选说明缓存限制、返回首页，空结果不提示付费同步", () => {
  const client = new QueryClient({ defaultOptions: { queries: { enabled: false } } });
  client.setQueryData(["opportunities", "order_by=publish_at&page=1&page_size=20"], {
    total: 21, page_size: 20, items: [],
  });
  render(
    <SearchParamsContext.Provider value={new URLSearchParams()}>
      <QueryClientProvider client={client}>
        <OpportunitiesPage />
      </QueryClientProvider>
    </SearchParamsContext.Provider>,
  );
  const input = screen.getByRole("textbox", { name: "关键词" });
  expect(input).toHaveAccessibleDescription(/标题和已缓存正文.*未缓存正文.*不会.*拉取/);
  fireEvent.click(screen.getByRole("button", { name: "下一页" }));
  expect(screen.getByRole("button", { name: "上一页" })).toBeEnabled();
  fireEvent.change(input, { target: { value: "信息化" } });
  expect(screen.getByRole("button", { name: "上一页" })).toBeDisabled();
  expect(screen.getByText(/未找到符合筛选条件的机会/)).toBeInTheDocument();
  expect(screen.queryByText(/管理员可先执行同步/)).not.toBeInTheDocument();
});
