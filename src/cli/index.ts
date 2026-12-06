#!/usr/bin/env node
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  buildAcquisitionManifest,
  verifyAcquisitionManifestAgainstFile,
} from "../provenance/acquisition-manifest.js";
import { sha256File } from "../provenance/canonical-json.js";
import { verifyPortableReceiptBundle } from "../provenance/portable-receipt.js";
import { probeMediaFile } from "../media/probe.js";
import { normalizeMediaLinear1x, TIMEBASE_POLICY } from "../media/normalize.js";
import { EvidenceRegistry, type EvidenceItem } from "../evidence/registry.js";
import { checkCitations } from "../evidence/citations.js";
import { evaluateRetrievalRecall, type RecallEvalCase } from "../evidence/recall-eval.js";

function guessMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === ".mp4") return "video/mp4";
  if (ext === ".mp3") return "audio/mpeg";
  if (ext === ".wav") return "audio/wav";
  if (ext === ".m4a") return "audio/mp4";
  if (ext === ".md") return "text/markdown";
  if (ext === ".txt") return "text/plain";
  if (ext === ".pdf") return "application/pdf";
  return "application/octet-stream";
}

async function main(): Promise<void> {
  const [cmd, ...rest] = process.argv.slice(2);
  if (!cmd || cmd === "--help" || cmd === "-h") {
    console.log(
      [
        "receipts-engine (Apache-2.0)",
        "",
        "Commands:",
        "  ingest <file> [--probe] [--normalize <out.mp4>] [--out <manifest.json>]",
        "  verify-manifest <manifest.json> <file>",
        "  verify-receipt <receipt-bundle.json>",
        "  verify-citations <evidence.json> <answer.txt>",
        "  eval-recall <cases.json>",
      ].join("\n"),
    );
    return;
  }

  if (cmd === "ingest") {
    const filePath = rest[0];
    if (!filePath) throw new Error("Usage: receipts-engine ingest <file>");
    const doProbe = rest.includes("--probe") || rest.includes("--normalize");
    const normIdx = rest.indexOf("--normalize");
    const normOut = normIdx >= 0 ? rest[normIdx + 1] : undefined;
    const outIdx = rest.indexOf("--out");
    const outPath = outIdx >= 0 ? rest[outIdx + 1] : undefined;

    const { sha256Hex, sizeBytes } = await sha256File(filePath);
    let mediaProbeSha256Hex: string | undefined;
    let normalizedSha256Hex: string | undefined;
    let durationMs: number | undefined;
    let timebasePolicy: typeof TIMEBASE_POLICY | undefined;

    if (doProbe) {
      const probe = await probeMediaFile(filePath);
      mediaProbeSha256Hex = probe.probeSha256Hex;
      durationMs = probe.durationMs;
      if (normOut) {
        const normalized = await normalizeMediaLinear1x({
          inputPath: filePath,
          outputPath: normOut,
          hasVideo: probe.hasVideo,
          hasAudio: probe.hasAudio,
        });
        normalizedSha256Hex = normalized.sha256Hex;
        durationMs = normalized.probe.durationMs;
        timebasePolicy = normalized.timebasePolicy;
      }
    }

    const manifest = buildAcquisitionManifest({
      schemaVersion: "receipts.acquisition.v1",
      acquiredAt: new Date().toISOString(),
      mimeType: guessMimeType(filePath),
      sizeBytes,
      sha256Hex,
      source: { kind: "local-file", fileName: path.basename(filePath) },
      ...(mediaProbeSha256Hex ? { mediaProbeSha256Hex } : {}),
      ...(normalizedSha256Hex ? { normalizedSha256Hex } : {}),
      ...(timebasePolicy ? { timebasePolicy } : {}),
      ...(durationMs !== undefined ? { durationMs } : {}),
    });

    const json = JSON.stringify(manifest, null, 2);
    if (outPath) {
      await writeFile(outPath, json + "\n", "utf8");
    } else {
      console.log(json);
    }
    return;
  }

  if (cmd === "verify-manifest") {
    const [manifestPath, filePath] = rest;
    if (!manifestPath || !filePath) {
      throw new Error("Usage: receipts-engine verify-manifest <manifest.json> <file>");
    }
    const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as unknown;
    const result = await verifyAcquisitionManifestAgainstFile(manifest, filePath);
    console.log(JSON.stringify(result, null, 2));
    if (!result.valid) process.exitCode = 1;
    return;
  }

  if (cmd === "verify-receipt") {
    const [bundlePath] = rest;
    if (!bundlePath) throw new Error("Usage: receipts-engine verify-receipt <receipt-bundle.json>");
    const bundle = JSON.parse(await readFile(bundlePath, "utf8")) as unknown;
    const result = verifyPortableReceiptBundle(bundle);
    console.log(JSON.stringify(result, null, 2));
    if (!result.valid) process.exitCode = 1;
    return;
  }

  if (cmd === "verify-citations") {
    const [evidencePath, answerPath] = rest;
    if (!evidencePath || !answerPath) {
      throw new Error("Usage: receipts-engine verify-citations <evidence.json> <answer.txt>");
    }
    const items = JSON.parse(await readFile(evidencePath, "utf8")) as EvidenceItem[];
    const answer = await readFile(answerPath, "utf8");
    const registry = new EvidenceRegistry();
    registry.registerMany(items);
    const result = checkCitations(answer, registry);
    console.log(JSON.stringify(result, null, 2));
    if (result.status !== "ok") process.exitCode = 1;
    return;
  }

  if (cmd === "eval-recall") {
    const [casesPath] = rest;
    if (!casesPath) throw new Error("Usage: receipts-engine eval-recall <cases.json>");
    const cases = JSON.parse(await readFile(casesPath, "utf8")) as RecallEvalCase[];
    console.log(JSON.stringify(evaluateRetrievalRecall(cases), null, 2));
    return;
  }

  throw new Error(`Unknown command: ${cmd}`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
