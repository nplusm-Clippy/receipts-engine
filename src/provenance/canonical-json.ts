import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";

/**
 * Deterministic canonical JSON serialization (recursively sorts object keys,
 * normalizes BigInt as decimal string, omits undefined object properties).
 */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortValue(value));
}

function sortValue(value: unknown): unknown {
  if (value === null || typeof value === "boolean" || typeof value === "string") {
    return value;
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new TypeError("Canonical JSON cannot serialize non-finite numbers.");
    }
    return Object.is(value, -0) ? 0 : value;
  }
  if (typeof value === "bigint") {
    return value.toString(10);
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (Array.isArray(value)) {
    return value.map((item) => (item === undefined ? null : sortValue(item)));
  }
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) {
      const entry = record[key];
      if (entry !== undefined) {
        sorted[key] = sortValue(entry);
      }
    }
    return sorted;
  }
  throw new TypeError(`Unsupported value type in canonicalJson: ${typeof value}`);
}

export function sha256Hex(input: string | Uint8Array): string {
  return createHash("sha256").update(input).digest("hex");
}

export function canonicalSha256Hex(value: unknown): string {
  return sha256Hex(canonicalJson(value));
}

export async function sha256File(filePath: string): Promise<{
  readonly sha256Hex: string;
  readonly sizeBytes: number;
}> {
  const hash = createHash("sha256");
  let sizeBytes = 0;
  for await (const chunk of createReadStream(filePath)) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    sizeBytes += buf.byteLength;
    hash.update(buf);
  }
  return { sha256Hex: hash.digest("hex"), sizeBytes };
}

export async function sha256Stream(stream: AsyncIterable<Uint8Array>): Promise<{
  readonly sha256Hex: string;
  readonly sizeBytes: number;
}> {
  const hash = createHash("sha256");
  let sizeBytes = 0;
  for await (const chunk of stream) {
    sizeBytes += chunk.byteLength;
    hash.update(chunk);
  }
  return { sha256Hex: hash.digest("hex"), sizeBytes };
}
