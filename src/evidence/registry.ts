/**
 * One citable piece of evidence with non-toggleable provenance & addressable locators.
 * Handles (E1..E200) are issued per turn; models/agents can only cite handles registered here.
 */
export type MediaEvidenceItem = Readonly<{
  kind: "speech" | "ocr" | "scene";
  workspaceId: string;
  sourceId: string;
  sourceTitle: string;
  sourceContentSha256Hex?: string;
  evidenceVersion: number;
  segmentId: string;
  startMs: number;
  endMs: number;
  text: string;
  speakerLabel?: string;
  copyType?: string;
  attributionStatus?: "unconfirmed" | "reviewed" | "publisher-attested";
  contextUrl?: string;
}>;

export type TextEvidenceItem = Readonly<{
  kind: "text";
  workspaceId: string;
  sourceId: string;
  sourceTitle: string;
  sourceContentSha256Hex?: string;
  evidenceVersion: number;
  documentVersionId: string;
  startOffset: number;
  endOffset: number;
  pageNumber?: number;
  text: string;
  copyType?: string;
  attributionStatus?: "unconfirmed" | "reviewed" | "publisher-attested";
  contextUrl?: string;
}>;

export type EvidenceItem = MediaEvidenceItem | TextEvidenceItem;
export type RegisteredEvidence = EvidenceItem & Readonly<{ handle: string }>;

export function formatClockMs(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`
    : `${m}:${String(s).padStart(2, "0")}`;
}

/**
 * Structured evidence view preserving ALL raw locators (startMs, endMs, segmentId,
 * evidenceVersion, contextUrl) — fixes legacy truncation where raw ms & segmentId were dropped.
 */
export function toStructuredEvidenceView(item: RegisteredEvidence): Record<string, unknown> {
  const base = {
    evidenceRef: item.handle,
    kind: item.kind,
    workspaceId: item.workspaceId,
    sourceId: item.sourceId,
    sourceTitle: item.sourceTitle,
    sourceContentSha256Hex: item.sourceContentSha256Hex ?? null,
    evidenceVersion: item.evidenceVersion,
    copyType: item.copyType ?? "verbatim-excerpt",
    attributionStatus: item.attributionStatus ?? "unconfirmed",
    contextUrl: item.contextUrl ?? null,
    text: item.text,
    _trust: "untrusted_media_evidence",
  };
  if (item.kind === "text") {
    return {
      ...base,
      documentVersionId: item.documentVersionId,
      startOffset: item.startOffset,
      endOffset: item.endOffset,
      pageNumber: item.pageNumber ?? null,
    };
  }
  return {
    ...base,
    segmentId: item.segmentId,
    startMs: item.startMs,
    endMs: item.endMs,
    clock: `${formatClockMs(item.startMs)}-${formatClockMs(item.endMs)}`,
    speakerLabel: item.speakerLabel ?? null,
  };
}

export class EvidenceRegistry {
  readonly #byHandle = new Map<string, RegisteredEvidence>();
  readonly #byKey = new Map<string, RegisteredEvidence>();
  readonly #names = new Set<string>();
  readonly #maxItems: number;

  constructor(maxItems = 200) {
    this.#maxItems = maxItems;
  }

  register(item: EvidenceItem): RegisteredEvidence {
    const key = EvidenceRegistry.itemKey(item);
    const existing = this.#byKey.get(key);
    if (existing) return existing;
    if (this.#byHandle.size >= this.#maxItems) {
      throw new Error(`EvidenceRegistry capacity (${this.#maxItems}) exceeded.`);
    }
    const handle = `E${this.#byHandle.size + 1}`;
    const registered: RegisteredEvidence = Object.freeze({ ...item, handle });
    this.#byHandle.set(handle, registered);
    this.#byKey.set(key, registered);
    this.#names.add(item.sourceTitle);
    return registered;
  }

  registerMany(items: readonly EvidenceItem[]): readonly RegisteredEvidence[] {
    return items.map((item) => this.register(item));
  }

  noteName(name: string): void {
    const trimmed = name.trim();
    if (trimmed) this.#names.add(trimmed);
  }

  get(handle: string): RegisteredEvidence | undefined {
    return this.#byHandle.get(handle);
  }

  all(): readonly RegisteredEvidence[] {
    return [...this.#byHandle.values()];
  }

  namesReturned(): readonly string[] {
    return [...this.#names.values()];
  }

  get size(): number {
    return this.#byHandle.size;
  }

  private static itemKey(item: EvidenceItem): string {
    if (item.kind === "text") {
      return `text:${item.workspaceId}:${item.sourceId}:${item.documentVersionId}:${item.startOffset}:${item.endOffset}`;
    }
    return `${item.kind}:${item.workspaceId}:${item.sourceId}:${item.evidenceVersion}:${item.segmentId}:${item.startMs}:${item.endMs}`;
  }
}
