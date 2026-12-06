import { z } from "zod";
import { canonicalSha256Hex, sha256File } from "./canonical-json.js";

export const acquisitionSourceSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("local-file"),
    fileName: z.string().min(1).max(512),
  }),
  z.object({
    kind: z.literal("http-url"),
    requestedUrl: z.string().url(),
    finalUrl: z.string().url(),
    fetchedAt: z.string().datetime(),
    statusCode: z.number().int().min(100).max(599),
    etag: z.string().optional(),
    lastModified: z.string().optional(),
  }),
]);

export const acquisitionManifestBodySchema = z.object({
  schemaVersion: z.literal("receipts.acquisition.v1"),
  acquiredAt: z.string().datetime(),
  mimeType: z.string().min(1).max(200),
  sizeBytes: z.number().int().nonnegative(),
  sha256Hex: z.string().regex(/^[a-f0-9]{64}$/),
  source: acquisitionSourceSchema,
  mediaProbeSha256Hex: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  normalizedSha256Hex: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  timebasePolicy: z.literal("linear-1x-v1").optional(),
  durationMs: z.number().int().nonnegative().optional(),
});

export const acquisitionManifestSchema = acquisitionManifestBodySchema.extend({
  manifestSha256Hex: z.string().regex(/^[a-f0-9]{64}$/),
});

export type AcquisitionManifestBody = z.infer<typeof acquisitionManifestBodySchema>;
export type AcquisitionManifest = z.infer<typeof acquisitionManifestSchema>;

export function buildAcquisitionManifest(body: AcquisitionManifestBody): AcquisitionManifest {
  const validated = acquisitionManifestBodySchema.parse(body);
  return {
    ...validated,
    manifestSha256Hex: canonicalSha256Hex(validated),
  };
}

export function verifyManifestDigest(manifest: unknown): {
  readonly valid: boolean;
  readonly manifest?: AcquisitionManifest;
  readonly reason?: string;
} {
  const parsed = acquisitionManifestSchema.safeParse(manifest);
  if (!parsed.success) {
    return { valid: false, reason: `SCHEMA_INVALID: ${parsed.error.issues[0]?.message ?? "unknown"}` };
  }
  const { manifestSha256Hex, ...body } = parsed.data;
  const expected = canonicalSha256Hex(body);
  if (expected !== manifestSha256Hex) {
    return { valid: false, reason: "MANIFEST_DIGEST_MISMATCH" };
  }
  return { valid: true, manifest: parsed.data };
}

export async function verifyAcquisitionManifestAgainstFile(
  manifest: unknown,
  filePath: string,
): Promise<{
  readonly valid: boolean;
  readonly manifest?: AcquisitionManifest;
  readonly actualSha256Hex?: string;
  readonly actualSizeBytes?: number;
  readonly reason?: string;
}> {
  const digestCheck = verifyManifestDigest(manifest);
  if (!digestCheck.valid || !digestCheck.manifest) {
    return digestCheck;
  }
  const actual = await sha256File(filePath);
  if (actual.sizeBytes !== digestCheck.manifest.sizeBytes) {
    return {
      valid: false,
      manifest: digestCheck.manifest,
      actualSha256Hex: actual.sha256Hex,
      actualSizeBytes: actual.sizeBytes,
      reason: "FILE_SIZE_MISMATCH",
    };
  }
  if (actual.sha256Hex !== digestCheck.manifest.sha256Hex) {
    return {
      valid: false,
      manifest: digestCheck.manifest,
      actualSha256Hex: actual.sha256Hex,
      actualSizeBytes: actual.sizeBytes,
      reason: "FILE_SHA256_MISMATCH",
    };
  }
  return {
    valid: true,
    manifest: digestCheck.manifest,
    actualSha256Hex: actual.sha256Hex,
    actualSizeBytes: actual.sizeBytes,
  };
}
