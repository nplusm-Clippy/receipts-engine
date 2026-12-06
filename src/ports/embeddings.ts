import type { AsyncJobStatus, MediaExtractionRequest } from "./media-extraction.js";

export type EmbeddingModality = "visual" | "audio" | "transcription" | "text" | "image";
export type DistanceMetric = "cosine" | "l2" | "inner_product";

export interface EmbeddingModelSpec {
  readonly spaceKey: string;
  readonly provider: string;
  readonly modelId: string;
  readonly dimensions: number;
  readonly distanceMetric: DistanceMetric;
  readonly supportedModalities: readonly EmbeddingModality[];
  readonly maxQueryBytes: number;
  readonly configSha256Hex: string;
}

export interface TimedEmbeddingVector {
  readonly ordinal: number;
  readonly modality: EmbeddingModality;
  readonly startMs?: number;
  readonly endMs?: number;
  readonly blockOrdinal?: number;
  readonly vector: Float32Array;
}

export interface MultimodalEmbeddingPort {
  readonly spec: EmbeddingModelSpec;

  embedQuery(
    text: string,
    signal: AbortSignal,
  ): Promise<{ readonly vector: Float32Array; readonly costMicros?: bigint }>;

  embedTextBatch?(
    chunks: readonly { readonly ordinal: number; readonly text: string }[],
    signal: AbortSignal,
  ): Promise<readonly TimedEmbeddingVector[]>;

  submitMediaWindow?(
    request: MediaExtractionRequest,
    modalities: readonly ("visual" | "audio" | "transcription")[],
    signal: AbortSignal,
  ): Promise<{
    readonly externalJobId: string;
    readonly immediate?: readonly TimedEmbeddingVector[];
  }>;

  pollMediaWindow?(
    externalJobId: string,
    request: MediaExtractionRequest,
    signal: AbortSignal,
  ): Promise<AsyncJobStatus<readonly TimedEmbeddingVector[]>>;
}
