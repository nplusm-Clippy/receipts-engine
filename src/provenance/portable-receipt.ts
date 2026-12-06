import { z } from "zod";
import { canonicalSha256Hex } from "./canonical-json.js";

export const datePrecisionSchema = z.enum(["UNKNOWN", "YEAR", "MONTH", "DAY", "EXACT"]);
export const dateBasisSchema = z.enum([
  "UNKNOWN",
  "SOURCE_METADATA",
  "PUBLISHER_FEED",
  "REVIEWER_ASSERTED",
]);

export const receiptSourceProvenanceSchema = z.object({
  entryPosition: z.number().int().min(0).max(10),
  sourceId: z.string().min(1),
  sourceTitle: z.string().min(1).max(400),
  canonicalUri: z.string().url().nullable().optional(),
  platform: z.string().max(100).nullable().optional(),
  publisherName: z.string().max(240).nullable().optional(),
  recordedAt: z.string().datetime().nullable().optional(),
  recordedPrecision: datePrecisionSchema.default("UNKNOWN"),
  recordedBasis: dateBasisSchema.default("UNKNOWN"),
  publishedAt: z.string().datetime().nullable().optional(),
  publishedPrecision: datePrecisionSchema.default("UNKNOWN"),
  publishedBasis: dateBasisSchema.default("UNKNOWN"),
  sourceContentSha256Hex: z.string().regex(/^[a-f0-9]{64}$/),
  evidenceVersion: z.number().int().positive(),
  startMs: z.number().int().nonnegative().nullable().optional(),
  endMs: z.number().int().nonnegative().nullable().optional(),
  startOffset: z.number().int().nonnegative().nullable().optional(),
  endOffset: z.number().int().nonnegative().nullable().optional(),
  copyType: z.string().min(1).default("verbatim-excerpt"),
  attributionStatus: z.enum(["unconfirmed", "reviewed", "publisher-attested"]).default("unconfirmed"),
});

export const portableReceiptEntrySchema = z.object({
  position: z.number().int().min(0).max(10),
  label: z.string().max(160).nullable().optional(),
  firstSegmentId: z.string().nullable().optional(),
  lastSegmentId: z.string().nullable().optional(),
  verbatimText: z.string().min(1),
  contextBefore: z.string().nullable().optional(),
  contextAfter: z.string().nullable().optional(),
  provenance: receiptSourceProvenanceSchema,
});

export const portableReceiptPayloadSchema = z.object({
  schemaVersion: z.literal("receipts.bundle.v1"),
  receiptId: z.string().min(1),
  revisionNumber: z.number().int().positive(),
  kind: z.enum(["PASSAGE", "COMPARISON"]),
  title: z.string().min(1).max(300),
  summary: z.string().max(2000).nullable().optional(),
  publishedAt: z.string().datetime().nullable().optional(),
  entries: z.array(portableReceiptEntrySchema).min(1).max(2),
});

export const portableReceiptBundleSchema = portableReceiptPayloadSchema.extend({
  snapshotSha256Hex: z.string().regex(/^[a-f0-9]{64}$/),
});

export type ReceiptSourceProvenance = z.infer<typeof receiptSourceProvenanceSchema>;
export type PortableReceiptEntry = z.infer<typeof portableReceiptEntrySchema>;
export type PortableReceiptPayload = z.infer<typeof portableReceiptPayloadSchema>;
export type PortableReceiptBundle = z.infer<typeof portableReceiptBundleSchema>;

export function buildPortableReceiptBundle(
  payload: PortableReceiptPayload,
): PortableReceiptBundle {
  const validated = portableReceiptPayloadSchema.parse(payload);
  validateReceiptInvariants(validated);
  return {
    ...validated,
    snapshotSha256Hex: canonicalSha256Hex(validated),
  };
}

function validateReceiptInvariants(payload: PortableReceiptPayload): void {
  if (payload.kind === "COMPARISON" && payload.entries.length !== 2) {
    throw new Error("COMPARISON receipt must have exactly 2 entries.");
  }
  for (const entry of payload.entries) {
    if (entry.position !== entry.provenance.entryPosition) {
      throw new Error(`Entry position ${entry.position} mismatches provenance.entryPosition.`);
    }
    const p = entry.provenance;
    const hasTime = p.startMs !== null && p.startMs !== undefined && p.endMs !== null && p.endMs !== undefined;
    const hasText = p.startOffset !== null && p.startOffset !== undefined && p.endOffset !== null && p.endOffset !== undefined;
    if (!hasTime && !hasText) {
      throw new Error(`Entry ${entry.position} must specify either [startMs, endMs] or [startOffset, endOffset].`);
    }
    if (hasTime && (p.endMs as number) < (p.startMs as number)) {
      throw new Error(`Entry ${entry.position} has endMs < startMs.`);
    }
    if (hasText && (p.endOffset as number) < (p.startOffset as number)) {
      throw new Error(`Entry ${entry.position} has endOffset < startOffset.`);
    }
  }
}

export function verifyPortableReceiptBundle(bundle: unknown): {
  readonly valid: boolean;
  readonly bundle?: PortableReceiptBundle;
  readonly reason?: string;
} {
  const parsed = portableReceiptBundleSchema.safeParse(bundle);
  if (!parsed.success) {
    return { valid: false, reason: `SCHEMA_INVALID: ${parsed.error.issues[0]?.message ?? "unknown"}` };
  }
  const { snapshotSha256Hex, ...payload } = parsed.data;
  try {
    validateReceiptInvariants(payload);
  } catch (err) {
    return { valid: false, reason: err instanceof Error ? err.message : "INVARIANT_FAILED" };
  }
  const expected = canonicalSha256Hex(payload);
  if (expected !== snapshotSha256Hex) {
    return { valid: false, reason: "SNAPSHOT_SHA256_MISMATCH" };
  }
  return { valid: true, bundle: parsed.data };
}
