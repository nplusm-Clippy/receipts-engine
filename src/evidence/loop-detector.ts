import { canonicalSha256Hex } from "../provenance/canonical-json.js";

/**
 * Prevents agentic tool loops by tracking repeated identical calls and total step caps.
 */
export class ToolLoopDetector {
  readonly #counts = new Map<string, number>();
  readonly #maxRepeats: number;
  readonly #maxTotalCalls: number;
  #totalCalls = 0;

  constructor(opts?: { readonly maxRepeats?: number; readonly maxTotalCalls?: number }) {
    this.#maxRepeats = opts?.maxRepeats ?? 3;
    this.#maxTotalCalls = opts?.maxTotalCalls ?? 24;
  }

  record(toolName: string, args: unknown): {
    readonly allowed: boolean;
    readonly reason?: "MAX_TOTAL_CALLS" | "REPEATED_TOOL_CALL";
    readonly count: number;
  } {
    this.#totalCalls++;
    if (this.#totalCalls > this.#maxTotalCalls) {
      return { allowed: false, reason: "MAX_TOTAL_CALLS", count: this.#totalCalls };
    }
    const key = `${toolName}:${canonicalSha256Hex(args ?? null)}`;
    const next = (this.#counts.get(key) ?? 0) + 1;
    this.#counts.set(key, next);
    if (next > this.#maxRepeats) {
      return { allowed: false, reason: "REPEATED_TOOL_CALL", count: next };
    }
    return { allowed: true, count: next };
  }

  get totalCalls(): number {
    return this.#totalCalls;
  }
}
