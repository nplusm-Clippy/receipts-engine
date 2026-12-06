# `@receipts/engine`

[![License](https://img.shields.io/badge/License-Apache_2.0-blue.svg)](LICENSE)

**Open-source verifiable media/document acquisition, normalization, canonical evidence graph, deterministic citation verification, and swappable provider-port engine for [Receipts](https://github.com/nplusm-Clippy/Receipts).**

> Anyone — journalists, researchers, archivists, grant reviewers, or AI agents — can use this standalone package and CLI to independently reproduce and cryptographically verify how Receipts acquires files, normalizes timelines, attaches global provenance, verifies verbatim citations, and sandboxes untrusted content.

---

## Key Capabilities

1. **Verifiable Acquisition Manifests (`src/provenance/acquisition-manifest.ts`)**
   - Deterministic canonical JSON + SHA-256 byte proofs for local files and archived web snapshots.
   - `verifyAcquisitionManifestAgainstFile()` detects even 1-byte tampering.
2. **Deterministic Media & Document Normalization (`src/media/`, `src/documents/`)**
   - `probeMediaFile()`: Deterministic `ffprobe` metadata & `probeSha256Hex`.
   - `normalizeMediaLinear1x()`: VFR-safe CFR `linear-1x-v1` `ffmpeg` normalization so global millisecond timestamps stay locked across transcription providers and video playback.
   - `computeMediaWindows()` & `mergeWindowedSpeechSegments()`: Provider-agnostic overlap window partitioning and midpoint-ownership seam deduplication.
   - `DeterministicUtf8DocumentAdapter`: Exact UTF-16 span parser with CRLF/surrogate-pair boundary safety and binary-control rejection.
3. **Evidence-Bound Verification & Prompt-Injection Sandboxing (`src/evidence/`)**
   - `EvidenceRegistry`: Turn-local handles (`E1..E200`) preserving non-toggleable raw `startMs`/`endMs`/`segmentId`/`evidenceVersion`/`sourceContentSha256Hex`/`contextUrl`.
   - `checkCitations()` & `normaliseForQuote()`: Deterministic NFKC verbatim quote verification and automatic abstention (`UNKNOWN_CITATION`, `UNCITED_QUOTE`, `QUOTE_NOT_IN_EVIDENCE`).
   - `untrustedBlock()`: UTF-8-safe prompt-injection delimiter for untrusted speech, OCR, and web excerpts.
   - `evaluateRetrievalRecall()`: Reproducible Recall@1/5/10 + MRR benchmark harness.
4. **Portable Self-Verifying Receipt Bundles (`src/provenance/portable-receipt.ts`)**
   - Open Zod schema for single-passage and side-by-side comparison Receipts (`PortableReceiptBundle` + `ReceiptSourceProvenance`) verified via canonical `snapshotSha256Hex`.
5. **8 Zero-SDK Swappable Provider Ports (`src/ports/`)**
   - `ObjectStoragePort` · `MediaTranscriptionAndExtractionPort` · `DocumentExtractionPort` · `MultimodalEmbeddingPort` · `ReasoningModelPort` & `EvidenceRerankPort` · `WebDiscoveryAndCrawlPort` · `JobQueuePort` · Platform ports (`Identity`, `Email`, `Secrets`, `Observability`, `AuditJournal`).
   - Ships with clean reference adapters (`FsStorageAdapter`, `PostgresSkipLockedQueue`, `DirectSsrfSafeHttpAdapter`, `EnvSecretAdapter`, `StdoutObservabilityAdapter`).

---

## Reproducible Quickstart (CLI & Tests)

Requires Node.js `>= 22` and `ffmpeg`/`ffprobe` (external user-installed binaries).

```bash
pnpm install
pnpm build
pnpm test

# Generate and cryptographically verify an acquisition manifest on the included fixture:
node dist/cli/index.js ingest fixtures/clock-excerpt.mp4 --probe --out /tmp/manifest.json
node dist/cli/index.js verify-manifest /tmp/manifest.json fixtures/clock-excerpt.mp4
```

## License

Licensed under the **Apache License, Version 2.0** (see [LICENSE](LICENSE) and [NOTICE](NOTICE)).
