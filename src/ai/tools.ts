import { AIError } from "./transport";
import { object, type Dict, type Tool } from "./types";

export type Call = { id: string; type: "function"; function: { name: string; arguments: string } };
export const MAX_CALLS = 8;
export const MAX_ARGUMENTS = 16_384;
export const MAX_TOOL_ROUNDS = 3;

export function whitelist(tools: Tool[]) {
  const allowed = new Map<string, Tool>();
  for (const tool of tools) {
    if (!/^[\w-]{1,64}$/.test(tool.name) || allowed.has(tool.name) || tool.parameters.type !== "object") {
      throw new AIError("工具名称、参数定义无效或重复。");
    }
    allowed.set(tool.name, tool);
  }
  return allowed;
}

const keywords = new Set([
  "type", "title", "description", "default", "enum", "const", "properties", "required", "additionalProperties",
  "minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "minLength", "maxLength",
  "items", "minItems", "maxItems",
]);

// Deliberately a closed subset of JSON Schema. Every argument object is
// closed even when a provider ignores additionalProperties. Fail closed for
// unsupported constraints, never coerce types or fill missing values.
function valid(value: unknown, schema: unknown, depth = 0): boolean {
  if (depth > 12 || !object(schema) || Object.keys(schema).some(key => !keywords.has(key))) return false;
  if (schema.enum !== undefined && (!Array.isArray(schema.enum) || !schema.enum.includes(value))) return false;
  if (Object.hasOwn(schema, "const") && schema.const !== value) return false;
  const lower = (n: number, min: unknown) => min === undefined || (typeof min === "number" && n >= min);
  const upper = (n: number, max: unknown) => max === undefined || (typeof max === "number" && n <= max);
  switch (schema.type) {
    case "object": {
      const props = schema.properties ?? {};
      const required = schema.required ?? [];
      if (!object(value) || !object(props) || !Array.isArray(required)) return false;
      if (!required.every(k => typeof k === "string" && Object.hasOwn(value, k))) return false;
      return Object.keys(value).every(k =>
        k !== "__proto__" && k !== "prototype" && k !== "constructor" &&
        Object.hasOwn(props, k) && valid(value[k], props[k], depth + 1));
    }
    case "array":
      return Array.isArray(value) && lower(value.length, schema.minItems) && upper(value.length, schema.maxItems)
        && value.every(v => valid(v, schema.items, depth + 1));
    case "string": {
      if (typeof value !== "string") return false;
      const length = Array.from(value).length;
      return lower(length, schema.minLength) && upper(length, schema.maxLength);
    }
    case "integer":
    case "number":
      return typeof value === "number" && Number.isFinite(value)
        && (schema.type !== "integer" || Number.isSafeInteger(value))
        && lower(value, schema.minimum) && upper(value, schema.maximum)
        && (schema.exclusiveMinimum === undefined || (typeof schema.exclusiveMinimum === "number" && value > schema.exclusiveMinimum))
        && (schema.exclusiveMaximum === undefined || (typeof schema.exclusiveMaximum === "number" && value < schema.exclusiveMaximum));
    case "boolean": return typeof value === "boolean";
    case "null": return value === null;
    default: return false;
  }
}

export function validateBatch(calls: Call[], allowed: Map<string, Tool>) {
  const seen = new Set<string>();
  return calls.map(call => {
    const tool = allowed.get(call.function.name);
    if (!tool || !call.id.trim() || seen.has(call.id)) throw new AIError("已拒绝未授权或重复的工具调用。");
    seen.add(call.id);
    const invalid = new AIError("已拒绝不符合定义的工具参数。");
    let args: unknown;
    try {
      args = JSON.parse(call.function.arguments);
    } catch {
      throw invalid;
    }
    if (!object(args) || !valid(args, tool.parameters)) throw invalid;
    return { call, tool, args };
  });
}
