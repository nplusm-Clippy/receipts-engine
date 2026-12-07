import { lookup } from "node:dns/promises";
import { request as httpRequest, type IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
import ipaddr from "ipaddr.js";
import type { ArchivedWebSnapshot, WebDiscoveryAndCrawlPort } from "../ports/web-crawl.js";
import { sha256Hex } from "../provenance/canonical-json.js";

const BLOCKED_RANGES = new Set([
  "unspecified",
  "broadcast",
  "multicast",
  "linkLocal",
  "loopback",
  "carrierGradeNat",
  "private",
  "reserved",
  "uniqueLocal",
  "ipv4Mapped",
  "rfc6145",
  "rfc6052",
  "6to4",
  "teredo",
  "benchmarking",
  "amt",
  "as112",
  "as112v6",
]);

export function isPublicIpAddress(rawIp: string): boolean {
  if (!ipaddr.isValid(rawIp)) return false;
  let addr = ipaddr.parse(rawIp);
  if (addr.kind() === "ipv6" && (addr as ipaddr.IPv6).isIPv4MappedAddress()) {
    addr = (addr as ipaddr.IPv6).toIPv4Address();
  }
  return !BLOCKED_RANGES.has(addr.range());
}

async function resolveSafePublicUrl(rawUrl: string, signal?: AbortSignal): Promise<{ url: URL; address: string; family: number }> {
  const url = new URL(rawUrl);
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new Error(`Unsupported protocol: ${url.protocol}`);
  }
  if (url.username || url.password) {
    throw new Error("Embedded URL credentials are not permitted.");
  }
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (host === "localhost" || host.endsWith(".local") || host.endsWith(".internal")) {
    throw new Error(`Blocked local hostname: ${host}`);
  }
  if (ipaddr.isValid(host)) {
    if (!isPublicIpAddress(host)) throw new Error(`Blocked non-public IP: ${host}`);
    return { url, address: host, family: ipaddr.parse(host).kind() === "ipv6" ? 6 : 4 };
  }
  const resolution = lookup(host, { all: true, verbatim: true });
  const resolved = signal ? await new Promise<Awaited<typeof resolution>>((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
    if (signal.aborted) onAbort();
    resolution.then(resolve, reject).finally(() => signal.removeEventListener("abort", onAbort));
  }) : await resolution;
  if (resolved.length === 0) {
    throw new Error(`DNS resolution returned no records for ${host}`);
  }
  for (const record of resolved) {
    if (!isPublicIpAddress(record.address)) {
      throw new Error(`Hostname ${host} resolved to non-public IP ${record.address}`);
    }
  }
  return { url, address: resolved[0]!.address, family: resolved[0]!.family };
}

export async function assertSafePublicUrl(rawUrl: string): Promise<URL> {
  return (await resolveSafePublicUrl(rawUrl)).url;
}

/**
 * SSRF-safe native HTTP web snapshot archiver implementing WebDiscoveryAndCrawlPort.
 * Follows redirects safely (re-validating every hop), enforces byte limits, and records
 * raw SHA-256 provenance.
 */
export class DirectSsrfSafeHttpAdapter implements WebDiscoveryAndCrawlPort {
  readonly provider = "native-http";
  readonly #userAgent: string;
  readonly #maxRedirects: number;

  constructor(opts?: { readonly userAgent?: string; readonly maxRedirects?: number }) {
    this.#userAgent = opts?.userAgent ?? "ReceiptsEngine/0.1 (+https://receipts.org)";
    this.#maxRedirects = opts?.maxRedirects ?? 5;
  }

  async fetchSnapshot(
    requestedUrl: string,
    opts: { readonly maxBytes: number; readonly signal?: AbortSignal },
  ): Promise<ArchivedWebSnapshot> {
    const timeout = AbortSignal.timeout(15_000);
    const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout;
    let currentUrl = requestedUrl;
    let response: IncomingMessage | undefined;
    for (let hop = 0; hop <= this.#maxRedirects; hop++) {
      // Resolve once, validate every returned address, then connect only to that validated IP.
      const { url, address: pinnedIp, family } = await resolveSafePublicUrl(currentUrl, signal);
      signal.throwIfAborted();
      currentUrl = url.toString();
      response = await new Promise<IncomingMessage>((resolve, reject) => {
        const request = (url.protocol === "https:" ? httpsRequest : httpRequest)(url, {
          method: "GET",
          headers: { "user-agent": this.#userAgent },
          signal,
          // Keep the URL hostname for Host, TLS SNI, and certificate verification.
          lookup: (_hostname, options, callback) => {
            if (options && typeof options === "object" && "all" in options && options.all) {
              (callback as unknown as (err: null, addresses: Array<{ address: string; family: number }>) => void)(
                null,
                [{ address: pinnedIp, family }],
              );
              return;
            }
            callback(null, pinnedIp, family);
          },
        }, resolve);
        request.on("error", reject);
        request.end();
      });
      const status = response.statusCode ?? 0;
      if (status >= 300 && status < 400) {
        const location = response.headers.location;
        response.destroy();
        if (!location) throw new Error("Redirect response has no Location header.");
        if (hop >= this.#maxRedirects) throw new Error("HTTP redirect limit exceeded.");
        currentUrl = new URL(location, currentUrl).toString();
        continue;
      }
      if (status >= 400) {
        response.destroy();
        throw new Error(`HTTP request failed (${status}).`);
      }
      break;
    }
    if (!response) throw new Error("No HTTP response received.");
    const chunks: Uint8Array[] = [];
    let total = 0;
    for await (const chunk of response) {
      const bytes = chunk as Uint8Array;
      total += bytes.byteLength;
      if (total > opts.maxBytes) {
        response.destroy();
        throw new Error(`Response exceeded maxBytes (${opts.maxBytes}).`);
      }
      chunks.push(bytes);
    }

    const rawBytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      rawBytes.set(chunk, offset);
      offset += chunk.byteLength;
    }

    const responseHeaders: Record<string, string> = {};
    for (const [key, value] of Object.entries(response.headers)) {
      if (value !== undefined) responseHeaders[key.toLowerCase()] = Array.isArray(value) ? value.join(", ") : value;
    }

    return {
      requestedUrl,
      finalUrl: currentUrl,
      fetchedAt: new Date(),
      statusCode: response.statusCode ?? 0,
      contentType: response.headers["content-type"] ?? "application/octet-stream",
      rawBytesSha256Hex: sha256Hex(rawBytes),
      rawBytes,
      responseHeaders,
    };
  }
}
