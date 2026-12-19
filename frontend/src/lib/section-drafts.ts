// 章节编辑未保存草稿：仅存 sessionStorage（当前标签页），不提交服务器。
// 用于浏览器后退/前进、程序化跳转或异常刷新等绕过未保存确认的场景。
export type SectionDraft = {
  title: string;
  blocks: Array<Record<string, unknown>>;
  savedAt: string;
};

const PREFIX = "bidcopilot.section-draft:";

function storageKey(projectId: string, sectionId: string): string {
  return `${PREFIX}${projectId}:${sectionId}`;
}

export function readSectionDraft(projectId: string, sectionId: string): SectionDraft | null {
  if (typeof window === "undefined" || !projectId || !sectionId) return null;
  try {
    const raw = window.sessionStorage.getItem(storageKey(projectId, sectionId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SectionDraft>;
    if (typeof parsed.title !== "string" || !Array.isArray(parsed.blocks)) return null;
    return {
      title: parsed.title,
      blocks: parsed.blocks as Array<Record<string, unknown>>,
      savedAt: typeof parsed.savedAt === "string" ? parsed.savedAt : "",
    };
  } catch {
    return null;
  }
}

export function writeSectionDraft(
  projectId: string,
  sectionId: string,
  draft: { title: string; blocks: Array<Record<string, unknown>> },
): void {
  if (typeof window === "undefined" || !projectId || !sectionId) return;
  try {
    window.sessionStorage.setItem(
      storageKey(projectId, sectionId),
      JSON.stringify({ ...draft, savedAt: new Date().toISOString() }),
    );
  } catch {
    // sessionStorage 不可用（隐私模式/配额）时不影响正常编辑保存。
  }
}

export function clearSectionDraft(projectId: string, sectionId: string): void {
  if (typeof window === "undefined" || !projectId || !sectionId) return;
  try {
    window.sessionStorage.removeItem(storageKey(projectId, sectionId));
  } catch {
    // 忽略存储异常
  }
}

/** 清除某项目下全部章节草稿（确认放弃未保存修改离开时调用）。 */
export function clearSectionDrafts(projectId: string): void {
  if (typeof window === "undefined" || !projectId) return;
  try {
    const prefix = `${PREFIX}${projectId}:`;
    const keys: string[] = [];
    for (let index = 0; index < window.sessionStorage.length; index += 1) {
      const key = window.sessionStorage.key(index);
      if (key?.startsWith(prefix)) keys.push(key);
    }
    for (const key of keys) window.sessionStorage.removeItem(key);
  } catch {
    // 忽略存储异常
  }
}
