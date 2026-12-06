import type { EvidenceRegistry, RegisteredEvidence } from "./registry.js";

/**
 * Deterministic evidence-bound answering verifier:
 * - every citation marker [E3] (or [E1, E4]) must exist in the turn's EvidenceRegistry;
 * - every quotation of 12+ characters must have a citation and appear verbatim
 *   (after NFKC case/punctuation/whitespace normalization) in the cited evidence;
 * - failure replaces the answer with `abstentionText` so unverified text is never stored as fact.
 */
export const abstentionText =
  "I couldn't verify that answer against your sources, so I won't state it as fact. " +
  "Try asking about a specific source or moment, or check that the recording has finished processing.";

export type CitationCheck =
  | Readonly<{ status: "ok"; citations: readonly RegisteredEvidence[] }>
  | Readonly<{
      status: "abstain";
      reason: "UNKNOWN_CITATION" | "QUOTE_NOT_IN_EVIDENCE" | "UNCITED_QUOTE";
    }>;

export const CITATION_MARKER = /\[(E\d{1,3}(?:\s*,\s*E\d{1,3})*)\]/g;
const QUOTE_PATTERN = /[“"]([^”"\n]{12,600})[”"]/g;

export function normaliseForQuote(text: string): string {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/[^\p{L}\p{N}' ]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function checkCitations(answer: string, registry: EvidenceRegistry): CitationCheck {
  const cited = new Map<string, RegisteredEvidence>();
  for (const match of answer.matchAll(CITATION_MARKER)) {
    const group = match[1];
    if (!group) continue;
    for (const handle of group.split(",").map((part) => part.trim())) {
      const evidence = registry.get(handle);
      if (!evidence) return { status: "abstain", reason: "UNKNOWN_CITATION" };
      cited.set(handle, evidence);
    }
  }

  const names = registry.namesReturned().map(normaliseForQuote).filter(Boolean);
  const quotes = [...answer.matchAll(QUOTE_PATTERN)].filter((quote) => {
    const raw = quote[1];
    if (!raw) return false;
    const needle = normaliseForQuote(raw);
    const matchesReturnedName =
      needle.length > 0 &&
      names.some((name) => name === needle || (needle.length >= 12 && name.includes(needle)));
    return !matchesReturnedName;
  });

  if (quotes.length > 0 && cited.size === 0) {
    return { status: "abstain", reason: "UNCITED_QUOTE" };
  }

  const allCitedList = [...cited.values()];
  for (const quote of quotes) {
    const needle = normaliseForQuote(quote[1] ?? "");
    if (!needle) continue;
    const after =
      answer
        .slice((quote.index ?? 0) + quote[0].length)
        .split(/(?<=[.!?])\s/)[0] ?? "";
    const nearby = [...after.matchAll(CITATION_MARKER)].flatMap((match) =>
      (match[1] ?? "")
        .split(",")
        .map((part) => cited.get(part.trim()))
        .filter((item): item is RegisteredEvidence => item !== undefined),
    );
    const pool = nearby.length > 0 ? nearby : allCitedList;
    const matched = pool.some((item) => normaliseForQuote(item.text).includes(needle));
    if (!matched) {
      return { status: "abstain", reason: "QUOTE_NOT_IN_EVIDENCE" };
    }
  }

  return { status: "ok", citations: allCitedList };
}

export function verifyQuotedExcerpt(
  canonicalText: string,
  claimedQuote: string,
): { readonly matches: boolean; readonly normalizedClaim: string } {
  const normalizedClaim = normaliseForQuote(claimedQuote);
  if (!normalizedClaim) return { matches: false, normalizedClaim };
  return {
    matches: normaliseForQuote(canonicalText).includes(normalizedClaim),
    normalizedClaim,
  };
}
