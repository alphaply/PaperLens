// Persist only preferences. Keep the two disable
// protocols distinct, even if a gateway happens to accept both.
export const effortLabels = {
  follow: "跟随模型配置",
  omit: "不传 Effort（服务端默认）",
  deepseek: "关闭思考 · DeepSeek",
  none: "关闭思考 · Effort none",
  minimal: "minimal",
  low: "low",
  medium: "medium",
  high: "high",
  xhigh: "xhigh",
  max: "max",
  ultra: "ultra",
} as const;
export const displayLabels = {
  collapsed: "默认收起，可临时展开",
  expanded: "自动展开，正文到达后隐藏",
  status: "仅显示状态",
} as const;
export type TranslationEffort = keyof typeof effortLabels | `custom:${string}`;
export type ThinkingDisplay = keyof typeof displayLabels;
export type TranslationPrefs = {
  translationEffort?: TranslationEffort;
  selectionThinking?: ThinkingDisplay;
};
export function validEffort(value: unknown): value is TranslationEffort {
  return (
    typeof value === "string" &&
    (Object.hasOwn(effortLabels, value) || /^custom:[a-z][a-z0-9_-]{0,23}$/.test(value))
  );
}
export function validDisplay(value: unknown): value is ThinkingDisplay {
  return typeof value === "string" && Object.hasOwn(displayLabels, value);
}
export function effortLabel(value: TranslationEffort = "follow") {
  return Object.hasOwn(effortLabels, value)
    ? effortLabels[value as keyof typeof effortLabels]
    : "自定义 · " + value.slice(7);
}
export function effortHint(value: string) {
  if (value === "deepseek")
    return '发送 thinking.type = "disabled"，不传 reasoning_effort。请确认网关支持 DeepSeek 格式。';
  if (value === "none") return '发送 reasoning_effort = "none"。仅适用于支持此档位的兼容网关。';
  if (value === "omit") return "不发送推理参数。由服务端决定，DeepSeek 默认仍可能思考。";
  if (value === "follow") return "沿用翻译模型的 Effort 开关和档位。";
  return "翻译时单独发送 reasoning_effort，需模型和网关支持该档位。";
}
