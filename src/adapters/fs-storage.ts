import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type {
  ObjectHead,
  ObjectStoragePort,
  PutStreamOptions,
  StorageBucketRole,
  StorageCapabilities,
} from "../ports/storage.js";

const VALID_BUCKETS = new Set<StorageBucketRole>(["quarantine", "artifacts", "exports", "restricted-payloads", "public-clips", "audit-journal"]);

function assertValidBucket(bucket: StorageBucketRole): void {
  if (!VALID_BUCKETS.has(bucket)) throw new Error("Invalid storage bucket.");
}

interface FsSidecarMeta {
  contentType: string;
  sha256Hex: string;
  etag: string;
  sizeBytes: number;
  metadata: Record<string, string>;
}

function assertSafeKey(key: string): string {
  const normalized = key.replace(/^\/+/, "");
  if (!normalized || normalized.includes("..") || normalized.includes("\\") || normalized.includes("\0")) {
    throw new Error(`Unsafe storage key: ${key}`);
  }
  return normalized;
}

/**
 * Local filesystem ObjectStoragePort for OSS CLI, local dev, and tests.
 * Stores objects under `<baseDir>/<bucket>/<key>` with `.meta.json` sidecars.
 */
export class FsStorageAdapter implements ObjectStoragePort {
  readonly provider = "local-fs";
  readonly capabilities: StorageCapabilities = {
    versioning: false,
    conditionalPutIfNoneMatch: true,
    multipartUpload: true,
    serverSideCopy: true,
    objectLockWorm: false,
  };

  readonly #baseDir: string;
  readonly #publicBaseUrl: string;
  readonly #signingSecret?: string;

