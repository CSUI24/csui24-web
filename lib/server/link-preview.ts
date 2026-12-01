import { lookup as dnsLookup, type LookupAddress, type LookupOptions } from "node:dns";
import http from "node:http";
import https from "node:https";
import { BlockList, isIP } from "node:net";
import type { Readable } from "node:stream";
import { createBrotliDecompress, createUnzip } from "node:zlib";
import { LRUCache } from "lru-cache";
import type { LinkPreview } from "@/lib/link-preview";

const FETCH_TIMEOUT_MS = 4_000;
// YouTube puts its og: tags ~850 KB into the page. Reading stops at </head>,
// so most sites end far earlier than this cap.
const MAX_HTML_BYTES = 2 * 1024 * 1024;
const MAX_REDIRECTS = 3;
const MAX_URL_LENGTH = 2_048;
const USER_AGENT =
  "Mozilla/5.0 (compatible; CosmicLinkPreview/1.0; +https://cosmic.csui.dev)";

// Addresses a server-side fetch must never reach: loopback, private ranges,
// link-local (cloud metadata), carrier-grade NAT, multicast and reserved space.
const blockedAddresses = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const) {
  blockedAddresses.addSubnet(network, prefix, "ipv4");
}
for (const [network, prefix] of [
  ["::", 128],
  ["::1", 128],
  // No ::ffff:0:0/96 rule: BlockList already checks IPv4-mapped addresses
  // against the IPv4 rules above, and that rule would match every IPv4 address.
  ["64:ff9b::", 96],
  ["64:ff9b:1::", 48],
  ["100::", 64],
  ["2001::", 23],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["fc00::", 7],
  ["fe80::", 10],
  ["fec0::", 10],
  ["ff00::", 8],
] as const) {
  blockedAddresses.addSubnet(network, prefix, "ipv6");
}

export function isPublicAddress(address: string) {
  const family = isIP(address);
  if (family === 0) return false;
  return !blockedAddresses.check(address, family === 4 ? "ipv4" : "ipv6");
}

// Resolves the hostname and refuses to connect if any address is not public.
// Used as the socket's lookup, so the checked address is the one connected to.
function safeLookup(
  hostname: string,
  options: LookupOptions,
  callback: (
    error: NodeJS.ErrnoException | null,
    address: string | LookupAddress[],
    family?: number,
  ) => void,
) {
  dnsLookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (error) {
      callback(error, "");
      return;
    }

    if (
      addresses.length === 0 ||
      addresses.some(({ address }) => !isPublicAddress(address))
    ) {
      callback(
        Object.assign(new Error(`Blocked non-public address for ${hostname}`), {
          code: "EBLOCKED",
        }),
        "",
      );
      return;
    }

    if (options.all) {
      callback(null, addresses);
    } else {
      callback(null, addresses[0].address, addresses[0].family);
    }
  });
}

function isFetchableUrl(url: URL) {
  if (url.protocol !== "http:" && url.protocol !== "https:") return false;
  if (url.username || url.password) return false;
  if (url.port && url.port !== "80" && url.port !== "443") return false;
  if (url.href.length > MAX_URL_LENGTH) return false;

  const hostname = url.hostname.replace(/^\[|\]$/g, "");
  if (isIP(hostname)) return isPublicAddress(hostname);
  return hostname.includes(".") && !hostname.endsWith(".");
}

export function normalizePreviewUrl(value: string) {
  const trimmed = value.trim();
  const withScheme = /^https?:\/\//i.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;

  try {
    const url = new URL(withScheme);
    url.hash = "";
    return isFetchableUrl(url) ? url : null;
  } catch {
    return null;
  }
}

type FetchResult =
  | { kind: "redirect"; location: string }
  | { kind: "html"; html: string }
  | null;

function getCharset(contentType: string) {
  const charset = /charset\s*=\s*"?([\w-]+)"?/i.exec(contentType)?.[1];
  if (!charset) return "utf-8";

  try {
    new TextDecoder(charset);
    return charset;
  } catch {
    return "utf-8";
  }
}

