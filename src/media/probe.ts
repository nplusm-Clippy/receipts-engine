import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { canonicalSha256Hex } from "../provenance/canonical-json.js";

const execFileAsync = promisify(execFile);

export interface MediaStreamSummary {
  readonly index: number;
  readonly codecType: "video" | "audio" | "subtitle" | "other";
  readonly codecName: string;
  readonly durationMs: number | null;
  readonly bitRate: number | null;
  readonly width?: number;
  readonly height?: number;
  readonly sampleRate?: number;
  readonly channels?: number;
  readonly avgFrameRate?: string;
}

export interface MediaProbeResult {
  readonly formatName: string;
  readonly durationMs: number;
  readonly sizeBytes: number;
  readonly bitRate: number | null;
  readonly hasAudio: boolean;
  readonly hasVideo: boolean;
  readonly streams: readonly MediaStreamSummary[];
  readonly probeSha256Hex: string;
}

interface RawFfprobeStream {
  index?: number;
  codec_type?: string;
  codec_name?: string;
  duration?: string;
  bit_rate?: string;
  width?: number;
  height?: number;
  sample_rate?: string;
  channels?: number;
  avg_frame_rate?: string;
}

interface RawFfprobeOutput {
  format?: {
    format_name?: string;
    duration?: string;
    size?: string;
    bit_rate?: string;
  };
  streams?: RawFfprobeStream[];
}

function parseSecondsToMs(raw: string | undefined): number | null {
  if (!raw) return null;
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.round(num * 1000);
}

function parseOptionalInt(raw: string | undefined): number | null {
  if (!raw) return null;
  const num = Number(raw);
  return Number.isFinite(num) && num >= 0 ? Math.round(num) : null;
}

export async function probeMediaFile(
  filePath: string,
  opts?: { readonly ffprobeBin?: string; readonly timeoutMs?: number; readonly signal?: AbortSignal },
): Promise<MediaProbeResult> {
  const bin = opts?.ffprobeBin ?? process.env.RECEIPTS_FFPROBE_BIN ?? "ffprobe";
  const { stdout } = await execFileAsync(
    bin,
    [
      "-v",
      "error",
      "-print_format",
      "json",
      "-show_format",
      "-show_streams",
      "--",
      filePath,
    ],
    {
      timeout: opts?.timeoutMs ?? 30_000,
      maxBuffer: 4 * 1024 * 1024,
      signal: opts?.signal,
    },
  );

  const parsed = JSON.parse(stdout) as RawFfprobeOutput;
  const streams: MediaStreamSummary[] = (parsed.streams ?? []).map((s, idx) => {
    const rawType = s.codec_type;
    const codecType: MediaStreamSummary["codecType"] =
      rawType === "video" || rawType === "audio" || rawType === "subtitle" ? rawType : "other";
    return {
      index: typeof s.index === "number" ? s.index : idx,
      codecType,
      codecName: s.codec_name ?? "unknown",
      durationMs: parseSecondsToMs(s.duration),
      bitRate: parseOptionalInt(s.bit_rate),
      ...(typeof s.width === "number" ? { width: s.width } : {}),
      ...(typeof s.height === "number" ? { height: s.height } : {}),
      ...(s.sample_rate ? { sampleRate: parseOptionalInt(s.sample_rate) ?? undefined } : {}),
      ...(typeof s.channels === "number" ? { channels: s.channels } : {}),
      ...(s.avg_frame_rate ? { avgFrameRate: s.avg_frame_rate } : {}),
    };
  });

  const formatDurationMs = parseSecondsToMs(parsed.format?.duration);
  const maxStreamDurationMs = streams.reduce(
    (max, s) => (s.durationMs !== null && s.durationMs > max ? s.durationMs : max),
    0,
  );
  const durationMs = formatDurationMs ?? maxStreamDurationMs;
  const sizeBytes = parseOptionalInt(parsed.format?.size) ?? 0;
  const bitRate = parseOptionalInt(parsed.format?.bit_rate);
  const hasAudio = streams.some((s) => s.codecType === "audio");
  const hasVideo = streams.some((s) => s.codecType === "video");

  const core = {
    formatName: parsed.format?.format_name ?? "unknown",
    durationMs,
    sizeBytes,
    bitRate,
    hasAudio,
    hasVideo,
    streams,
  };

  return {
    ...core,
    probeSha256Hex: canonicalSha256Hex(core),
  };
}
