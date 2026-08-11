#!/usr/bin/env node

import { createHash } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_SOURCE_URL,
  discoverRoutes,
  normalizeRoute,
} from "./routes.mjs";

const WEBFLOW_ASSET_HOSTS = new Set([
  "assets.website-files.com",
  "cdn.prod.website-files.com",
  "d3e54v103j8qbb.cloudfront.net",
  "global-uploads.webflow.com",
  "uploads-ssl.webflow.com",
]);

const CONTENT_TYPE_EXTENSIONS = new Map([
  ["text/css", ".css"],
  ["application/javascript", ".js"],
  ["text/javascript", ".js"],
  ["application/json", ".json"],
  ["image/avif", ".avif"],
  ["image/gif", ".gif"],
  ["image/jpeg", ".jpg"],
  ["image/png", ".png"],
  ["image/svg+xml", ".svg"],
  ["image/webp", ".webp"],
  ["image/x-icon", ".ico"],
  ["font/otf", ".otf"],
  ["font/ttf", ".ttf"],
  ["font/woff", ".woff"],
  ["font/woff2", ".woff2"],
  ["application/font-woff", ".woff"],
  ["application/pdf", ".pdf"],
  ["video/mp4", ".mp4"],
  ["video/webm", ".webm"],
]);

export async function acquireMirror({
  sourceUrl = DEFAULT_SOURCE_URL,
  routes,
  outputRoot = path.resolve("mirror"),
  fetchImpl = fetch,
  clean = true,
} = {}) {
  const source = new URL(sourceUrl);
  const siteRoot = path.join(outputRoot, "site");
  const assetsRoot = path.join(siteRoot, "assets");
  const failures = [];
  const assetFetches = new Map();
  const assetProcessing = new Map();

  if (clean) await rm(siteRoot, { recursive: true, force: true });
  await mkdir(assetsRoot, { recursive: true });

  const discovery = routes
    ? { routes: routes.map(normalizeRoute), diagnostics: [], sitemaps: [] }
    : await discoverRoutes({ sourceUrl: source.href, fetchImpl });
  const requestedRoutes = [...new Set(discovery.routes.map(normalizeRoute))];
  const routeEntries = [];

  function isFirstParty(url) {
    const hostname = url.hostname.toLowerCase();
    return (
      url.origin === source.origin ||
      WEBFLOW_ASSET_HOSTS.has(hostname) ||
      hostname.endsWith(".website-files.com")
    );
  }

  async function ensureFetched(url) {
    const fetchUrl = withoutHash(url).href;
    if (!assetFetches.has(fetchUrl)) {
      assetFetches.set(
        fetchUrl,
        (async () => {
          const response = await fetchImpl(fetchUrl, {
            headers: { "user-agent": "TreeOfLifeAuthorizedMirror/1.0" },
          });
          if (!response.ok) {
            throw new Error(`HTTP ${response.status} for ${fetchUrl}`);
          }

          const bytes = Buffer.from(await response.arrayBuffer());
          const contentType = response.headers.get("content-type") ?? "";
          const sha256 = createHash("sha256").update(bytes).digest("hex");
          const extension = extensionFor(url, contentType);
          return {
            url: fetchUrl,
            sourceSha256: sha256,
            contentType,
            bytes,
            extension,
            localPath: `assets/${sha256}${extension}`,
            dependencies: [],
          };
        })(),
      );
    }
    return assetFetches.get(fetchUrl);
  }

  async function localizeAsset(url, ancestry = new Set()) {
    const record = await ensureFetched(url);
    if (ancestry.has(record.url)) return record;

    if (!assetProcessing.has(record.url)) {
      const nextAncestry = new Set(ancestry).add(record.url);
      assetProcessing.set(
        record.url,
        (async () => {
          let output = record.bytes;
          if (isCss(record)) {
            const css = record.bytes.toString("utf8");
            const rewritten = await rewriteCss(css, new URL(record.url), {
              isFirstParty,
              localize: async (dependencyUrl) => {
                if (nextAncestry.has(withoutHash(dependencyUrl).href)) {
                  throw new Error(
                    `Circular CSS dependency from ${record.url} to ${withoutHash(dependencyUrl).href}`,
                  );
                }
                const dependency = await localizeAsset(
                  dependencyUrl,
                  nextAncestry,
                );
                if (!record.dependencies.includes(dependency.url)) {
                  record.dependencies.push(dependency.url);
                }
                return `./${path.posix.basename(dependency.localPath)}${dependencyUrl.hash}`;
              },
              reportFailure: (_type, dependencyUrl, error) => {
                failures.push({
                  type: "asset",
                  url: withoutHash(dependencyUrl).href,
                  parent: record.url,
                  message:
                    error instanceof Error ? error.message : String(error),
                });
              },
            });
            output = Buffer.from(rewritten);
          }

          record.sha256 = createHash("sha256").update(output).digest("hex");
          record.localPath = `assets/${record.sha256}${record.extension}`;
          await writeFile(path.join(siteRoot, record.localPath), output);
          record.bytesWritten = output.byteLength;
          return record;
        })(),
      );
    }

    if (!ancestry.has(record.url)) await assetProcessing.get(record.url);
    return record;
  }

  for (const route of requestedRoutes) {
    const routeUrl = new URL(route, source);
    let response;
    try {
      response = await fetchImpl(routeUrl, {
        headers: { "user-agent": "TreeOfLifeAuthorizedMirror/1.0" },
      });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status} for ${routeUrl.href}`);
      }
    } catch (error) {
      failures.push({
        type: "route",
        route,
        url: routeUrl.href,
        message: error instanceof Error ? error.message : String(error),
      });
      continue;
    }

    const externalDependencies = [];
    const directAssetUrls = [];
    const pageUrl = new URL(response.url || routeUrl.href);
    const htmlPath = htmlPathForRoute(route);
    const html = await response.text();
    const rewrittenHtml = await rewriteHtml(html, pageUrl, {
      isFirstParty,
      localize: async (assetUrl) => {
        const record = await localizeAsset(assetUrl);
        if (!directAssetUrls.includes(record.url))
          directAssetUrls.push(record.url);
        return relativeReference(htmlPath, record.localPath, assetUrl.hash);
      },
      reportExternal: (type, externalUrl) => {
        const dependency = { type, url: externalUrl.href };
        if (
          !externalDependencies.some(
            (item) =>
              item.type === dependency.type && item.url === dependency.url,
          )
        ) {
          externalDependencies.push(dependency);
        }
      },
      reportFailure: (type, assetUrl, error) => {
        failures.push({
          type: "asset",
          route,
          attribute: type,
          url: withoutHash(assetUrl).href,
          message: error instanceof Error ? error.message : String(error),
        });
      },
    });

    await mkdir(path.dirname(path.join(siteRoot, htmlPath)), {
      recursive: true,
    });
    await writeFile(path.join(siteRoot, htmlPath), rewrittenHtml);

    const routeAssetUrls = await expandAssetGraph(
      directAssetUrls,
      assetFetches,
    );
    const assets = [];
    for (const assetUrl of routeAssetUrls) {
      try {
        const record = await assetFetches.get(assetUrl);
        assets.push(publicAssetRecord(record));
      } catch {
        // The associated diagnostic already records failed first-party assets.
      }
    }
    routeEntries.push({
      route,
      html: htmlPath,
      assets,
      externalDependencies,
    });
  }

  await Promise.allSettled(assetProcessing.values());

  const manifest = {
    version: 1,
    source: source.href,
    complete:
      failures.length === 0 && routeEntries.length === requestedRoutes.length,
    routeDiscovery: {
      routes: requestedRoutes,
      sitemaps: discovery.sitemaps,
      diagnostics: discovery.diagnostics,
    },
    routes: routeEntries,
    failures,
  };
  await mkdir(outputRoot, { recursive: true });
  await writeFile(
    path.join(outputRoot, "manifest.json"),
    `${JSON.stringify(manifest, null, 2)}\n`,
  );

  return manifest;
}

async function rewriteHtml(html, pageUrl, handlers) {
  const chunks = [];
  let cursor = 0;
  const rawTextElements =
    /<(script|style|textarea|title)\b[^>]*>[\s\S]*?<\/\1\s*>/gi;
  for (const match of html.matchAll(rawTextElements)) {
    chunks.push(
      await rewriteMarkupTags(
        html.slice(cursor, match.index),
        pageUrl,
        handlers,
      ),
    );
    const openingTagEnd = match[0].indexOf(">");
    const openingTag = match[0].slice(0, openingTagEnd + 1);
    const bodyAndClosingTag = match[0].slice(openingTagEnd + 1);
    const rewrittenOpeningTag = await rewriteMarkupTags(
      openingTag,
      pageUrl,
      handlers,
    );
    if (match[1].toLowerCase() === "style") {
      const closingTagStart = bodyAndClosingTag
        .toLowerCase()
        .lastIndexOf("</style");
      const styleBody = bodyAndClosingTag.slice(0, closingTagStart);
      const closingTag = bodyAndClosingTag.slice(closingTagStart);
      chunks.push(
        rewrittenOpeningTag,
        await rewriteCss(styleBody, pageUrl, handlers),
        closingTag,
      );
    } else {
      chunks.push(rewrittenOpeningTag, bodyAndClosingTag);
    }
    cursor = match.index + match[0].length;
  }
  chunks.push(await rewriteMarkupTags(html.slice(cursor), pageUrl, handlers));
  return chunks.join("");
}

async function rewriteMarkupTags(html, pageUrl, handlers) {
  return replaceAsync(
    html,
    /<(?:link|script|img|source|video|audio|iframe)\b[^>]*>/gi,
    async (tag) => {
      const tagName = tag.match(/^<\s*([\w-]+)/)?.[1]?.toLowerCase() ?? "asset";
      if (tagName === "link" && !isResourceLink(tag)) return tag;

      return replaceAsync(
        tag,
        /(\s)(href|src|srcset|poster)\s*=\s*(["'])([\s\S]*?)\3/gi,
        async (attribute, whitespace, name, quote, value) => {
          const lowerName = name.toLowerCase();
          if (!isAttributeForTag(tagName, lowerName)) return attribute;

          const rewritten =
            lowerName === "srcset"
              ? await rewriteSrcset(
                  value,
                  pageUrl,
                  `${tagName}:${lowerName}`,
                  handlers,
                )
              : await rewriteReference(
                  value,
                  pageUrl,
                  `${tagName}:${lowerName}`,
                  handlers,
                );
          return `${whitespace}${name}=${quote}${rewritten}${quote}`;
        },
      );
    },
  );
}

async function rewriteCss(css, stylesheetUrl, handlers) {
  const rewrittenUrls = await replaceAsync(
    css,
    /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*?))\s*\)/gi,
    async (reference, doubleQuoted, singleQuoted, unquoted) => {
      const quote =
        doubleQuoted !== undefined
          ? '"'
          : singleQuoted !== undefined
            ? "'"
            : "";
      const value = doubleQuoted ?? singleQuoted ?? unquoted;
      const rewritten = await rewriteReference(
        value.trim(),
        stylesheetUrl,
        "css:url",
        handlers,
      );
      return `url(${quote}${rewritten}${quote})`;
    },
  );
  return replaceAsync(
    rewrittenUrls,
    /(@import\s+)(["'])([^"']+)\2/gi,
    async (reference, prefix, quote, value) => {
      const rewritten = await rewriteReference(
        value.trim(),
        stylesheetUrl,
        "css:import",
        handlers,
      );
      return `${prefix}${quote}${rewritten}${quote}`;
    },
  );
}

async function rewriteSrcset(value, contextUrl, type, handlers) {
  const candidates = value.split(",");
  const rewritten = [];
  for (const candidate of candidates) {
    const match = candidate.trim().match(/^(\S+)([\s\S]*)$/);
    if (!match) {
      rewritten.push(candidate);
      continue;
    }
    rewritten.push(
      `${await rewriteReference(match[1], contextUrl, type, handlers)}${match[2]}`,
    );
  }
  return rewritten.join(", ");
}

async function rewriteReference(value, contextUrl, type, handlers) {
  if (isInlineReference(value)) return value;

  let resolved;
  try {
    resolved = new URL(value, contextUrl);
  } catch {
    return value;
  }
  if (!/^https?:$/.test(resolved.protocol)) return value;
  if (!handlers.isFirstParty(resolved)) {
    handlers.reportExternal?.(
      type.startsWith("iframe:") ? "iframe" : type,
      resolved,
    );
    return value;
  }

  try {
    return await handlers.localize(resolved);
  } catch (error) {
    handlers.reportFailure?.(type, resolved, error);
    return value;
  }
}

async function replaceAsync(input, expression, replacer) {
  const chunks = [];
  let cursor = 0;
  for (const match of input.matchAll(expression)) {
    chunks.push(input.slice(cursor, match.index));
    chunks.push(await replacer(...match));
    cursor = match.index + match[0].length;
  }
  chunks.push(input.slice(cursor));
  return chunks.join("");
}

function isResourceLink(tag) {
  const rel = tag.match(/\srel\s*=\s*["']([^"']+)["']/i)?.[1] ?? "";
  return /(?:^|\s)(?:stylesheet|icon|preload|modulepreload|prefetch|manifest|apple-touch-icon)(?:\s|$)/i.test(
    rel,
  );
}

function isAttributeForTag(tagName, attribute) {
  const attributes = {
    link: ["href"],
    script: ["src"],
    img: ["src", "srcset"],
    source: ["src", "srcset"],
    video: ["src", "poster"],
    audio: ["src"],
    iframe: ["src"],
  };
  return attributes[tagName]?.includes(attribute) ?? false;
}

function isInlineReference(value) {
  return /^(?:\s*$|#|data:|blob:|javascript:|mailto:|tel:)/i.test(value);
}

function isCss(record) {
  return (
    record.contentType.toLowerCase().startsWith("text/css") ||
    record.localPath.endsWith(".css")
  );
}

function extensionFor(url, contentType) {
  const mime = contentType.split(";", 1)[0].trim().toLowerCase();
  if (CONTENT_TYPE_EXTENSIONS.has(mime))
    return CONTENT_TYPE_EXTENSIONS.get(mime);
  const extension = path.posix.extname(url.pathname).toLowerCase();
  return /^\.[a-z0-9]{1,8}$/.test(extension) ? extension : ".bin";
}

function withoutHash(url) {
  const copy = new URL(url);
  copy.hash = "";
  return copy;
}

function htmlPathForRoute(route) {
  const normalized = normalizeRoute(route);
  if (normalized === "/") return "index.html";
  return `${normalized.slice(1)}/index.html`;
}

function relativeReference(htmlPath, localPath, hash = "") {
  const relative = path.posix.relative(path.posix.dirname(htmlPath), localPath);
  return `${relative || path.posix.basename(localPath)}${hash}`;
}

async function expandAssetGraph(initialUrls, assetFetches) {
  const expanded = [];
  const pending = [...initialUrls];
  const seen = new Set();
  while (pending.length > 0) {
    const assetUrl = pending.shift();
    if (seen.has(assetUrl)) continue;
    seen.add(assetUrl);
    expanded.push(assetUrl);
    try {
      const record = await assetFetches.get(assetUrl);
      pending.push(...record.dependencies);
    } catch {
      // The caller reports the failed download and leaves its URL unchanged.
    }
  }
  return expanded;
}

function publicAssetRecord(record) {
  return {
    url: record.url,
    localPath: record.localPath,
    contentType: record.contentType,
    sourceSha256: record.sourceSha256,
    sha256: record.sha256,
    bytes: record.bytesWritten ?? record.bytes.byteLength,
  };
}

function parseArguments(argv) {
  const options = { routes: [] };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--source") options.sourceUrl = argv[++index];
    else if (argument === "--output")
      options.outputRoot = path.resolve(argv[++index]);
    else if (argument === "--route") options.routes.push(argv[++index]);
    else if (argument === "--dry-run") options.dryRun = true;
    else if (argument === "--help") options.help = true;
    else throw new Error(`Unknown argument: ${argument}`);
  }
  if (options.routes.length === 0) delete options.routes;
  return options;
}

async function runCli() {
  const options = parseArguments(process.argv.slice(2));
  if (options.help) {
    console.log(`Usage: npm run mirror:acquire -- [options]

Options:
  --source <url>   Authorized source origin (default: ${DEFAULT_SOURCE_URL})
  --output <path>  Mirror output root (default: mirror)
  --route <path>   Capture only this route; may be repeated
  --dry-run        Discover and print routes without downloading the mirror`);
    return;
  }

  if (options.dryRun) {
    const discovery = await discoverRoutes({ sourceUrl: options.sourceUrl });
    console.log(JSON.stringify(discovery, null, 2));
    if (discovery.diagnostics.some((item) => item.severity === "error")) {
      process.exitCode = 1;
    }
    return;
  }

  const manifest = await acquireMirror(options);
  console.log(
    `Captured ${manifest.routes.length}/${manifest.routeDiscovery.routes.length} routes with ${manifest.failures.length} first-party failure(s).`,
  );
  if (!manifest.complete) {
    for (const failure of manifest.failures) {
      console.error(`${failure.type}: ${failure.url}: ${failure.message}`);
    }
    process.exitCode = 1;
  }
}

const isMain =
  process.argv[1] &&
  fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (isMain) {
  runCli().catch((error) => {
    console.error(error instanceof Error ? error.stack : String(error));
    process.exitCode = 1;
  });
}
