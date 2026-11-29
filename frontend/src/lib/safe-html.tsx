"use client";

import { Fragment, createElement, type ReactNode } from "react";

const MAX_CONTENT_CHARS = 200_000;

const ALLOWED_TAGS = new Set([
  "a",
  "br",
  "div",
  "em",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "li",
  "ol",
  "p",
  "span",
  "strong",
  "table",
  "tbody",
  "td",
  "th",
  "thead",
  "tr",
  "ul",
]);

const DROP_SUBTREE_TAGS = new Set([
  "embed",
  "iframe",
  "math",
  "noscript",
  "object",
  "script",
  "style",
  "svg",
  "template",
]);

const TABLE_CONTAINER_TAGS = new Set([
  "colgroup",
  "table",
  "tbody",
  "tfoot",
  "thead",
  "tr",
]);

const RAW_DROP_CLOSE_RE: Record<string, RegExp> = {
  iframe: /<\/iframe(?=[ \t\n\r\f/>])/gi,
  script: /<\/script(?=[ \t\n\r\f/>])/gi,
  style: /<\/style(?=[ \t\n\r\f/>])/gi,
};

const VOID_DROP_TAGS = new Set(["embed"]);

const NESTABLE_DROP_TAGS = new Set([
  "math",
  "noscript",
  "object",
  "svg",
  "template",
]);

const SELF_CLOSING_FOREIGN_TAGS = new Set(["math", "svg"]);

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  apos: "'",
  gt: ">",
  lt: "<",
  nbsp: " ",
  quot: '"',
};

function findTagEnd(html: string, start: number): number {
  let quote: '"' | "'" | null = null;
  let afterEquals = false;
  for (let i = start; i < html.length; i++) {
    const ch = html[i];
    if (quote !== null) {
      if (ch === quote) {
        quote = null;
        afterEquals = false;
      }
      continue;
    }
    if (ch === "=") {
      afterEquals = true;
    } else if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r" || ch === "\f") {
      // keep afterEquals across whitespace between '=' and opening quote
    } else if ((ch === '"' || ch === "'") && afterEquals) {
      quote = ch;
    } else if (ch === ">") {
      return i;
    } else {
      afterEquals = false;
    }
  }
  return -1;
}

function findClosingRawTag(html: string, from: number, tagName: string): number {
  const re = RAW_DROP_CLOSE_RE[tagName];
  if (!re) return html.length;
  re.lastIndex = from;
  const match = re.exec(html);
  if (!match) return html.length;
  const gt = html.indexOf(">", match.index + match[0].length);
  return gt === -1 ? html.length : gt + 1;
}

function decodeBasicEntities(text: string): string {
  return text.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (match, entity: string) => {
    const lower = entity.toLowerCase();
    if (lower in NAMED_ENTITIES) {
      return NAMED_ENTITIES[lower];
    }
    if (lower.startsWith("#x")) {
      const cp = Number.parseInt(lower.slice(2), 16);
      if (cp > 0 && cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff)) {
        return String.fromCodePoint(cp);
      }
      return "";
    }
    if (lower.startsWith("#")) {
      const cp = Number.parseInt(lower.slice(1), 10);
      if (cp > 0 && cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff)) {
        return String.fromCodePoint(cp);
      }
      return "";
    }
    return match;
  });
}

function stripHtmlFallback(html: string): string {
  const out: string[] = [];
  const dropStack: string[] = [];
  const len = html.length;
  let i = 0;

  while (i < len) {
    if (html[i] !== "<") {
      const nextLt = html.indexOf("<", i);
      const end = nextLt === -1 ? len : nextLt;
      if (dropStack.length === 0) {
        out.push(html.slice(i, end));
      }
      i = end;
      continue;
    }

    if (html.startsWith("<!--", i)) {
      if (html.startsWith("<!-->", i)) {
        i += 5;
      } else if (html.startsWith("<!--->", i)) {
        i += 6;
      } else {
        const commentEnd = html.indexOf("-->", i + 4);
        i = commentEnd === -1 ? len : commentEnd + 3;
      }
      continue;
    }

    if (html.startsWith("<![CDATA[", i)) {
      const cdataEnd = html.indexOf("]]>", i + 9);
      if (cdataEnd !== -1) {
        i = cdataEnd + 3;
      } else {
        const gt = html.indexOf(">", i + 2);
        i = gt === -1 ? len : gt + 1;
      }
      continue;
    }

    if (html.startsWith("<!", i) || html.startsWith("<?", i)) {
      const gt = html.indexOf(">", i + 2);
      i = gt === -1 ? len : gt + 1;
      continue;
    }

    if (i + 1 < len && html[i + 1] === "<") {
      if (dropStack.length === 0) {
        out.push("<");
      }
      i += 1;
      continue;
    }

    let cursor = i + 1;
    const isClose = cursor < len && html[cursor] === "/";
    if (isClose) {
      cursor += 1;
    }

    const firstCode = cursor < len ? html.charCodeAt(cursor) : 0;
    const isAsciiLetter =
      (firstCode >= 65 && firstCode <= 90) || (firstCode >= 97 && firstCode <= 122);
    if (!isAsciiLetter) {
      if (isClose) {
        const gt = html.indexOf(">", cursor);
        i = gt === -1 ? len : gt + 1;
      } else {
        if (dropStack.length === 0) {
          out.push("<");
        }
        i += 1;
      }
      continue;
    }

    const nameStart = cursor;
    while (cursor < len) {
      const ch = html[cursor];
      if (
        (ch >= "a" && ch <= "z") ||
        (ch >= "A" && ch <= "Z") ||
        (ch >= "0" && ch <= "9") ||
        ch === "-" ||
        ch === ":"
      ) {
        cursor += 1;
      } else {
        break;
      }
    }
    const tagName = html.slice(nameStart, cursor).toLowerCase();
    const tagEnd = findTagEnd(html, cursor);
    if (tagEnd === -1) {
      i = len;
      break;
    }
    const isSelfClosing = !isClose && html[tagEnd - 1] === "/";
    i = tagEnd + 1;

    if (!isClose && tagName in RAW_DROP_CLOSE_RE) {
      i = findClosingRawTag(html, i, tagName);
      continue;
    }
    if (!isClose && VOID_DROP_TAGS.has(tagName)) {
      continue;
    }
    if (NESTABLE_DROP_TAGS.has(tagName)) {
      if (!isClose) {
        if (!(SELF_CLOSING_FOREIGN_TAGS.has(tagName) && isSelfClosing)) {
          dropStack.push(tagName);
        }
      } else {
        const matchIdx = dropStack.lastIndexOf(tagName);
        if (matchIdx !== -1) {
          dropStack.length = matchIdx;
        }
      }
      continue;
    }

    if (dropStack.length === 0) {
      out.push(" ");
    }
  }

  return decodeBasicEntities(out.join("")).replace(/\s+/g, " ").trim();
}

