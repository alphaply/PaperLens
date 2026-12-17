import {
  chat,
  listModels,
  lookupPrice,
  type Options,
  type Message,
  type Profile,
  type Tool,
  type Usage,
} from "./ai/index";
import { AIError } from "./ai/transport";
import { Notice } from "./config";
import { flushWrites } from "./library";
import { Sessions } from "./history";
import { Ledger } from "./usage";

export function itemTool(item: PaperItem): Tool {
  const info = Object.fromEntries(
    ["title", "firstCreator", "date", "publicationTitle", "DOI"].map((k) => [k, item.getField(k) || ""]),
  );
  return {
    name: "current_reference",
    description: "读取当前文献题名、首位作者、日期、期刊和 DOI。无参数。",
    parameters: { type: "object", properties: {}, additionalProperties: false },
    async run(args) {
      if (Object.keys(args).length) throw new Notice("文献工具不接受参数。");
      return JSON.stringify(info);
    },
  };
}
export class Runtime {
  ledger = new Ledger();
  sessions = new Sessions();
  active = new Set<AbortController>();
  stopped = false;
  controller() {
    if (this.stopped) throw new Notice("纸镜已停用。");
    const c = new AbortController();
    this.active.add(c);
    return c;
  }
  release(c: AbortController) {
    this.active.delete(c);
  }
  stop() {
    this.stopped = true;
    for (const c of this.active) c.abort();
    this.active.clear();
    return Promise.all([this.ledger.flush(), this.sessions.flush(), flushWrites()]).then(() => {});
  }
  async invoke<T>(request: () => Promise<T>) {
    try {
      return await request();
    } catch (e) {
      // The AI adapter sanitizes service responses. Never show arbitrary host exceptions.
      if (e instanceof Error && (e.name === "AbortError" || e instanceof AIError))
        throw new Notice(e.message);
      throw new Notice("模型调用失败，请检查地址与模型能力。");
    }
  }
  models(p: Profile, signal: AbortSignal) {
    return this.invoke(() => listModels(p, signal));
  }
  price(p: Profile, signal: AbortSignal) {
    return this.invoke(() => lookupPrice(p, signal));
  }
  async ask(
    p: Profile,
    messages: Message[],
    signal: AbortSignal,
    options: Pick<Options, "translationEffort" | "onThinking" | "onText" | "onTool" | "stream"> & {
      onRound?: (usage: Usage) => void;
      item?: PaperItem;
    } = {},
  ) {
    if (signal.aborted || this.stopped) throw new Notice("已停止。");
    const id = Zotero.Utilities.randomString(16);
    const tools = options.item && p.tools !== false ? [itemTool(options.item)] : undefined;
    return this.invoke(() =>
      chat(p, messages, {
        signal,
        tools,
        stream: options.stream,
        onText: options.onText,
        translationEffort: options.translationEffort,
        onThinking: options.onThinking,
        onTool: options.onTool,
        onUsage: (u) => {
          this.ledger.add(p.id, id, u);
          options.onRound?.(u);
        },
      }),
    );
  }
}
