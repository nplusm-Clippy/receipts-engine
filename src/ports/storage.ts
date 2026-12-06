export type StorageBucketRole =
  | "quarantine"
  | "artifacts"
  | "exports"
  | "restricted-payloads"
  | "public-clips"
  | "audit-journal";

export interface StorageCapabilities {
  readonly versioning: boolean;
  readonly conditionalPutIfNoneMatch: boolean;
  readonly multipartUpload: boolean;
  readonly serverSideCopy: boolean;
  readonly objectLockWorm: boolean;
}

export interface ObjectHead {
  readonly key: string;
  readonly sizeBytes: number;
  readonly contentType: string;
  readonly etag: string;
  readonly versionId?: string;
  readonly sha256Hex?: string;
  readonly metadata: Readonly<Record<string, string>>;
}

export interface PutStreamOptions {
  readonly sizeBytes: number;
  readonly contentType: string;
  readonly sha256Hex: string;
  readonly metadata?: Readonly<Record<string, string>>;
  readonly ifNoneMatch?: boolean;
  readonly signal?: AbortSignal;
}

export interface ObjectStoragePort {
  readonly provider: string;
  readonly capabilities: StorageCapabilities;

  head(
    bucket: StorageBucketRole,
    key: string,
    opts?: { readonly versionId?: string; readonly signal?: AbortSignal },
  ): Promise<ObjectHead | null>;

  getStream(
    bucket: StorageBucketRole,
    key: string,
    opts?: {
      readonly versionId?: string;
      readonly range?: { readonly start: number; readonly end: number };
      readonly signal?: AbortSignal;
    },
  ): Promise<{ readonly head: ObjectHead; readonly stream: AsyncIterable<Uint8Array> }>;

  putStream(
    bucket: StorageBucketRole,
    key: string,
    body: AsyncIterable<Uint8Array>,
    opts: PutStreamOptions,
  ): Promise<ObjectHead>;

  delete(
    bucket: StorageBucketRole,
    key: string,
    opts?: { readonly versionId?: string; readonly signal?: AbortSignal },
  ): Promise<void>;

  deletePrefix(
    bucket: StorageBucketRole,
    prefix: string,
    opts?: { readonly signal?: AbortSignal },
  ): Promise<{ readonly deletedCount: number }>;

  listPrefix(
    bucket: StorageBucketRole,
    prefix: string,
    opts?: { readonly cursor?: string; readonly limit?: number; readonly signal?: AbortSignal },
  ): Promise<{ readonly keys: readonly ObjectHead[]; readonly nextCursor?: string }>;

  createMultipartUpload(
    bucket: StorageBucketRole,
    key: string,
    opts: { readonly contentType: string; readonly metadata?: Readonly<Record<string, string>> },
  ): Promise<{ readonly uploadId: string }>;

  signUploadPart(
    bucket: StorageBucketRole,
    key: string,
    uploadId: string,
    partNumber: number,
    sizeBytes: number,
    sha256Base64?: string,
  ): Promise<{
    readonly url: string;
    readonly headers: Readonly<Record<string, string>>;
    readonly expiresAt: Date;
  }>;

  completeMultipartUpload(
    bucket: StorageBucketRole,
    key: string,
    uploadId: string,
    parts: readonly { readonly partNumber: number; readonly etag: string }[],
  ): Promise<ObjectHead>;

  abortMultipartUpload(
    bucket: StorageBucketRole,
    key: string,
    uploadId: string,
  ): Promise<void>;

  signGetUrl(
    bucket: StorageBucketRole,
    key: string,
    opts: {
      readonly versionId?: string;
      readonly expiresInSec: number;
      readonly contentDisposition?: string;
    },
  ): Promise<{ readonly url: string; readonly expiresAt: Date }>;
}
