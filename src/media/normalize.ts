import { execFile } from "node:child_process";
import { stat } from "node:fs/promises";
import { promisify } from "node:util";
import { sha256File } from "../provenance/canonical-json.js";
import { probeMediaFile, type MediaProbeResult } from "./probe.js";

const execFileAsync = promisify(execFile);

export const TIMEBASE_POLICY = "linear-1x-v1" as const;

export interface NormalizeMediaOptions {
  readonly inputPath: string;
  readonly outputPath: string;
  readonly hasVideo: boolean;
  readonly hasAudio: boolean;
  readonly ffmpegBin?: string;
  readonly ffprobeBin?: string;
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
}

export interface NormalizedMediaResult {
  readonly outputPath: string;
  readonly mimeType: "video/mp4" | "audio/mp4";
  readonly timebasePolicy: typeof TIMEBASE_POLICY;
  readonly sha256Hex: string;
  readonly sizeBytes: number;
  readonly probe: MediaProbeResult;
}

/**
 * Deterministic linear-1x-v1 normalization:
 * - Video+audio -> CFR H.264 MP4 + 48kHz AAC with faststart
 * - Audio-only  -> 48kHz AAC MP4 container with monotonic PTS
 * Ensures global millisecond timestamps align deterministically across providers & playback.
 */
export async function normalizeMediaLinear1x(
  opts: NormalizeMediaOptions,
): Promise<NormalizedMediaResult> {
  const ffmpeg = opts.ffmpegBin ?? process.env.RECEIPTS_FFMPEG_BIN ?? "ffmpeg";
  const args: string[] = [
    "-y",
    "-hide_banner",
    "-loglevel",
    "error",
    "-i",
    opts.inputPath,
    "-map_metadata",
    "-1",
  ];

  if (opts.hasVideo) {
    args.push(
      "-map",
      "0:v:0",
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-crf",
      "23",
      "-vf",
      "scale=if(lt(min(iw\\,ih)\\,360)\\,ceil(iw*360/min(iw\\,ih)/2)*2\\,trunc(iw/2)*2):if(lt(min(iw\\,ih)\\,360)\\,ceil(ih*360/min(iw\\,ih)/2)*2\\,trunc(ih/2)*2)",
      "-pix_fmt",
      "yuv420p",
      "-fps_mode",
      "cfr",
      "-r",
      "30",
    );
  } else {
    args.push("-vn");
  }

  if (opts.hasAudio) {
    args.push(
      "-map",
      "0:a:0",
      "-c:a",
      "aac",
      "-b:a",
      "128k",
      "-ar",
      "48000",
      "-ac",
      "2",
      "-af",
      "aresample=async=1:first_pts=0",
    );
  } else {
    args.push("-an");
  }

  args.push("-movflags", "+faststart", "-f", "mp4", opts.outputPath);

  await execFileAsync(ffmpeg, args, {
    timeout: opts.timeoutMs ?? 600_000,
    maxBuffer: 4 * 1024 * 1024,
    signal: opts.signal,
  });

  const [{ sha256Hex, sizeBytes }, probe] = await Promise.all([
    sha256File(opts.outputPath),
    probeMediaFile(opts.outputPath, { ffprobeBin: opts.ffprobeBin, signal: opts.signal }),
  ]);

  return {
    outputPath: opts.outputPath,
    mimeType: opts.hasVideo ? "video/mp4" : "audio/mp4",
    timebasePolicy: TIMEBASE_POLICY,
    sha256Hex,
    sizeBytes,
    probe,
  };
}

export interface ExtractAudioWindowOptions {
  readonly inputPath: string;
  readonly outputPath: string;
  readonly startMs: number;
  readonly endMs: number;
  readonly ffmpegBin?: string;
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
}

export async function extractAudioWindowForStt(
  opts: ExtractAudioWindowOptions,
): Promise<{ readonly outputPath: string; readonly mimeType: "audio/mp4"; readonly sizeBytes: number }> {
  if (!Number.isFinite(opts.startMs) || opts.startMs < 0 ||
      !Number.isFinite(opts.endMs) || opts.endMs <= opts.startMs) {
    throw new RangeError("Audio window must have finite startMs >= 0 and endMs > startMs.");
  }
  const ffmpeg = opts.ffmpegBin ?? process.env.RECEIPTS_FFMPEG_BIN ?? "ffmpeg";
  await execFileAsync(ffmpeg, [
    "-y", "-hide_banner", "-loglevel", "error",
    "-ss", String(opts.startMs / 1000),
    "-t", String((opts.endMs - opts.startMs) / 1000),
    "-i", opts.inputPath,
    "-map_metadata", "-1", "-vn", "-map", "0:a:0",
    "-c:a", "aac", "-b:a", "32k", "-ar", "16000", "-ac", "1",
    "-movflags", "+faststart", "-f", "mp4", opts.outputPath,
  ], {
    timeout: opts.timeoutMs ?? 600_000,
    maxBuffer: 4 * 1024 * 1024,
    signal: opts.signal,
  });
  const st = await stat(opts.outputPath);
  return { outputPath: opts.outputPath, mimeType: "audio/mp4", sizeBytes: st.size };
}
