import { lookup } from "node:dns/promises";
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

export async function assertSafePublicUrl(rawUrl: string): Promise<URL> {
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
    return url;
  }
  const resolved = await lookup(host, { all: true, verbatim: true });
  if (resolved.length === 0) {
    throw new Error(`DNS resolution returned no records for ${host}`);
  }
  for (const record of resolved) {
    if (!isPublicIpAddress(record.address)) {
      throw new Error(`Hostname ${host} resolved to non-public IP ${record.address}`);
    }
  }
  return url;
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
    let currentUrl = (await assertSafePublicUrl(requestedUrl)).toString();
    let response: Response | null = null;

    for (let hop = 0; hop <= this.#maxRedirects; hop++) {
      response = await fetch(currentUrl, {
        method: "GET",
        redirect: "manual",
        headers: { "user-agent": this.#userAgent },
        signal: opts.signal,
      });
      if (response.status >= 300 && response.status < 400) {
        const loc = response.headers.get("location");
        if (!loc) break;
        const nextUrl = new URL(loc, currentUrl).toString();
        currentUrl = (await assertSafePublicUrl(nextUrl)).toString();
        continue;
      }
      break;
    }

    if (!response) throw new Error("No HTTP response received.");

    const chunks: Uint8Array[] = [];
    let total = 0;
    if (response.body) {
      const reader = response.body.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        total += value.byteLength;
        if (total > opts.maxBytes) {
          await reader.cancel();
          throw new Error(`Response exceeded maxBytes (${opts.maxBytes}).`);
        }
        chunks.push(value);
      }
    }

    const rawBytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      rawBytes.set(chunk, offset);
      offset += chunk.byteLength;
    }

    const responseHeaders: Record<string, string> = {};
    response.headers.forEach((v, k) => {
      responseHeaders[k.toLowerCase()] = v;
    });

    return {
      requestedUrl,
      finalUrl: currentUrl,
      fetchedAt: new Date(),
      statusCode: response.status,
      contentType: response.headers.get("content-type") ?? "application/octet-stream",
      rawBytesSha256Hex: sha256Hex(rawBytes),
      rawBytes,
      responseHeaders,
    };
  }
}