export function safeHttpUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!/^https?:\/\//i.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    return trimmed;
  } catch {
    return null;
  }
}

function renderNode(node: ChildNode, key: string, inTableContainer = false): ReactNode {
  if (node.nodeType === Node.TEXT_NODE) {
    return inTableContainer ? null : node.textContent;
  }
  if (node.nodeType !== Node.ELEMENT_NODE) {
    return null;
  }
  const element = node as Element;
  const tag = element.tagName.toLowerCase();
  if (DROP_SUBTREE_TAGS.has(tag)) {
    return null;
  }

  if (tag === "table") {
    const hoistedCaptions: ReactNode[] = [];
    const tableChildren: ReactNode[] = [];
    element.childNodes.forEach((child, idx) => {
      if (child.nodeType === Node.ELEMENT_NODE) {
        const childEl = child as Element;
        const childTag = childEl.tagName.toLowerCase();
        if (childTag === "caption") {
          const capNodes: ReactNode[] = [];
          childEl.childNodes.forEach((capChild, capIdx) => {
            const rendered = renderNode(capChild, `${key}-cap-${idx}-${capIdx}`, false);
            if (rendered !== null && rendered !== undefined && rendered !== "") {
              capNodes.push(rendered);
            }
          });
          if (capNodes.length > 0) {
            hoistedCaptions.push(
              createElement(Fragment, { key: `${key}-cap-${idx}` }, ...capNodes),
            );
          }
          return;
        }
      }
      const rendered = renderNode(child, `${key}-${idx}`, true);
      if (rendered !== null && rendered !== undefined && rendered !== "") {
        tableChildren.push(rendered);
      }
    });
    const tableEl = createElement(
      "table",
      { key: hoistedCaptions.length > 0 ? `${key}-table` : key },
      ...tableChildren,
    );
    if (hoistedCaptions.length > 0) {
      return createElement(Fragment, { key }, ...hoistedCaptions, tableEl);
    }
    return tableEl;
  }

  const childInTableContainer =
    TABLE_CONTAINER_TAGS.has(tag) || (inTableContainer && !ALLOWED_TAGS.has(tag));

  const children: ReactNode[] = [];
  element.childNodes.forEach((child, idx) => {
    const rendered = renderNode(child, `${key}-${idx}`, childInTableContainer);
    if (rendered !== null && rendered !== undefined && rendered !== "") {
      children.push(rendered);
    }
  });

  if (!ALLOWED_TAGS.has(tag)) {
    if (tag === "tfoot" && inTableContainer) {
      return children.length > 0 ? createElement("tbody", { key }, ...children) : null;
    }
    return children.length > 0 ? createElement(Fragment, { key }, ...children) : null;
  }
  if (tag === "br") {
    return createElement("br", { key });
  }
  if (tag === "a") {
    const href = safeHttpUrl(element.getAttribute("href"));
    const title = element.getAttribute("title") ?? undefined;
    const props: Record<string, unknown> = { key, title };
    if (href) {
      props.href = href;
      props.target = "_blank";
      props.rel = "noopener noreferrer";
    }
    return createElement("a", props, ...children);
  }
  return createElement(tag, { key }, ...children);
}

export function SafeHtml({
  html,
  className,
}: {
  html: string;
  className?: string;
}) {
  const truncated = html.slice(0, MAX_CONTENT_CHARS);
  if (typeof DOMParser === "undefined") {
    return <article className={className}>{stripHtmlFallback(truncated)}</article>;
  }
  const doc = new DOMParser().parseFromString(truncated, "text/html");
  const nodes: ReactNode[] = [];
  doc.body.childNodes.forEach((child, idx) => {
    const rendered = renderNode(child, `root-${idx}`, false);
    if (rendered !== null && rendered !== undefined && rendered !== "") {
      nodes.push(rendered);
    }
  });
  return <article className={className}>{nodes}</article>;
}
