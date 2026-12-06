import { normaliseForQuote } from "./citations.js";

export function cosineSimilarity(a: ArrayLike<number>, b: ArrayLike<number>): number {
  if (a.length !== b.length || a.length === 0) {
    throw new Error(`Vector dimension mismatch: ${a.length} vs ${b.length}`);
  }
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    const va = a[i]!;
    const vb = b[i]!;
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

export function lexicalTokenScore(query: string, documentText: string): number {
  const qTokens = new Set(normaliseForQuote(query).split(" ").filter((t) => t.length >= 2));
  if (qTokens.size === 0) return 0;
  const docTokens = new Set(normaliseForQuote(documentText).split(" ").filter((t) => t.length >= 2));
  let hits = 0;
  for (const token of qTokens) {
    if (docTokens.has(token)) hits++;
  }
  return hits / qTokens.size;
}

export interface RecallEvalCase {
  readonly id: string;
  readonly query: string;
  readonly expectedIds: readonly string[];
  readonly rankedIds: readonly string[];
}

export interface RecallEvalReport {
  readonly totalCases: number;
  readonly recallAt1: number;
  readonly recallAt5: number;
  readonly recallAt10: number;
  readonly mrr: number;
}

export function evaluateRetrievalRecall(cases: readonly RecallEvalCase[]): RecallEvalReport {
  if (cases.length === 0) {
    return { totalCases: 0, recallAt1: 0, recallAt5: 0, recallAt10: 0, mrr: 0 };
  }
  let r1 = 0;
  let r5 = 0;
  let r10 = 0;
  let mrrSum = 0;

  for (const item of cases) {
    const expected = new Set(item.expectedIds);
    if (expected.size === 0) continue;
    const hitAt = (k: number) => item.rankedIds.slice(0, k).some((id) => expected.has(id)) ? 1 : 0;
    r1 += hitAt(1);
    r5 += hitAt(5);
    r10 += hitAt(10);
    const firstIdx = item.rankedIds.findIndex((id) => expected.has(id));
    if (firstIdx >= 0) mrrSum += 1 / (firstIdx + 1);
  }

  const n = cases.length;
  return {
    totalCases: n,
    recallAt1: Number((r1 / n).toFixed(4)),
    recallAt5: Number((r5 / n).toFixed(4)),
    recallAt10: Number((r10 / n).toFixed(4)),
    mrr: Number((mrrSum / n).toFixed(4)),
  };
}
