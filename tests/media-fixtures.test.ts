import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { normalizeMediaLinear1x, probeMediaFile } from "../src/index.js";

const fixtureMp4 = path.resolve(import.meta.dirname, "../fixtures/clock-excerpt.mp4");

describe("media probe & linear-1x-v1 normalization (fixture integration)", () => {
  it("probes deterministic fixture and produces stable probeSha256Hex", async () => {
    const p1 = await probeMediaFile(fixtureMp4);
    const p2 = await probeMediaFile(fixtureMp4);
    expect(p1.durationMs).toBeGreaterThan(0);
    expect(p1.probeSha256Hex).toBe(p2.probeSha256Hex);
  });

  it("normalizes fixture to linear-1x-v1 MP4 with single-pass output SHA-256", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "receipts-engine-norm-"));
    try {
      const probe = await probeMediaFile(fixtureMp4);
      const outPath = path.join(dir, "normalized.mp4");
      const res = await normalizeMediaLinear1x({
        inputPath: fixtureMp4,
        outputPath: outPath,
        hasVideo: probe.hasVideo,
        hasAudio: probe.hasAudio,
      });
      expect(res.timebasePolicy).toBe("linear-1x-v1");
      expect(res.sha256Hex).toMatch(/^[a-f0-9]{64}$/);
      expect(res.sizeBytes).toBeGreaterThan(0);
      expect(res.probe.durationMs).toBeGreaterThan(0);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
