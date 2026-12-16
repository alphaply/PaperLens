export type Price = {
  /** USD per million tokens. */
  input: number;
  output: number;
  cached?: number;
  source: string;
  updatedAt?: number;
};

export type Profile = {
  id: string;
  name: string;
  baseURL: string;
  apiKey: string;
  model: string;
  effort?: string;
  contextWindow?: number;
  vision?: boolean;
  tools?: boolean;
  effortEnabled?: boolean;
  price?: Price;
};

export function validWindow(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 1024 && value <= 16_777_216;
}
export type Message = {
  role: "user" | "assistant" | "system";
  content: string;
  images?: string[];
};

export type Usage = {
  input: number;
  output: number;
  cached: number;
  reasoning: number;
  costUSD: number | null;
  estimated: boolean;
  /** Local comparison when a server also reported the actual charge. */
  estimateUSD?: number;
  missing?: boolean;
};

export type Tool = {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  run: (args: Record<string, unknown>) => Promise<string>;
};

export type Options = {
  translationEffort?: import("../translation").TranslationEffort;
  onThinking?: (delta: string) => void;
  signal?: AbortSignal;
  onText?: (delta: string) => void;
  tools?: Tool[];
  onTool?: (name: string) => void;
  onUsage?: (usage: Usage) => void;
  stream?: boolean;
};

export type Dict = Record<string, unknown>;
export function object(value: unknown): value is Dict {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
