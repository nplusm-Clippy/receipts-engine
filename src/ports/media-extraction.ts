import type { StorageBucketRole } from "./storage.js";

export type ExtractionModality = "speech" | "ocr" | "scene";

export interface CanonicalSpeechWord {
  readonly text: string;
  readonly startMs: number;
  readonly endMs: number;
  readonly confidence?: number;
}

export interface CanonicalSpeechSegment {
  readonly ordinal: number;
  readonly startMs: number;
  readonly endMs: number;
  readonly text: string;
  readonly speakerLabel?: string;
  readonly language?: string;
  readonly confidence?: number;
  readonly words?: readonly CanonicalSpeechWord[];
}

export interface CanonicalOcrWord {
  readonly text: string;
  readonly confidence?: number;
  readonly bbox?: readonly [number, number, number, number];
}

export interface CanonicalOcrObservation {
  readonly frameOrdinal: number;
  readonly timestampMs: number | null;
  readonly words: readonly CanonicalOcrWord[];
}

export interface CanonicalSceneObservation {
  readonly kind: "shot" | "chapter";
  readonly ordinal: number;
  readonly startMs: number | null;
  readonly endMs: number | null;
  readonly summary?: string;
}

export interface MediaExtractionBundle {
  readonly provider: string;
  readonly modelId: string;
  readonly configSha256Hex: string;
  readonly rawArtifactSha256Hex: string;
  readonly rawArtifactJson?: unknown;
  /** True when speech/ocr/scene timestamps in this bundle are relative to window.requestStartMs. */
  readonly windowRelativeTimestamps?: boolean;
  readonly speech?: readonly CanonicalSpeechSegment[];
  readonly ocr?: readonly CanonicalOcrObservation[];
  readonly scenes?: readonly CanonicalSceneObservation[];
  readonly usage: {
    readonly billableMs: number;
    readonly estimatedCostMicros?: bigint;
  };
}

export interface MediaWindowRef {
  readonly ordinal: number;
  readonly coreStartMs: number;
  readonly coreEndMs: number;
  readonly requestStartMs: number;
  readonly requestEndMs: number;
}

export interface MediaAssetRef {
  readonly bucket: StorageBucketRole;
  readonly key: string;
  readonly versionId?: string;
  readonly localFilePath?: string;
  readonly signedUrl?: string;
  readonly sha256Hex: string;
  readonly mimeType: "video/mp4" | "audio/mp4" | "audio/mpeg" | "audio/wav";
  readonly durationMs: number;
  readonly hasAudio: boolean;
  readonly hasVideo: boolean;
}

export interface MediaExtractionRequest {
  readonly idempotencyKey: string;
  readonly workspaceId?: string;
  readonly sourceId?: string;
  readonly mediaRef: MediaAssetRef;
  readonly window: MediaWindowRef;
  readonly requestedModalities: readonly ExtractionModality[];
}

export type AsyncJobStatus<T> =
  | { readonly state: "pending"; readonly recommendedPollAfterMs?: number }
  | { readonly state: "succeeded"; readonly result: T }
  | { readonly state: "failed"; readonly code: string; readonly retryable: boolean; readonly message?: string };

export interface MediaWindowPolicy {
  readonly maxWindowMs: number;
  readonly minWindowMs: number;
  readonly overlapMs: number;
  readonly maxAssetBytes: number;
}

export interface MediaTranscriptionAndExtractionPort {
  readonly provider: string;
  readonly modelId: string;
  readonly configSha256Hex: string;
  readonly capabilities: readonly ExtractionModality[];
  readonly executionMode: "sync" | "async";
  readonly windowPolicy: MediaWindowPolicy;

  quoteMicros(request: MediaExtractionRequest): bigint;

  submit(
    request: MediaExtractionRequest,
    signal: AbortSignal,
  ): Promise<{ readonly externalJobId: string; readonly immediateResult?: MediaExtractionBundle }>;

  poll?(
    externalJobId: string,
    request: MediaExtractionRequest,
    signal: AbortSignal,
  ): Promise<AsyncJobStatus<MediaExtractionBundle>>;

  close?(): Promise<void> | void;
}
