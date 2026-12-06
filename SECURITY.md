# Security Policy

## Scope

Security-critical guarantees enforced by `@receipts/engine`:
1. **SSRF Protection (`src/adapters/http-crawl.ts`)**: Blocks loopback, RFC-1918 private, link-local, metadata (`169.254.169.254`), and IPv6 ULA targets across all DNS resolutions and HTTP redirects.
2. **Prompt-Injection Sandboxing (`src/evidence/untrusted.ts`)**: Escapes delimiters, neutralizes Markdown headings/rules, and UTF-8-safely bounds untrusted transcript/OCR/document content.
3. **Deterministic Quote Verification (`src/evidence/citations.ts`)**: Prevents hallucinated citation handles and unverified direct quotations from passing as grounded facts.
4. **Cryptographic Provenance (`src/provenance/`)**: Verifies SHA-256 file acquisition manifests and portable Receipt bundle digests without trusting mutable metadata.

## Reporting a Vulnerability

Please open a private security advisory on GitHub or email the maintainers with reproduction steps rather than disclosing active exploits publicly.
