export type DocumentBlockKind =
  | "paragraph"
  | "heading"
  | "table"
  | "list_item"
  | "caption"
  | "code";

export interface ExtractedDocumentBlock {
  readonly ordinal: number;
  readonly kind: DocumentBlockKind;
  readonly text: string;
  readonly startOffset: number;
  readonly endOffset: number;
  readonly pageNumber?: number;
  readonly bbox?: readonly [number, number, number, number];
}

export interface ExtractedDocument {
  readonly parserId: string;
  readonly parserVersion: string;
  readonly fileName: string;
  readonly mimeType: string;
  readonly originalSha256Hex: string;
  readonly canonicalText: string;
  readonly canonicalSha256Hex: string;
  readonly lineCount: number;
  readonly pageCount?: number;
  readonly blocks: readonly ExtractedDocumentBlock[];
  readonly usage?: {
    readonly pages: number;
    readonly estimatedCostMicros?: bigint;
  };
}

export interface DocumentExtractionInput {
  readonly fileName: string;
  readonly mimeType: string;
  readonly bytes: Uint8Array;
  readonly sha256Hex?: string;
}

export interface DocumentExtractionPort {
  readonly provider: string;
  readonly supportedMimeTypes: readonly string[];
  extract(input: DocumentExtractionInput, signal?: AbortSignal): Promise<ExtractedDocument>;
}
