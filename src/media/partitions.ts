import type {
  CanonicalSpeechSegment,
  MediaWindowPolicy,
  MediaWindowRef,
} from "../ports/media-extraction.js";

export const DEFAULT_WINDOW_POLICY: MediaWindowPolicy = {
  maxWindowMs: 30 * 60 * 1000, // 30 min core window
  minWindowMs: 5 * 60 * 1000,  // 5 min minimum tail merge threshold
  overlapMs: 15 * 1000,        // 15s seam overlap on each internal edge
  maxAssetBytes: 4 * 1024 * 1024 * 1024, // 4 GiB
};

/**
 * Provider-agnostic overlap window partitioning.
 * Splits a linear-1x-v1 source timeline into contiguous core intervals [coreStartMs, coreEndMs]
 * with bounded request overlap [requestStartMs, requestEndMs] so speech/scenes across window
 * seams are never cut mid-sentence.
 */
export function computeMediaWindows(
  durationMs: number,
  policy: MediaWindowPolicy = DEFAULT_WINDOW_POLICY,
): readonly MediaWindowRef[] {
  if (!Number.isFinite(durationMs) || durationMs < 0) {
    throw new RangeError(`Invalid media durationMs: ${durationMs}`);
  }
  const totalMs = Math.max(0, Math.round(durationMs));
  if (totalMs <= policy.maxWindowMs) {
    return [
      {
        ordinal: 0,
        coreStartMs: 0,
        coreEndMs: totalMs,
        requestStartMs: 0,
        requestEndMs: totalMs,
      },
    ];
  }

  const coreStep = Math.max(policy.minWindowMs, policy.maxWindowMs - 2 * policy.overlapMs);
  const windows: MediaWindowRef[] = [];
  let cursor = 0;
  let ordinal = 0;

  while (cursor < totalMs) {
    let coreEnd = Math.min(totalMs, cursor + coreStep);
    const remainder = totalMs - coreEnd;
    // Absorb short tail into the final window if it still fits maxWindowMs.
    if (remainder > 0 && remainder < policy.minWindowMs && totalMs - cursor <= policy.maxWindowMs) {
      coreEnd = totalMs;
    }
    const requestStartMs = Math.max(0, cursor - policy.overlapMs);
    const requestEndMs = Math.min(totalMs, coreEnd + policy.overlapMs);
    windows.push({
      ordinal,
      coreStartMs: cursor,
      coreEndMs: coreEnd,
      requestStartMs,
      requestEndMs,
    });
    cursor = coreEnd;
    ordinal++;
  }

  return windows;
}

export interface WindowSpeechOutput {
  readonly window: MediaWindowRef;
  /** True when segment timestamps are relative to window.requestStartMs instead of global 0. */
  readonly windowRelativeTimestamps?: boolean;
  /** Explicit last-window flag for single-window calls so seam boundaries are not misclassified. */
  readonly isLastWindow?: boolean;
  readonly segments: readonly CanonicalSpeechSegment[];
}

/**
 * Calibrates windowed provider speech outputs onto the global source timeline and
 * deduplicates overlap seams deterministically: each segment is owned by the window
 * whose [coreStartMs, coreEndMs) contains the segment's temporal midpoint.
 */
export function mergeWindowedSpeechSegments(
  windowOutputs: readonly WindowSpeechOutput[],
): readonly CanonicalSpeechSegment[] {
  const ordered = [...windowOutputs].sort((a, b) => a.window.ordinal - b.window.ordinal);
  const lastOrdinal = ordered[ordered.length - 1]?.window.ordinal ?? 0;
  const accepted: CanonicalSpeechSegment[] = [];

  for (const item of ordered) {
    const offset = item.windowRelativeTimestamps ? item.window.requestStartMs : 0;
    const isLast = item.isLastWindow ?? item.window.ordinal === lastOrdinal;

    for (const seg of item.segments) {
      const text = seg.text.trim();
      if (!text) continue;
      const startMs = Math.max(0, Math.round(seg.startMs + offset));
      const endMs = Math.max(startMs, Math.round(seg.endMs + offset));
      const midpoint = (startMs + endMs) / 2;

      const inCore =
        midpoint >= item.window.coreStartMs &&
        (isLast ? midpoint <= item.window.coreEndMs : midpoint < item.window.coreEndMs);

      if (!inCore) continue;

      accepted.push({
        ...seg,
        startMs,
        endMs,
        text,
        words: seg.words?.map((w) => ({
          ...w,
          startMs: Math.max(0, Math.round(w.startMs + offset)),
          endMs: Math.max(0, Math.round(w.endMs + offset)),
        })),
      });
    }
  }

  accepted.sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs || a.ordinal - b.ordinal);
  return accepted.map((seg, idx) => ({ ...seg, ordinal: idx }));
}
