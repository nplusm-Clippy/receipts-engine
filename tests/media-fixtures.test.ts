import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { extractAudioWindowForStt, normalizeMediaLinear1x, probeMediaFile } from "../src/index.js";

const fixtureMp4 = path.resolve(import.meta.dirname, "../fixtures/clock-excerpt.mp4");

describe("media probe & linear-1x-v1 normalization (fixture integration)", () => {
  it("extracts a four-second audio-only MP4 window for STT", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "receipts-engine-stt-"));
    try {
      const outputPath = path.join(dir, "window.mp4");
      const result = await extractAudioWindowForStt({
        inputPath: path.resolve(import.meta.dirname, "../fixtures/source-clock-speech.mp4"),
        outputPath,
        startMs: 0,
        endMs: 4000,
      });
      expect(result).toEqual({ outputPath, mimeType: "audio/mp4", sizeBytes: expect.any(Number) });
      expect(result.sizeBytes).toBeGreaterThan(0);
      expect((await readFile(outputPath)).toString("ascii", 4, 8)).toBe("ftyp");
      const probe = await probeMediaFile(outputPath);
      expect(probe.hasAudio).toBe(true);
      expect(probe.hasVideo).toBe(false);
      expect(Math.abs(probe.durationMs - 4000)).toBeLessThan(150);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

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
      const videoStream = res.probe.streams.find((s) => s.codecType === "video");
      expect(videoStream?.width).toBe(640);
      expect(videoStream?.height).toBe(360);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