function requestOnce(url: URL, signal: AbortSignal): Promise<FetchResult> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const settle = (result: FetchResult | Error) => {
      if (settled) return;
      settled = true;
      if (result instanceof Error) reject(result);
      else resolve(result);
    };

    const client = url.protocol === "https:" ? https : http;
    const request = client.request(
      url,
      {
        method: "GET",
        lookup: safeLookup,
        signal,
        headers: {
          "User-Agent": USER_AGENT,
          Accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1",
          "Accept-Encoding": "gzip, deflate, br",
          "Accept-Language": "id,en;q=0.8",
        },
      },
      (response) => {
        const status = response.statusCode ?? 0;
        const location = response.headers.location;

        if (status >= 300 && status < 400 && location) {
          response.resume();
          settle({ kind: "redirect", location });
          return;
        }

        const contentType = String(response.headers["content-type"] ?? "");
        if (
          status < 200 ||
          status >= 300 ||
          !/^\s*(text\/html|application\/xhtml\+xml)/i.test(contentType)
        ) {
          response.destroy();
          settle(null);
          return;
        }

        const encoding = String(response.headers["content-encoding"] ?? "")
          .trim()
          .toLowerCase();
        let body: Readable = response;
        if (encoding === "gzip" || encoding === "deflate") {
          body = response.pipe(createUnzip());
        } else if (encoding === "br") {
          body = response.pipe(createBrotliDecompress());
        } else if (encoding && encoding !== "identity") {
          response.destroy();
          settle(null);
          return;
        }

        const chunks: Buffer[] = [];
        let size = 0;
        const finish = () => {
          const html = new TextDecoder(getCharset(contentType)).decode(
            Buffer.concat(chunks).subarray(0, MAX_HTML_BYTES),
          );
          settle({ kind: "html", html });
          response.destroy();
        };

        body.on("data", (chunk: Buffer) => {
          chunks.push(chunk);
          size += chunk.length;
          // Metadata lives in <head>, so stop once it has closed or the cap is hit.
          if (
            size >= MAX_HTML_BYTES ||
            /<\/head\s*>/i.test(chunk.toString("latin1"))
          ) {
            finish();
          }
        });
        body.on("end", finish);
        body.on("error", (error) => settle(error));
        response.on("error", (error) => settle(error));
      },
    );

    request.on("error", (error) => settle(error));
    request.end();
  });
}

async function fetchHtml(startUrl: URL) {
  const signal = AbortSignal.timeout(FETCH_TIMEOUT_MS);
  let url = startUrl;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const result = await requestOnce(url, signal);
    if (!result) return null;
    if (result.kind === "html") return { html: result.html, finalUrl: url };

    let next: URL;
    try {
      next = new URL(result.location, url);
    } catch {
      return null;
    }
    if (!isFetchableUrl(next)) return null;
    url = next;
  }

  return null;
}

const namedEntities: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

function decodeEntities(value: string) {
  return value.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (match, entity: string) => {
    if (entity[0] === "#") {
      const codePoint =
        entity[1].toLowerCase() === "x"
          ? Number.parseInt(entity.slice(2), 16)
          : Number.parseInt(entity.slice(1), 10);
      return Number.isInteger(codePoint) &&
        codePoint > 0 &&
        codePoint <= 0x10ffff
        ? String.fromCodePoint(codePoint)
        : match;
    }
    return namedEntities[entity.toLowerCase()] ?? match;
  });
}

function cleanText(value: string | undefined, maxLength: number) {
  if (!value) return null;
  const text = decodeEntities(value).replace(/\s+/g, " ").trim();
  if (!text) return null;
  return text.length > maxLength ? `${text.slice(0, maxLength - 1)}…` : text;
}

function parseMetadata(html: string) {
  const headEnd = html.search(/<\/head\s*>/i);
  const head = headEnd >= 0 ? html.slice(0, headEnd) : html;
  const meta = new Map<string, string>();

  for (const [tag] of head.matchAll(/<meta\b[^>]*>/gi)) {
    const attributes = new Map<string, string>();
    for (const match of tag.matchAll(
      /([a-z_:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi,
    )) {
      attributes.set(match[1].toLowerCase(), match[2] ?? match[3] ?? match[4]);
    }

    const key = (
      attributes.get("property") ??
      attributes.get("name") ??
      attributes.get("itemprop")
    )?.toLowerCase();
    const content = attributes.get("content");
    if (key && content && !meta.has(key)) meta.set(key, content);
  }

  const title = /<title\b[^>]*>([\s\S]*?)<\/title\s*>/i.exec(head)?.[1];
  return { meta, title };
}

function resolveImageUrl(value: string | undefined, baseUrl: URL) {
  if (!value) return null;
  try {
    const image = new URL(decodeEntities(value).trim(), baseUrl);
    // Only HTTPS images, so the preview never triggers mixed-content warnings.
    return image.protocol === "https:" && image.href.length <= MAX_URL_LENGTH
      ? image.href
      : null;
  } catch {
    return null;
  }
}

const cache = new LRUCache<string, { preview: LinkPreview | null }>({
  max: 500,
  ttl: 60 * 60 * 1000,
});

export async function getLinkPreview(url: URL): Promise<LinkPreview | null> {
  const cacheKey = url.href;
  const cached = cache.get(cacheKey);
  if (cached) return cached.preview;

  let preview: LinkPreview | null = null;
  try {
    const page = await fetchHtml(url);
    if (page) {
      const { meta, title } = parseMetadata(page.html);
      const previewTitle = cleanText(
        meta.get("og:title") ?? meta.get("twitter:title") ?? title,
        200,
      );
      const description = cleanText(
        meta.get("og:description") ??
          meta.get("twitter:description") ??
          meta.get("description"),
        300,
      );

      if (previewTitle || description) {
        preview = {
          url: url.href,
          title: previewTitle,
          description,
          image: resolveImageUrl(
            meta.get("og:image:secure_url") ??
              meta.get("og:image") ??
              meta.get("twitter:image") ??
              meta.get("twitter:image:src"),
            page.finalUrl,
          ),
          siteName:
            cleanText(meta.get("og:site_name"), 80) ??
            page.finalUrl.hostname.replace(/^www\./, ""),
        };
      }
    }
  } catch {
    preview = null;
  }

  cache.set(cacheKey, { preview });
  return preview;
}
