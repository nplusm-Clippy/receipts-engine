export interface WebSearchResult {
  readonly url: string;
  readonly title: string;
  readonly snippet?: string;
  readonly publishedAt?: string;
  readonly score?: number;
}

export interface ArchivedWebSnapshot {
  readonly requestedUrl: string;
  readonly finalUrl: string;
  readonly fetchedAt: Date;
  readonly statusCode: number;
  readonly contentType: string;
  readonly rawBytesSha256Hex: string;
  readonly rawBytes: Uint8Array;
  readonly extractedMarkdown?: string;
  readonly responseHeaders: Readonly<Record<string, string>>;
}

export interface WebDiscoveryAndCrawlPort {
  readonly provider: string;

  search?(
    query: string,
    opts: {
      readonly maxResults: number;
      readonly domains?: readonly string[];
      readonly signal?: AbortSignal;
    },
  ): Promise<readonly WebSearchResult[]>;

  fetchSnapshot(
    url: string,
    opts: {
      readonly maxBytes: number;
      readonly formats?: readonly ("raw" | "markdown")[];
      readonly signal?: AbortSignal;
    },
  ): Promise<ArchivedWebSnapshot>;
}
