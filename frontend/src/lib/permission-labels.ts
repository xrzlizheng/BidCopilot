/**
 * 权限码的中文释义。
 *
 * 角色卡片此前直接展示 `tenant:settings:manage` 这类原始 code，非技术用户读不懂。
 * 这里只做「展示层翻译」，鉴权仍以后端 permission 字符串为准；
 * 未收录的 code 原样返回，避免新增权限时前端把它藏掉。
 */
export const PERMISSION_LABELS: Record<string, string> = {
  "tenant:read": "读取企业信息",
  "tenant:settings:manage": "管理企业设置",
  "user:manage": "管理成员",
  "role:read": "查看角色",
  "role:manage": "管理角色",
  "role:assign": "分配角色",
  "org:read": "查看部门",
  "org:manage": "管理部门",
  "asset:*": "全部资产权限",
  "asset:read": "查看资产",
  "asset:write": "编辑资产",
  "opportunity:*": "全部商机权限",
  "opportunity:read": "查看商机",
  "project:*": "全部项目权限",
  "project:read": "查看项目",
  "project:write": "编辑项目",
  "project:approve": "审批项目",
  "knowledge:*": "全部知识库权限",
  "knowledge:read": "查看知识库",
  "knowledge:use": "检索并引用知识库",
  "knowledge:write": "维护知识库",
  "template:*": "全部模板权限",
  "template:read": "查看模板",
  "template:use": "使用模板",
  "template:copy": "复制模板",
  "template:write": "编辑模板",
  "model:use": "调用模型",
  "model:read_metadata": "查看模型元数据",
  "model:manage": "管理模型",
  "model:manage_key": "管理模型密钥",
  "model:policy:manage": "管理模型策略",
  "audit:read": "查看审计日志",
  "compliance:review": "合规复核",
  "compliance:break_glass": "紧急破窗访问",
  "compliance:export": "导出合规材料",
  "platform:*": "全部平台治理权限",
  "platform:tenant:manage": "管理平台租户与套餐",
  "platform:audit:read": "查看平台运营审计",
};

/** 取权限码的中文说明；未收录时原样返回 code。 */
export function permissionLabel(code: string): string {
  return PERMISSION_LABELS[code] ?? code;
}

/** 权限分组（按 code 前缀）：平铺 35 项时用户要逐项找，分组后可按业务域定位。 */
const GROUP_LABELS: Record<string, string> = {
  tenant: "企业与成员",
  user: "企业与成员",
  role: "企业与成员",
  org: "企业与成员",
  asset: "资产",
  opportunity: "商机",
  project: "项目",
  knowledge: "知识库",
  template: "模板",
  model: "模型",
  audit: "审计",
  compliance: "合规",
  platform: "平台治理",
};

/** 组的展示顺序（未列出的前缀排在最后，label 回退为前缀本身）。 */
const GROUP_ORDER = [
  "企业与成员",
  "商机",
  "项目",
  "资产",
  "知识库",
  "模板",
  "模型",
  "合规",
  "审计",
  "平台治理",
];

/** 把权限码按业务域分组，保持组内原始顺序。 */
export function permissionGroups(): { label: string; codes: string[] }[] {
  const grouped = new Map<string, string[]>();
  for (const code of Object.keys(PERMISSION_LABELS)) {
    const prefix = code.split(":")[0] ?? code;
    const label = GROUP_LABELS[prefix] ?? prefix;
    const list = grouped.get(label);
    if (list) list.push(code);
    else grouped.set(label, [code]);
  }
  return [...grouped.entries()]
    .map(([label, codes]) => ({ label, codes }))
    .sort((a, b) => {
      const indexA = GROUP_ORDER.indexOf(a.label);
      const indexB = GROUP_ORDER.indexOf(b.label);
      return (indexA === -1 ? 99 : indexA) - (indexB === -1 ? 99 : indexB);
    });
}
