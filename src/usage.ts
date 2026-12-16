import type { Usage } from "./ai/index";
export type Round = Usage & { at: number; request: string; profile: string };
export function sum(rows: Usage[]): Usage {
  const total: Usage = { input: 0, output: 0, cached: 0, reasoning: 0, costUSD: 0, estimated: false };
  let local: number | null = 0;
  for (const row of rows) {
    const comparison = row.estimateUSD ?? (row.estimated ? row.costUSD : null);
    local = local === null || comparison === null ? null : local + comparison;
    for (const field of ["input", "output", "cached", "reasoning"] as const) total[field] += row[field];
    total.costUSD = row.costUSD === null || total.costUSD === null ? null : total.costUSD + row.costUSD;
    total.estimated ||= row.estimated;
    if (row.missing) total.missing = true;
  }
  if (local !== null && rows.some((r) => r.estimateUSD !== undefined)) total.estimateUSD = local;
  return total;
}
function cost(row: Usage) {
  return row.costUSD === null
    ? "费用未知"
    : (row.estimated ? "估计 " : "实报 ") +
        "$" +
        Number(row.costUSD.toPrecision(7)) +
        (row.estimateUSD === undefined ? "" : "（本地估计 $" + Number(row.estimateUSD.toPrecision(7)) + "）");
}
export function describe(row: Usage) {
  const fee = cost(row);
  if (row.missing && !row.input && !row.output) return "Token 用量未知 · " + fee;
  const count = (value: number) => (row.missing && value === 0 ? "未知" : value);
  return (
    (row.missing ? "Token 不完整，仅列已知部分 · " : "") +
    "入 " +
    count(row.input) +
    " · 出 " +
    count(row.output) +
    " · 缓存 " +
    count(row.cached) +
    " · 推理 " +
    count(row.reasoning) +
    " · " +
    fee
  );
}
export class Ledger {
  rows: Round[] = [];
  fault = false;
  #path = PathUtils.join(PathUtils.profileDir, "paperlens-usage-v1.json");
  #pending = Promise.resolve();
  #loaded = false;
  async init() {
    try {
      if (await IOUtils.exists(this.#path)) {
        const data = await IOUtils.readJSON(this.#path);
        if (!Array.isArray(data)) throw Error();
        this.rows = data;
      }
      this.#loaded = true;
    } catch {
      this.fault = true;
    }
  }
  add(profile: string, request: string, usage: Usage) {
    const { input, output, cached, reasoning, costUSD, estimated, estimateUSD, missing } = usage;
    this.rows.push({
      profile,
      request,
      at: Date.now(),
      input,
      output,
      cached,
      reasoning,
      costUSD,
      estimated,
      estimateUSD,
      missing,
    });
    if (this.#loaded)
      this.#pending = this.#pending
        .then(async () => {
          await IOUtils.writeJSON(this.#path, this.rows.slice(), { tmpPath: this.#path + ".tmp" });
          this.fault = false;
        })
        .catch(() => {
          this.fault = true;
        });
  }
  flush() {
    return this.#pending;
  }
  summary() {
    const known = this.rows.filter((row) => row.costUSD !== null);
    const unknown = this.rows.length - known.length;
    return (
      (this.fault ? "统计文件不可用，当前数据可能未保存。 " : "") +
      (this.rows.length ? "累计 " + this.rows.length + " 轮 · " + describe(sum(this.rows)) : "暂无用量") +
      (unknown
        ? "（" + unknown + " 轮费用未知" + (known.length ? "，已知部分 " + cost(sum(known)) : "") + "）"
        : "")
    );
  }
}
