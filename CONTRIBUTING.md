# Contributing to `@receipts/engine`

Thank you for helping strengthen open, verifiable public-record infrastructure.

## Scope

`@receipts/engine` is intentionally kept **cloud-agnostic and zero-proprietary-SDK**:
- Core modules (`ports/`, `provenance/`, `media/`, `documents/`, `evidence/`) must never import cloud vendor SDKs (AWS, GCP, Azure, OpenRouter, etc.).
- Every deterministic verifier (`verifyAcquisitionManifestAgainstFile`, `verifyPortableReceiptBundle`, `checkCitations`, `untrustedBlock`) must remain pure, reproducible, and covered by Vitest unit tests.

## Development Workflow

```bash
pnpm install
pnpm build
pnpm test
```

## License

By submitting a contribution, you agree that your contribution is licensed under the **Apache License, Version 2.0** (see `LICENSE`).
