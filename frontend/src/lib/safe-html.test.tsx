import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SafeHtml, safeHttpUrl } from "./safe-html";

describe("safeHttpUrl", () => {
  it("allows http and https urls and rejects dangerous schemes", () => {
    expect(safeHttpUrl("https://example.com/a?b=1")).toBe("https://example.com/a?b=1");
    expect(safeHttpUrl("  HTTP://example.com/path  ")).toBe("HTTP://example.com/path");
    expect(safeHttpUrl("javascript:alert(1)")).toBeNull();
    expect(safeHttpUrl("data:text/html,<script>alert(1)</script>")).toBeNull();
    expect(safeHttpUrl("vbscript:msgbox(1)")).toBeNull();
    expect(safeHttpUrl("/relative/path")).toBeNull();
    expect(safeHttpUrl("")).toBeNull();
    expect(safeHttpUrl(null)).toBeNull();
  });
});

describe("SafeHtml", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    cleanup();
  });

  it("strips scripts, event handlers, style, and disallowed tags", () => {
    const { container } = render(
      <SafeHtml
        html={
          '<script>alert(1)</script><style>body{display:none}</style>' +
          '<iframe src="https://evil.test"></iframe>' +
          '<img src="x" onerror="alert(1)" alt="bad" />' +
          '<p onclick="alert(1)" style="color:red">公告<strong>正文</strong></p>' +
          '<a href="javascript:alert(1)" title="bad">危险链接</a>' +
          '<a href="https://gov.cn/notice" onclick="evil()">官网原文</a>'
        }
      />,
    );

    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector("style")).toBeNull();
    expect(container.querySelector("iframe")).toBeNull();
    expect(container.querySelector("img")).toBeNull();
    expect(container.innerHTML).not.toContain("alert(1)");
    expect(container.innerHTML).not.toContain("onclick");
    expect(container.innerHTML).not.toContain("onerror");
    expect(container.innerHTML).not.toContain("javascript:");

    expect(screen.getByText("公告")).toBeInTheDocument();
    expect(screen.getByText("正文").tagName).toBe("STRONG");

    const badLink = screen.getByText("危险链接");
    expect(badLink.getAttribute("href")).toBeNull();

    const goodLink = screen.getByText("官网原文");
    expect(goodLink.getAttribute("href")).toBe("https://gov.cn/notice");
    expect(goodLink.getAttribute("rel")).toBe("noopener noreferrer");
    expect(goodLink.getAttribute("target")).toBe("_blank");
  });

  it("renders indented tables without React DOM nesting warnings while preserving cell text spacing", () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { container } = render(
      <SafeHtml
        html={`
          <table>
            <caption>采购清单</caption>
            <colgroup>
              <col />
            </colgroup>
            <thead>
              <tr>
                <th>标段</th>
                <th>预算</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td><strong>标段一</strong> <em>核心系统</em></td>
                <td>100万元</td>
              </tr>
            </tbody>
            <tfoot>
              <tr>
                <td>合计</td>
                <td>100万元</td>
              </tr>
            </tfoot>
          </table>
        `}
      />,
    );

    expect(errorSpy).not.toHaveBeenCalled();
    expect(container.querySelector("table")).not.toBeNull();
    expect(container.querySelector("thead")).not.toBeNull();
    expect(container.querySelectorAll("tbody").length).toBe(2);
    expect(screen.getByText("采购清单")).toBeInTheDocument();
    expect(screen.getByText("标段")).toBeInTheDocument();
    expect(screen.getByText("合计")).toBeInTheDocument();
    const firstCell = container.querySelector("tbody td");
    expect(firstCell?.textContent).toBe("标段一 核心系统");
  });

  it("renders nested indented table inside td cleanly without DOM warnings", () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { container } = render(
      <SafeHtml
        html={`
          <table>
            <tbody>
              <tr>
                <td>
                  外层 <span>说明</span>
                  <table>
                    <tbody>
                      <tr>
                        <td>内层单元格</td>
                      </tr>
                    </tbody>
                  </table>
                </td>
              </tr>
            </tbody>
          </table>
        `}
      />,
    );

    expect(errorSpy).not.toHaveBeenCalled();
    expect(container.querySelectorAll("table").length).toBe(2);
    expect(screen.getByText("内层单元格")).toBeInTheDocument();
  });

  it("drops dangerous tag bodies and comments when DOMParser is unavailable", () => {
    vi.stubGlobal("DOMParser", undefined);

    const { container } = render(
      <SafeHtml
        html={
          '<!-- hidden comment --><!--><script>alert(0)</script><!DOCTYPE html>' +
          '<SCRIPT type="text/javascript">alert(1)</SCRIPT >' +
          '<style>body{display:none}</style>' +
          '<template><p>模板机密</p><template>深层模板</template>外层残留</template>' +
          '<noscript>无脚本提示</noscript>' +
          '<iframe src="https://evil.test" title="a > b">框架回退</iframe>' +
          '<svg width="10"><script>svgXss()</script><text>矢量内容</text></svg>' +
          '<svg /><embed src="x.swf" />' +
          '<math><mi>公式内容</mi></math>' +
          '<object>插件内容</object>' +
          '<p title="1 > 0" data-note=don\'t>公告&nbsp;<strong>正文</strong> &amp; 预算 1 &lt; 2 &gt; 0</p>' +
          '<p>&lt;script&gt;safeText()&lt;/script&gt;</p>' +
          '<script>unclosed_tail_secret'
        }
      />,
    );

    const text = container.textContent ?? "";
    expect(text).toBe("公告 正文 & 预算 1 < 2 > 0 <script>safeText()</script>");
    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector("style")).toBeNull();
    expect(container.querySelector("iframe")).toBeNull();
    for (const leaked of [
      "hidden comment",
      "alert(0)",
      "alert(1)",
      "display:none",
      "模板机密",
      "深层模板",
      "外层残留",
      "无脚本提示",
      "框架回退",
      "svgXss",
      "矢量内容",
      "公式内容",
      "插件内容",
      "unclosed_tail_secret",
      "1 > 0",
    ]) {
      expect(text).not.toContain(leaked);
      expect(container.innerHTML).not.toContain(leaked);
    }
  });
});
