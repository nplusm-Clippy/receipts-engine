import type {
  DocumentExtractionInput,
  DocumentExtractionPort,
  ExtractedDocument,
  ExtractedDocumentBlock,
} from "../ports/document-extraction.js";
import { sha256Hex } from "../provenance/canonical-json.js";

export const TEXT_SOURCE_MAX_BYTES = 2 * 1024 * 1024; // 2 MiB
export const TEXT_SOURCE_MAX_LINES = 40_000;

export interface TextLineSpan {
  readonly lineNumber: number;
  readonly startOffset: number;
  readonly endOffset: number;
  readonly lineEnding: "" | "\n" | "\r" | "\r\n";
}

export interface TextDocumentPosition {
  readonly offset: number;
  readonly line: number;
  readonly column: number;
}

export class TextDocumentParseError extends Error {
  readonly code:
    | "UNSUPPORTED_FORMAT"
    | "DOCUMENT_TOO_LARGE"
    | "EMPTY_DOCUMENT"
    | "INVALID_UTF8"
    | "UNSUPPORTED_CONTROL"
    | "TOO_MANY_LINES"
    | "INVALID_SPAN";

  constructor(code: TextDocumentParseError["code"], message: string) {
    super(message);
    this.name = "TextDocumentParseError";
    this.code = code;
  }
}

export function isValidUtf16Boundary(text: string, offset: number): boolean {
  if (!Number.isInteger(offset) || offset < 0 || offset > text.length) return false;
  if (offset === 0 || offset === text.length) return true;
  const prev = text.charCodeAt(offset - 1);
  const curr = text.charCodeAt(offset);
  // Do not split CRLF or surrogate pairs.
  if (prev === 13 && curr === 10) return false;
  if (prev >= 0xd800 && prev <= 0xdbff && curr >= 0xdc00 && curr <= 0xdfff) return false;
  return true;
}

export function sliceExactTextSpan(
  canonicalText: string,
  startOffset: number,
  endOffset: number,
): string {
  if (
    !isValidUtf16Boundary(canonicalText, startOffset) ||
    !isValidUtf16Boundary(canonicalText, endOffset) ||
    endOffset <= startOffset
  ) {
    throw new TextDocumentParseError(
      "INVALID_SPAN",
      `Invalid UTF-16 span [${startOffset}, ${endOffset}].`,
    );
  }
  return canonicalText.slice(startOffset, endOffset);
}

export function computeLineSpans(text: string): readonly TextLineSpan[] {
  const lines: TextLineSpan[] = [];
  let startOffset = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch !== "\r" && ch !== "\n") continue;
    const lineEnding: TextLineSpan["lineEnding"] =
      ch === "\r" && text[i + 1] === "\n" ? "\r\n" : ch;
    if (lines.length >= TEXT_SOURCE_MAX_LINES - 1) {
      throw new TextDocumentParseError(
        "TOO_MANY_LINES",
        `Text files must contain at most ${TEXT_SOURCE_MAX_LINES} lines.`,
      );
    }
    lines.push({ lineNumber: lines.length + 1, startOffset, endOffset: i, lineEnding });
    i += lineEnding.length - 1;
    startOffset = i + 1;
  }
  lines.push({ lineNumber: lines.length + 1, startOffset, endOffset: text.length, lineEnding: "" });
  return lines;
}

export function offsetToLineColumn(
  lines: readonly TextLineSpan[],
  offset: number,
): TextDocumentPosition {
  let low = 0;
  let high = lines.length - 1;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (lines[mid]!.startOffset <= offset) low = mid;
    else high = mid - 1;
  }
  const line = lines[low]!;
  return { offset, line: line.lineNumber, column: offset - line.startOffset + 1 };
}

function buildParagraphBlocks(
  text: string,
  lines: readonly TextLineSpan[],
): readonly ExtractedDocumentBlock[] {
  const blocks: ExtractedDocumentBlock[] = [];
  let blockStart: number | null = null;
  let blockEnd = 0;

  const flush = () => {
    if (blockStart === null) return;
    const slice = text.slice(blockStart, blockEnd);
    const trimmed = slice.trim();
    if (trimmed) {
      const kind: ExtractedDocumentBlock["kind"] = /^#{1,6}\s/.test(trimmed)
        ? "heading"
        : /^[-*+]\s|\d+\.\s/.test(trimmed)
          ? "list_item"
          : /^```/.test(trimmed)
            ? "code"
            : "paragraph";
      blocks.push({
        ordinal: blocks.length,
        kind,
        text: slice,
        startOffset: blockStart,
        endOffset: blockEnd,
      });
    }
    blockStart = null;
  };

  for (const line of lines) {
    const content = text.slice(line.startOffset, line.endOffset);
    if (content.trim().length === 0) {
      flush();
    } else {
      if (blockStart === null) blockStart = line.startOffset;
      blockEnd = line.endOffset;
    }
  }
  flush();
  return blocks;
}

export class DeterministicUtf8DocumentAdapter implements DocumentExtractionPort {
  readonly provider = "deterministic-utf8";
  readonly supportedMimeTypes = ["text/plain", "text/markdown"] as const;

  async extract(input: DocumentExtractionInput): Promise<ExtractedDocument> {
    if (
      !this.supportedMimeTypes.includes(input.mimeType as "text/plain" | "text/markdown") &&
      !/\.(txt|md)$/i.test(input.fileName)
    ) {
      throw new TextDocumentParseError(
        "UNSUPPORTED_FORMAT",
        "Choose a UTF-8 .txt or .md file.",
      );
    }
    if (input.bytes.byteLength === 0) {
      throw new TextDocumentParseError("EMPTY_DOCUMENT", "The text file is empty.");
    }
    if (input.bytes.byteLength > TEXT_SOURCE_MAX_BYTES) {
      throw new TextDocumentParseError(
        "DOCUMENT_TOO_LARGE",
        `Text files must be at most ${TEXT_SOURCE_MAX_BYTES} bytes.`,
      );
    }

    const bytes = Uint8Array.from(input.bytes);
    let text: string;
    try {
      text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    } catch {
      throw new TextDocumentParseError("INVALID_UTF8", "File is not valid UTF-8.");
    }
    if (!text.trim()) {
      throw new TextDocumentParseError("EMPTY_DOCUMENT", "File contains only whitespace.");
    }
    if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/u.test(text)) {
      throw new TextDocumentParseError(
        "UNSUPPORTED_CONTROL",
        "File contains binary control characters.",
      );
    }

    const lines = computeLineSpans(text);
    const blocks = buildParagraphBlocks(text, lines);
    const originalSha256Hex = input.sha256Hex ?? sha256Hex(bytes);
    const canonicalSha256Hex = sha256Hex(text);

    return {
      parserId: this.provider,
      parserVersion: "1.0.0",
      fileName: input.fileName,
      mimeType: /\.md$/i.test(input.fileName) ? "text/markdown" : "text/plain",
      originalSha256Hex,
      canonicalText: text,
      canonicalSha256Hex,
      lineCount: lines.length,
      blocks,
    };
  }
}