  get hasSigningSecret(): boolean { return Boolean(this.#signingSecret); }

  verifySignedParams(method: string, bucket: StorageBucketRole, keyOrUploadId: string, partNumber: number | undefined, exp: string | null, sig: string | null): boolean {
    if (!this.#signingSecret || !exp || !sig || !/^\d+$/.test(exp) || Number(exp) <= Math.floor(Date.now() / 1000)) return false;
    const expected = this.#signature(method, bucket, keyOrUploadId, partNumber, exp);
    const actual = Buffer.from(sig, "hex");
    const expectedBytes = Buffer.from(expected, "hex");
    return /^[a-f0-9]{64}$/.test(sig) && actual.length === expectedBytes.length && timingSafeEqual(actual, expectedBytes);
  }

  #signature(method: string, bucket: StorageBucketRole, keyOrUploadId: string, partNumber: number | undefined, exp: string): string {
    return createHmac("sha256", this.#signingSecret!).update(`${method}:${bucket}:${keyOrUploadId}:${partNumber ?? ""}:${exp}`).digest("hex");
  }

  #signParams(params: URLSearchParams, method: string, bucket: StorageBucketRole, keyOrUploadId: string, partNumber: number | undefined, expiresAt: Date): void {
    if (!this.#signingSecret) return;
    const exp = String(Math.floor(expiresAt.getTime() / 1000));
    params.set("exp", exp);
    params.set("sig", this.#signature(method, bucket, keyOrUploadId, partNumber, exp));
  }

  constructor(opts: { readonly baseDir: string; readonly publicBaseUrl?: string; readonly signingSecret?: string }) {
    this.#baseDir = path.resolve(opts.baseDir);
    this.#signingSecret = opts.signingSecret;
    this.#publicBaseUrl = (opts.publicBaseUrl ?? "http://127.0.0.1:3200/api/v1/local-storage").replace(/\/+$/, "");
  }

  #objectPath(bucket: StorageBucketRole, key: string): string {
    assertValidBucket(bucket);
    const safe = assertSafeKey(key);
    const full = path.resolve(this.#baseDir, bucket, safe);
    const bucketRoot = path.resolve(this.#baseDir, bucket);
    if (!bucketRoot.startsWith(this.#baseDir + path.sep) || !full.startsWith(bucketRoot + path.sep)) {
      throw new Error("Path traversal blocked.");
    }
    return full;
  }

  #metaPath(objectPath: string): string {
    return `${objectPath}.receipts-meta.json`;
  }

  #multipartDir(bucket: StorageBucketRole, uploadId: string): string {
    assertValidBucket(bucket);
    const safeId = uploadId.replace(/[^a-zA-Z0-9_-]/g, "");
    const bucketRoot = path.resolve(this.#baseDir, ".multipart", bucket);
    const full = path.resolve(bucketRoot, safeId);
    if (!safeId || safeId !== uploadId || !bucketRoot.startsWith(this.#baseDir + path.sep) || !full.startsWith(bucketRoot + path.sep)) {
      throw new Error("Path traversal blocked.");
    }
    return full;
  }

  async head(bucket: StorageBucketRole, key: string): Promise<ObjectHead | null> {
    const objPath = this.#objectPath(bucket, key);
    try {
      const [st, rawMeta] = await Promise.all([
        stat(objPath),
        readFile(this.#metaPath(objPath), "utf8").catch(() => null),
      ]);
      const meta = rawMeta ? (JSON.parse(rawMeta) as FsSidecarMeta) : null;
      return {
        key: assertSafeKey(key),
        sizeBytes: st.size,
        contentType: meta?.contentType ?? "application/octet-stream",
        etag: meta?.etag ?? `"${st.size}-${Math.floor(st.mtimeMs)}"`,
        sha256Hex: meta?.sha256Hex,
        metadata: meta?.metadata ?? {},
      };
    } catch {
      return null;
    }
  }

  async getStream(
    bucket: StorageBucketRole,
    key: string,
    opts?: { readonly range?: { readonly start: number; readonly end: number } },
  ): Promise<{ readonly head: ObjectHead; readonly stream: AsyncIterable<Uint8Array> }> {
    const head = await this.head(bucket, key);
    if (!head) throw new Error(`Object not found: ${bucket}/${key}`);
    const objPath = this.#objectPath(bucket, key);
    const stream = createReadStream(objPath, opts?.range ? { start: opts.range.start, end: opts.range.end } : undefined);
    return { head, stream };
  }

  async putStream(
    bucket: StorageBucketRole,
    key: string,
    body: AsyncIterable<Uint8Array>,
    opts: PutStreamOptions,
  ): Promise<ObjectHead> {
    const objPath = this.#objectPath(bucket, key);
    if (opts.ifNoneMatch) {
      const existing = await this.head(bucket, key);
      if (existing) throw new Error(`Object already exists (If-None-Match): ${bucket}/${key}`);
    }
    await mkdir(path.dirname(objPath), { recursive: true });
    const out = createWriteStream(objPath);
    const hash = createHash("sha256");
    let written = 0;

    try {
      for await (const chunk of body) {
        if (opts.signal?.aborted) throw new Error("Upload aborted.");
        written += chunk.byteLength;
        hash.update(chunk);
        if (!out.write(chunk)) {
          await new Promise<void>((resolve, reject) => {
            out.once("drain", resolve);
            out.once("error", reject);
          });
        }
      }
      await new Promise<void>((resolve, reject) => {
        out.end(() => resolve());
        out.once("error", reject);
      });
    } catch (err) {
      out.destroy();
      await rm(objPath, { force: true });
      throw err;
    }

    const digest = hash.digest("hex");
    if (opts.sha256Hex && digest !== opts.sha256Hex) {
      await rm(objPath, { force: true });
      throw new Error(`SHA-256 mismatch: expected ${opts.sha256Hex}, got ${digest}`);
    }
    if (written !== opts.sizeBytes) {
      await rm(objPath, { force: true });
      throw new Error(`Size mismatch: expected ${opts.sizeBytes}, got ${written}`);
    }

    const meta: FsSidecarMeta = {
      contentType: opts.contentType,
      sha256Hex: digest,
      etag: `"${digest.slice(0, 32)}"`,
      sizeBytes: written,
      metadata: { ...(opts.metadata ?? {}) },
    };
    await writeFile(this.#metaPath(objPath), JSON.stringify(meta), "utf8");
    return {
      key: assertSafeKey(key),
      sizeBytes: written,
      contentType: meta.contentType,
      etag: meta.etag,
      sha256Hex: meta.sha256Hex,
      metadata: meta.metadata,
    };
  }

  async delete(bucket: StorageBucketRole, key: string): Promise<void> {
    const objPath = this.#objectPath(bucket, key);
    await Promise.all([
      rm(objPath, { force: true }),
      rm(this.#metaPath(objPath), { force: true }),
    ]);
  }

  async deletePrefix(bucket: StorageBucketRole, prefix: string): Promise<{ readonly deletedCount: number }> {
    const { keys } = await this.listPrefix(bucket, prefix, { limit: 10_000 });
    for (const item of keys) {
      await this.delete(bucket, item.key);
    }
    return { deletedCount: keys.length };
  }

  async listPrefix(
    bucket: StorageBucketRole,
    prefix: string,
    opts?: { readonly limit?: number },
  ): Promise<{ readonly keys: readonly ObjectHead[]; readonly nextCursor?: string }> {
    assertValidBucket(bucket);
    const bucketRoot = path.resolve(this.#baseDir, bucket);
    const results: ObjectHead[] = [];
    const limit = opts?.limit ?? 1000;
    const normalizedPrefix = prefix.replace(/^\/+/, "");

    const walk = async (dir: string): Promise<void> => {
      if (results.length >= limit) return;
      let entries;
      try {
        entries = await readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        if (results.length >= limit) return;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          await walk(full);
        } else if (!entry.name.endsWith(".receipts-meta.json")) {
          const rel = path.relative(bucketRoot, full).split(path.sep).join("/");
          if (!normalizedPrefix || rel.startsWith(normalizedPrefix)) {
            const head = await this.head(bucket, rel);
            if (head) results.push(head);
          }
        }
      }
    };

    await walk(bucketRoot);
    return { keys: results };
  }

  async createMultipartUpload(
    bucket: StorageBucketRole,
    key: string,
    opts: { readonly contentType: string; readonly metadata?: Readonly<Record<string, string>> },
  ): Promise<{ readonly uploadId: string }> {
    this.#objectPath(bucket, key);
    const uploadId = randomUUID();
    const dir = this.#multipartDir(bucket, uploadId);
    await mkdir(dir, { recursive: true });
    await writeFile(
      path.join(dir, "manifest.json"),
      JSON.stringify({ key: assertSafeKey(key), contentType: opts.contentType, metadata: opts.metadata ?? {} }),
      "utf8",
    );
    return { uploadId };
  }

  async writeMultipartPart(
    bucket: StorageBucketRole,
    uploadId: string,
    partNumber: number,
    bytes: Uint8Array,
  ): Promise<{ readonly etag: string }> {
    const dir = this.#multipartDir(bucket, uploadId);
    await writeFile(path.join(dir, `part-${String(partNumber).padStart(6, "0")}`), bytes);
    const etag = `"${createHash("md5").update(bytes).digest("hex")}"`;
    return { etag };
  }

  async signUploadPart(
    bucket: StorageBucketRole,
    key: string,
    uploadId: string,
    partNumber: number,
    _sizeBytes: number,
  ): Promise<{
    readonly url: string;
    readonly headers: Readonly<Record<string, string>>;
    readonly expiresAt: Date;
  }> {
    this.#objectPath(bucket, key);
    this.#multipartDir(bucket, uploadId);
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000);
    const params = new URLSearchParams({
      bucket,
      key: assertSafeKey(key),
      uploadId,
      partNumber: String(partNumber),
    });
    this.#signParams(params, "PUT", bucket, uploadId, partNumber, expiresAt);
    return {
      url: `${this.#publicBaseUrl}/multipart?${params.toString()}`,
      headers: {},
      expiresAt,
    };
  }

  async completeMultipartUpload(
    bucket: StorageBucketRole,
    key: string,
    uploadId: string,
    parts: readonly { readonly partNumber: number; readonly etag: string }[],
  ): Promise<ObjectHead> {
    const dir = this.#multipartDir(bucket, uploadId);
    const manifestRaw = await readFile(path.join(dir, "manifest.json"), "utf8");
    const manifest = JSON.parse(manifestRaw) as {
      key: string;
      contentType: string;
      metadata: Record<string, string>;
    };
    const objPath = this.#objectPath(bucket, key);
    await mkdir(path.dirname(objPath), { recursive: true });
    const sorted = [...parts].sort((a, b) => a.partNumber - b.partNumber);
    const hash = createHash("sha256");
    let total = 0;
    const out = createWriteStream(objPath);

    for (const part of sorted) {
      const partBytes = await readFile(
        path.join(dir, `part-${String(part.partNumber).padStart(6, "0")}`),
      );
      total += partBytes.byteLength;
      hash.update(partBytes);
      out.write(partBytes);
    }
    await new Promise<void>((resolve, reject) => {
      out.end(() => resolve());
      out.once("error", reject);
    });

    const sha256Hex = hash.digest("hex");
    const meta: FsSidecarMeta = {
      contentType: manifest.contentType,
      sha256Hex,
      etag: `"${sha256Hex.slice(0, 32)}-${sorted.length}"`,
      sizeBytes: total,
      metadata: manifest.metadata,
    };
    await writeFile(this.#metaPath(objPath), JSON.stringify(meta), "utf8");
    await rm(dir, { recursive: true, force: true });

    return {
      key: assertSafeKey(key),
      sizeBytes: total,
      contentType: meta.contentType,
      etag: meta.etag,
      sha256Hex,
      metadata: meta.metadata,
    };
  }

  async abortMultipartUpload(bucket: StorageBucketRole, _key: string, uploadId: string): Promise<void> {
    await rm(this.#multipartDir(bucket, uploadId), { recursive: true, force: true });
  }

  async signGetUrl(
    bucket: StorageBucketRole,
    key: string,
    opts: { readonly expiresInSec: number },
  ): Promise<{ readonly url: string; readonly expiresAt: Date }> {
    this.#objectPath(bucket, key);
    const expiresAt = new Date(Date.now() + opts.expiresInSec * 1000);
    const params = new URLSearchParams({ bucket, key: assertSafeKey(key) });
    this.#signParams(params, "GET", bucket, assertSafeKey(key), undefined, expiresAt);
    return {
      url: `${this.#publicBaseUrl}/object?${params.toString()}`,
      expiresAt,
    };
  }
}
