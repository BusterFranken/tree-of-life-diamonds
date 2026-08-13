#!/usr/bin/env node

import { createHash } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import {
  DEFAULT_SOURCE_URL,
  discoverRoutes,
  normalizeRoute,
} from "./routes.mjs";
import { buildLocalCommerceCatalog } from "./local-commerce-catalog.mjs";
import { installLocalCommerce } from "./install-local-commerce.mjs";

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
  const localCommerceCatalogPath = resolveSitePath(
    siteRoot,
    "local-commerce/catalog.json",
  );
  const manifestPath = path.join(outputRoot, "manifest.json");
  const failures = [];
  const assetFetches = new Map();
  const assetProcessing = new Map();

  const discovery = routes
    ? { routes: routes.map(normalizeRoute), diagnostics: [], sitemaps: [] }
    : await discoverRoutes({ sourceUrl: source.href, fetchImpl });
  const requestedRoutes = [...new Set(discovery.routes.map(normalizeRoute))];
  const routeEntries = [];

  if (clean) {
    await Promise.all([
      rm(siteRoot, { recursive: true, force: true }),
      rm(manifestPath, { force: true }),
    ]);
  }
  await rm(localCommerceCatalogPath, { force: true });
  await mkdir(assetsRoot, { recursive: true });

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

          const finalUrl = new URL(response.url || fetchUrl);
          if (!isFirstParty(finalUrl)) {
            throw new Error(
              `External redirect blocked for first-party asset ${fetchUrl}: ${finalUrl.href}`,
            );
          }

          const bytes = Buffer.from(await response.arrayBuffer());
          const contentType = response.headers.get("content-type") ?? "";
          const sha256 = createHash("sha256").update(bytes).digest("hex");
          const extension = extensionFor(finalUrl, contentType);
          return {
            url: fetchUrl,
            finalUrl: finalUrl.href,
            sourceSha256: sha256,
            contentType,
            bytes,
            extension,
            localPath: `assets/${sha256}${extension}`,
            dependencies: [],
            externalDependencies: [],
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
          const localizeDependency = async (dependencyUrl) => {
            if (nextAncestry.has(withoutHash(dependencyUrl).href)) {
              throw new Error(
                `Circular asset dependency from ${record.url} to ${withoutHash(dependencyUrl).href}`,
              );
            }
            const dependency = await localizeAsset(dependencyUrl, nextAncestry);
            if (!record.dependencies.includes(dependency.url)) {
              record.dependencies.push(dependency.url);
            }
            return dependency;
          };
          const dependencyHandlers = {
            isFirstParty,
            localize: async (dependencyUrl) => {
              const dependency = await localizeDependency(dependencyUrl);
              return `./${path.posix.basename(dependency.localPath)}${dependencyUrl.hash}`;
            },
            reportFailure: (_type, dependencyUrl, error) => {
              failures.push({
                type: "asset",
                url: withoutHash(dependencyUrl).href,
                parent: record.url,
                message: error instanceof Error ? error.message : String(error),
              });
            },
            reportExternal: (type, externalUrl) => {
              addExternalDependency(
                record.externalDependencies,
                type,
                externalUrl,
              );
            },
            reportJavaScriptFailure: (error) => {
              failures.push({
                type: "javascript",
                url: record.url,
                parent: record.url,
                message: error instanceof Error ? error.message : String(error),
              });
            },
          };
          if (isCss(record)) {
            const css = record.bytes.toString("utf8");
            const rewritten = await rewriteCss(
              css,
              new URL(record.finalUrl),
              dependencyHandlers,
            );
            output = Buffer.from(rewritten);
          } else if (isJavaScript(record)) {
            const javascript = record.bytes.toString("utf8");
            const rewritten = await rewriteJavaScript(
              javascript,
              new URL(record.finalUrl),
              {
                ...dependencyHandlers,
                localize: async (dependencyUrl) => {
                  const dependency = await localizeDependency(dependencyUrl);
                  return `/${dependency.localPath}${dependencyUrl.hash}`;
                },
              },
            );
            output = Buffer.from(rewritten);
          }

          record.sha256 = createHash("sha256").update(output).digest("hex");
          record.localPath = `assets/${record.sha256}${record.extension}`;
          await writeFile(resolveSitePath(siteRoot, record.localPath), output);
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
    let pageUrl;
    try {
      response = await fetchImpl(routeUrl, {
        headers: { "user-agent": "TreeOfLifeAuthorizedMirror/1.0" },
      });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status} for ${routeUrl.href}`);
      }
      pageUrl = new URL(response.url || routeUrl.href);
      if (!isFirstParty(pageUrl)) {
        throw new Error(
          `External redirect blocked for route ${routeUrl.href}: ${pageUrl.href}`,
        );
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
    const htmlPath = htmlPathForRoute(route);
    const html = await response.text();
    let rewrittenHtml;
    try {
      rewrittenHtml = await rewriteHtml(html, pageUrl, {
        isFirstParty,
        localize: async (assetUrl) => {
          const record = await localizeAsset(assetUrl);
          if (!directAssetUrls.includes(record.url))
            directAssetUrls.push(record.url);
          return relativeReference(htmlPath, record.localPath, assetUrl.hash);
        },
        reportExternal: (type, externalUrl) => {
          addExternalDependency(externalDependencies, type, externalUrl);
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
        reportTemplateFailure: (error) => {
          failures.push({
            type: "template",
            route,
            url: pageUrl.href,
            message: error instanceof Error ? error.message : String(error),
          });
        },
        reportJavaScriptFailure: (error) => {
          failures.push({
            type: "javascript",
            route,
            url: pageUrl.href,
            message: error instanceof Error ? error.message : String(error),
          });
        },
      });
    } catch (error) {
      failures.push({
        type: "javascript",
        route,
        url: pageUrl.href,
        message: error instanceof Error ? error.message : String(error),
      });
      continue;
    }

    const htmlTarget = resolveSitePath(siteRoot, htmlPath);
    await mkdir(path.dirname(htmlTarget), { recursive: true });
    await writeFile(htmlTarget, rewrittenHtml);

    const routeAssetUrls = await expandAssetGraph(
      directAssetUrls,
      assetFetches,
    );
    const assets = [];
    for (const assetUrl of routeAssetUrls) {
      try {
        const record = await assetFetches.get(assetUrl);
        assets.push(publicAssetRecord(record));
        for (const dependency of record.externalDependencies) {
          addExternalDependency(
            externalDependencies,
            dependency.type,
            new URL(dependency.url),
          );
        }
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

  try {
    const sourceCatalogPath = path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      "../../src/data/catalog.json",
    );
    const sourceCatalog = JSON.parse(await readFile(sourceCatalogPath, "utf8"));
    const productHtmlBySlug = Object.fromEntries(
      await Promise.all(
        routeEntries
          .filter((entry) => entry.route.startsWith("/product/"))
          .map(async (entry) => [
            decodeURIComponent(entry.route.slice("/product/".length)),
            // Product HTML has already been rewritten and persisted at this point.
            await readFile(resolveSitePath(siteRoot, entry.html), "utf8"),
          ]),
      ),
    );
    const assetsBySourceUrl = new Map(
      (await Promise.allSettled(assetFetches.values()))
        .filter((result) => result.status === "fulfilled")
        .map((result) => result.value)
        .filter((record) => record?.localPath)
        .map((record) => [record.url, record]),
    );
    const localCommerceCatalog = buildLocalCommerceCatalog({
      sourceCatalog,
      productHtmlBySlug,
      assetsBySourceUrl,
    });
    await writeLocalCommerceCatalog(
      localCommerceCatalogPath,
      localCommerceCatalog,
    );
  } catch (error) {
    failures.push({
      type: "local-commerce",
      route:
        requestedRoutes.find((route) => route.startsWith("/product/")) ?? "/",
      url: source.href,
      message: error instanceof Error ? error.message : String(error),
    });
  }

  const installation = await installLocalCommerce({
    siteRoot,
    routes: routeEntries,
    clientSourcePath: path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      "client/local-commerce.js",
    ),
    accountClientSourcePath: path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      "client/local-account.js",
    ),
  });

  const capturedRouteCount = routeEntries.length;
  const accountShell = routeEntries.find(
    (entry) => entry.route === "/request-for-quotation",
  );
  if (accountShell && installation.accountGenerated) {
    try {
      const accountClientPath = "local-account/local-account.js";
      const accountClientBytes = await readFile(
        resolveSitePath(siteRoot, accountClientPath),
      );
      const accountClientSha256 = createHash("sha256")
        .update(accountClientBytes)
        .digest("hex");
      routeEntries.push({
        route: "/account",
        html: "account/index.html",
        assets: [
          ...accountShell.assets,
          {
            url: "/local-account/local-account.js",
            localPath: accountClientPath,
            contentType: "application/javascript; charset=utf-8",
            sourceSha256: accountClientSha256,
            sha256: accountClientSha256,
            bytes: accountClientBytes.byteLength,
          },
        ],
        externalDependencies: [...accountShell.externalDependencies],
      });
    } catch (error) {
      failures.push({
        type: "account-page",
        route: "/account",
        url: source.href,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  } else if (requestedRoutes.includes("/request-for-quotation")) {
    failures.push({
      type: "account-page",
      route: "/account",
      url: source.href,
      message: "Account page requires the captured quotation shell",
    });
  }

  const manifest = {
    version: 1,
    source: source.href,
    complete:
      failures.length === 0 &&
      capturedRouteCount === requestedRoutes.length &&
      !discovery.diagnostics.some((item) => item.severity === "error"),
    routeDiscovery: {
      routes: requestedRoutes,
      sitemaps: discovery.sitemaps,
      diagnostics: discovery.diagnostics,
    },
    routes: routeEntries,
    failures,
  };
  await mkdir(outputRoot, { recursive: true });
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);

  return manifest;
}

async function writeLocalCommerceCatalog(filePath, catalog) {
  await mkdir(path.dirname(filePath), { recursive: true });
  const temporaryPath = `${filePath}.${process.pid}.tmp`;
  await writeFile(temporaryPath, `${JSON.stringify(catalog, null, 2)}\n`);
  await rename(temporaryPath, filePath);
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
    const rawTextElement = match[1].toLowerCase();
    if (rawTextElement === "style") {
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
    } else if (
      rawTextElement === "script" &&
      /\stype\s*=\s*["']text\/x-wf-template["']/i.test(openingTag)
    ) {
      const closingTagStart = bodyAndClosingTag
        .toLowerCase()
        .lastIndexOf("</script");
      const templateBody = bodyAndClosingTag.slice(0, closingTagStart);
      const closingTag = bodyAndClosingTag.slice(closingTagStart);
      chunks.push(
        rewrittenOpeningTag,
        await rewriteEncodedWebflowTemplate(templateBody, pageUrl, handlers),
        closingTag,
      );
    } else if (
      rawTextElement === "script" &&
      isInlineJavaScriptTag(openingTag)
    ) {
      const closingTagStart = bodyAndClosingTag
        .toLowerCase()
        .lastIndexOf("</script");
      const scriptBody = bodyAndClosingTag.slice(0, closingTagStart);
      const closingTag = bodyAndClosingTag.slice(closingTagStart);
      chunks.push(
        rewrittenOpeningTag,
        await rewriteJavaScript(scriptBody, pageUrl, handlers, {
          allowRelativeUrls: true,
        }),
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

function removeWebflowBrandingFromMarkup(html) {
  const brandingFreeMarkup = html
    .replace(
      /\sdata-wf-(?:domain|status)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi,
      "",
    )
    .replace(
      /<a\b(?=[^>]*\bclass\s*=\s*(["'])[^"']*\bw-webflow-badge\b[^"']*\1)[^>]*>[\s\S]*?<\/a\s*>/gi,
      "",
    );
  return rewriteFooterCredit(brandingFreeMarkup);
}

function rewriteFooterCredit(html) {
  const chunks = [];
  let outputCursor = 0;
  let scanCursor = 0;

  while (scanCursor < html.length) {
    const tagStart = html.indexOf("<", scanCursor);
    if (tagStart === -1) break;
    if (html.startsWith("<!--", tagStart)) {
      const commentEnd = html.indexOf("-->", tagStart + 4);
      scanCursor = commentEnd === -1 ? html.length : commentEnd + 3;
      continue;
    }

    const tagEnd = findMarkupTagEnd(html, tagStart);
    if (tagEnd === -1) break;
    const openingTag = html.slice(tagStart, tagEnd);
    if (!/^<\s*a(?:\s|>)/i.test(openingTag)) {
      scanCursor = tagEnd;
      continue;
    }

    const attributes = parseOpeningTagAttributes(openingTag);
    const classAttributes = attributes?.filter(
      (attribute) => attribute.name.toLowerCase() === "class",
    );
    const hrefAttributes = attributes?.filter(
      (attribute) => attribute.name.toLowerCase() === "href",
    );
    const footerClass = classAttributes?.[0]?.value
      ?.split(/\s+/)
      .includes("footer1_credit-text");
    const oldHref = /^https:\/\/(?:www\.)?bramvanvugt\.com\/?$/i.test(
      hrefAttributes?.[0]?.value ?? "",
    );
    const bodyMatch = html
      .slice(tagEnd)
      .match(/^(\s*)Website by Breems(\s*<\/a\s*>)/i);

    if (
      attributes &&
      classAttributes.length === 1 &&
      hrefAttributes.length === 1 &&
      footerClass &&
      oldHref &&
      bodyMatch
    ) {
      const href = hrefAttributes[0];
      const rewrittenTag = `${openingTag.slice(0, href.valueStart)}https://www.eigenvector.pro${openingTag.slice(href.valueEnd)}`;
      const elementEnd = tagEnd + bodyMatch[0].length;
      chunks.push(
        html.slice(outputCursor, tagStart),
        rewrittenTag,
        `${bodyMatch[1]}Website by Buster${bodyMatch[2]}`,
      );
      outputCursor = elementEnd;
      scanCursor = elementEnd;
      continue;
    }

    scanCursor = tagEnd;
  }

  chunks.push(html.slice(outputCursor));
  return chunks.join("");
}

function parseOpeningTagAttributes(tag) {
  let cursor = 1;
  while (cursor < tag.length && /\s/.test(tag[cursor])) cursor += 1;
  while (cursor < tag.length && !/[\s/>]/.test(tag[cursor])) cursor += 1;
  const attributes = [];

  while (cursor < tag.length) {
    while (cursor < tag.length && /\s/.test(tag[cursor])) cursor += 1;
    if (tag[cursor] === ">") return attributes;
    if (tag[cursor] === "/" && tag[cursor + 1] === ">") return attributes;

    const nameStart = cursor;
    while (cursor < tag.length && !/[\s=/>]/.test(tag[cursor])) cursor += 1;
    if (cursor === nameStart) return null;
    const name = tag.slice(nameStart, cursor);
    while (cursor < tag.length && /\s/.test(tag[cursor])) cursor += 1;

    let value = null;
    let valueStart = cursor;
    let valueEnd = cursor;
    if (tag[cursor] === "=") {
      cursor += 1;
      while (cursor < tag.length && /\s/.test(tag[cursor])) cursor += 1;
      const quote = tag[cursor];
      if (quote === '"' || quote === "'") {
        cursor += 1;
        valueStart = cursor;
        while (cursor < tag.length && tag[cursor] !== quote) cursor += 1;
        if (cursor >= tag.length) return null;
        valueEnd = cursor;
        value = tag.slice(valueStart, valueEnd);
        cursor += 1;
      } else {
        valueStart = cursor;
        while (cursor < tag.length && !/[\s>]/.test(tag[cursor])) cursor += 1;
        if (cursor === valueStart) return null;
        valueEnd = cursor;
        value = tag.slice(valueStart, valueEnd);
      }
    }
    attributes.push({ name, value, valueStart, valueEnd });
  }
  return null;
}

function findMarkupTagEnd(html, start) {
  let quote = null;
  for (let index = start + 1; index < html.length; index += 1) {
    const character = html[index];
    if (quote) {
      if (character === quote) quote = null;
      continue;
    }
    if (character === '"' || character === "'") {
      quote = character;
      continue;
    }
    if (character === ">") return index + 1;
  }
  return -1;
}

async function rewriteMarkupTags(html, pageUrl, handlers) {
  const brandingFreeMarkup = removeWebflowBrandingFromMarkup(html);
  const rewrittenResources = await replaceAsync(
    brandingFreeMarkup,
    /<(?:link|script|img|source|video|audio|iframe)\b[^>]*>/gi,
    async (tag) => {
      const tagName = tag.match(/^<\s*([\w-]+)/)?.[1]?.toLowerCase() ?? "asset";
      if (tagName === "link" && isConnectionHint(tag)) {
        const href = tag.match(/\shref\s*=\s*["']([^"']+)["']/i)?.[1];
        if (!href) return tag;
        try {
          const resolved = new URL(href, pageUrl);
          return handlers.isFirstParty(resolved) ? "" : tag;
        } catch {
          return tag;
        }
      }
      if (tagName === "link" && !isResourceLink(tag)) return tag;

      return replaceAsync(
        tag,
        /(\s)(href|imagesrcset|data-srcset|srcset|data-src|src|data-poster|poster)\s*=\s*(["'])([\s\S]*?)\3/gi,
        async (attribute, whitespace, name, quote, value) => {
          const lowerName = name.toLowerCase();
          if (!isAttributeForTag(tagName, lowerName)) return attribute;

          const rewritten = lowerName.endsWith("srcset")
            ? await rewriteSrcset(
                value,
                pageUrl,
                `${tagName}:${lowerName}`,
                handlers,
                { htmlEncoded: true },
              )
            : await rewriteReference(
                value,
                pageUrl,
                `${tagName}:${lowerName}`,
                handlers,
                { htmlEncoded: true },
              );
          return `${whitespace}${name}=${quote}${rewritten}${quote}`;
        },
      );
    },
  );

  return replaceAsync(rewrittenResources, /<[a-z][^>]*>/gi, async (tag) =>
    replaceAsync(
      tag,
      /(\sstyle\s*=\s*)(["'])([\s\S]*?)\2/gi,
      async (attribute, prefix, quote, css) =>
        `${prefix}${quote}${await rewriteCss(css, pageUrl, handlers)}${quote}`,
    ),
  );
}

async function rewriteEncodedWebflowTemplate(body, pageUrl, handlers) {
  const leadingWhitespace = body.match(/^\s*/)?.[0] ?? "";
  const trailingWhitespace = body.match(/\s*$/)?.[0] ?? "";
  const encoded = body.slice(
    leadingWhitespace.length,
    body.length - trailingWhitespace.length,
  );
  if (!/%(?:3c|3e|22|27)/i.test(encoded)) return body;

  try {
    const decoded = decodeURIComponent(encoded);
    const rewritten = await rewriteHtml(decoded, pageUrl, handlers);
    return `${leadingWhitespace}${encodeURIComponent(rewritten)}${trailingWhitespace}`;
  } catch (error) {
    handlers.reportTemplateFailure?.(
      new Error(
        `Could not decode URL-encoded Webflow template at ${pageUrl.href}: ${error instanceof Error ? error.message : String(error)}`,
      ),
    );
    return body;
  }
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

async function rewriteJavaScript(
  javascript,
  scriptUrl,
  handlers,
  { allowRelativeUrls = false } = {},
) {
  const sourceFile = ts.createSourceFile(
    scriptUrl.pathname,
    javascript,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.JS,
  );
  if (sourceFile.parseDiagnostics.length > 0) {
    const diagnostic = sourceFile.parseDiagnostics[0];
    throw new Error(
      `Could not safely parse JavaScript asset ${scriptUrl.href}: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, " ")}`,
    );
  }

  const bindings = collectJavaScriptBindings(sourceFile);
  const literals = [];
  const requestExpressions = [];
  function visit(node) {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      const start = node.getStart(sourceFile);
      const quote = javascript[start];
      if (
        (quote === '"' || quote === "'" || quote === "`") &&
        isJavaScriptUrlLiteral(node.text, allowRelativeUrls)
      ) {
        literals.push({ start, end: node.getEnd(), quote, value: node.text });
      }
    }

    requestExpressions.push(
      ...requestUrlExpressions(node, bindings, sourceFile),
    );
    ts.forEachChild(node, visit);
  }
  visit(sourceFile);

  const requestedLiteralStarts = new Set();
  const dynamicTemplateStarts = new Set();
  const unresolvedRequestStarts = new Set();
  const ambiguousReceiverStarts = new Set();
  for (const request of requestExpressions) {
    const expression = request.ambiguousReceiver ? request.expression : request;
    if (request.ambiguousReceiver) {
      ambiguousReceiverStarts.add(expression.getStart(sourceFile));
      continue;
    }
    const resolved = resolveStaticJavaScriptExpression(
      expression,
      bindings,
      sourceFile,
      allowRelativeUrls,
    );
    if (resolved?.kind === "static") {
      requestedLiteralStarts.add(resolved.node.getStart(sourceFile));
    } else if (resolved?.kind === "dynamic") {
      dynamicTemplateStarts.add(resolved.node.getStart(sourceFile));
    } else if (resolved?.kind !== "safe") {
      unresolvedRequestStarts.add(expression.getStart(sourceFile));
    }
  }
  for (const start of dynamicTemplateStarts) {
    handlers.reportJavaScriptFailure?.(
      new Error(
        `Could not safely acquire dynamic URL template at request sink in ${scriptUrl.href} (offset ${start})`,
      ),
    );
  }
  for (const start of unresolvedRequestStarts) {
    handlers.reportJavaScriptFailure?.(
      new Error(
        `Could not safely acquire unresolved URL expression at request sink in ${scriptUrl.href} (offset ${start})`,
      ),
    );
  }
  for (const start of ambiguousReceiverStarts) {
    handlers.reportJavaScriptFailure?.(
      new Error(
        `Could not safely classify ambiguous request receiver in ${scriptUrl.href} (offset ${start})`,
      ),
    );
  }

  const replacements = [];
  for (const literal of literals) {
    if (!requestedLiteralStarts.has(literal.start)) continue;
    let resolved;
    try {
      resolved = new URL(literal.value, scriptUrl);
    } catch {
      continue;
    }
    if (!/^https?:$/.test(resolved.protocol)) {
      continue;
    }

    if (!handlers.isFirstParty(resolved)) {
      handlers.reportExternal?.("javascript:url", resolved);
      if (literal.value.startsWith("//")) {
        replacements.push({
          start: literal.start,
          end: literal.end,
          value: `${literal.quote}${escapeJavaScriptString(resolved.href, literal.quote)}${literal.quote}`,
        });
      }
      continue;
    }

    try {
      const localized = await handlers.localize(resolved);
      replacements.push({
        start: literal.start,
        end: literal.end,
        value: `${literal.quote}${escapeJavaScriptString(localized, literal.quote)}${literal.quote}`,
      });
    } catch (error) {
      handlers.reportFailure?.("javascript:url", resolved, error);
    }
  }

  let cursor = 0;
  const chunks = [];
  for (const replacement of replacements) {
    chunks.push(javascript.slice(cursor, replacement.start), replacement.value);
    cursor = replacement.end;
  }
  chunks.push(javascript.slice(cursor));
  return chunks.join("");
}

function escapeJavaScriptString(value, quote) {
  const escaped = value
    .replace(/\\/g, "\\\\")
    .replace(/\r/g, "\\r")
    .replace(/\n/g, "\\n")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
  if (quote === "`") {
    return escaped.replace(/`/g, "\\`").replace(/\$\{/g, "\\${");
  }
  return escaped.replace(quote === '"' ? /"/g : /'/g, `\\${quote}`);
}

function collectJavaScriptBindings(sourceFile) {
  const bindings = [];
  const assignmentWrites = [];
  function addNames(name, details) {
    if (ts.isIdentifier(name)) {
      bindings.push({ name: name.text, ...details });
      return;
    }
    for (const element of name.elements ?? []) {
      if (ts.isBindingElement(element)) addNames(element.name, details);
    }
  }
  function visit(node) {
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      ts.isIdentifier(node.left)
    ) {
      assignmentWrites.push({
        name: node.left.text,
        expression: node.right,
        assignment: node,
      });
    }
    if (ts.isVariableDeclaration(node)) {
      addNames(node.name, {
        expression: node.initializer,
        declaration: node,
        scope: variableBindingScope(node),
        kind: "variable",
      });
    } else if (ts.isParameter(node)) {
      addNames(node.name, {
        expression: undefined,
        declaration: node,
        scope: node.parent,
        kind: "parameter",
      });
    } else if (
      (ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) &&
      node.name
    ) {
      bindings.push({
        name: node.name.text,
        expression: undefined,
        declaration: node,
        scope: declarationParentScope(node),
        kind: ts.isFunctionDeclaration(node) ? "function" : "class",
      });
    } else if (
      (ts.isFunctionExpression(node) || ts.isClassExpression(node)) &&
      node.name
    ) {
      bindings.push({
        name: node.name.text,
        expression: undefined,
        declaration: node,
        scope: node,
        kind: ts.isFunctionExpression(node)
          ? "function-expression"
          : "class-expression",
      });
    } else if (ts.isImportClause(node) && node.name) {
      bindings.push({
        name: node.name.text,
        expression: undefined,
        declaration: node,
        scope: sourceFile,
        kind: "import",
      });
    } else if (ts.isNamespaceImport(node) || ts.isImportSpecifier(node)) {
      bindings.push({
        name: node.name.text,
        expression: undefined,
        declaration: node,
        scope: sourceFile,
        kind: "import",
      });
    } else if (ts.isCatchClause(node) && node.variableDeclaration) {
      addNames(node.variableDeclaration.name, {
        expression: undefined,
        declaration: node.variableDeclaration,
        scope: node,
        kind: "catch",
      });
    }
    ts.forEachChild(node, visit);
  }
  visit(sourceFile);
  for (const binding of bindings) binding.writes = [];
  for (const write of assignmentWrites) {
    const binding = findJavaScriptBinding(
      write.name,
      write.assignment,
      bindings,
      sourceFile,
    );
    binding?.writes.push(write);
  }
  for (const binding of bindings) {
    if (
      binding.kind === "parameter" &&
      isWebflowJQueryFactoryParameter(binding.declaration, bindings, sourceFile)
    ) {
      binding.kind = "webflow-jquery-parameter";
    }
  }
  return bindings;
}

function resolveStaticJavaScriptExpression(
  expression,
  bindings,
  sourceFile,
  allowRelativeUrls,
  seenIdentifiers = new Set(),
) {
  while (
    ts.isParenthesizedExpression(expression) ||
    ts.isAsExpression(expression) ||
    ts.isNonNullExpression(expression)
  ) {
    expression = expression.expression;
  }
  if (
    ts.isStringLiteral(expression) ||
    ts.isNoSubstitutionTemplateLiteral(expression)
  ) {
    if (expression.text.length === 0) {
      return { kind: "safe", node: expression };
    }
    if (isJavaScriptUrlLiteral(expression.text, allowRelativeUrls)) {
      return { kind: "static", node: expression };
    }
    return isNonNetworkJavaScriptUrl(expression.text)
      ? { kind: "safe", node: expression }
      : { kind: "unresolved", node: expression };
  }
  if (ts.isTemplateExpression(expression)) {
    return allowRelativeUrls || /^(?:https?:)?\/\//i.test(expression.head.text)
      ? { kind: "dynamic", node: expression }
      : undefined;
  }
  if (!ts.isIdentifier(expression) || seenIdentifiers.has(expression.text)) {
    return { kind: "unresolved", node: expression };
  }
  const binding = findJavaScriptBinding(
    expression.text,
    expression,
    bindings,
    sourceFile,
  );
  const bindingValue = javaScriptBindingValue(binding, expression, sourceFile);
  if (!bindingValue) return { kind: "unresolved", node: expression };
  return resolveStaticJavaScriptExpression(
    bindingValue,
    bindings,
    sourceFile,
    allowRelativeUrls,
    new Set(seenIdentifiers).add(expression.text),
  );
}

function requestUrlExpressions(node, bindings, sourceFile) {
  if (
    ts.isBinaryExpression(node) &&
    node.operatorToken.kind === ts.SyntaxKind.EqualsToken
  ) {
    const receiverStatus = requestPropertyReceiverStatus(
      node.left,
      bindings,
      sourceFile,
    );
    if (receiverStatus === "dom") return [node.right];
    if (receiverStatus === "ambiguous") {
      return [{ expression: node.right, ambiguousReceiver: true }];
    }
  }

  if (ts.isCallExpression(node)) {
    if (node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      return node.arguments[0] ? [node.arguments[0]] : [];
    }
    if (isGlobalFunctionCall(node.expression, "fetch", bindings, sourceFile)) {
      return node.arguments[0] ? [node.arguments[0]] : [];
    }
    if (
      isGlobalFunctionCall(
        node.expression,
        "importScripts",
        bindings,
        sourceFile,
      )
    ) {
      return [...node.arguments];
    }
    if (
      isNavigatorMethod(node.expression, "sendBeacon", bindings, sourceFile)
    ) {
      return node.arguments[0] ? [node.arguments[0]] : [];
    }
    const calleeName = expressionName(node.expression);
    if (calleeName === "setAttribute" || calleeName === "attr") {
      const attribute = staticStringValue(node.arguments[0]);
      const receiver = memberReceiver(node.expression);
      if (!isRequestAttribute(attribute) || !node.arguments[1]) return [];
      if (calleeName === "attr") {
        return isJQueryObject(receiver, bindings, sourceFile, new Set())
          ? [node.arguments[1]]
          : [];
      }
      const receiverStatus = domReceiverStatus(
        receiver,
        bindings,
        sourceFile,
        new Set(),
      );
      if (receiverStatus === "dom") return [node.arguments[1]];
      return receiverStatus === "ambiguous"
        ? [{ expression: node.arguments[1], ambiguousReceiver: true }]
        : [];
    }
    if (
      calleeName === "ajax" &&
      isJQueryApi(
        memberReceiver(node.expression),
        bindings,
        sourceFile,
        new Set(),
      ) &&
      node.arguments[0]
    ) {
      return [jqueryAjaxUrlExpression(node.arguments[0])];
    }
    if (calleeName === "open") {
      const method = staticStringValue(node.arguments[0]);
      return isXmlHttpRequestReceiver(
        memberReceiver(node.expression),
        bindings,
        sourceFile,
      ) &&
        /^(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)$/i.test(method ?? "") &&
        node.arguments[1]
        ? [node.arguments[1]]
        : [];
    }
  }

  if (ts.isNewExpression(node)) {
    const constructorName = expressionName(node.expression);
    if (
      ["Worker", "SharedWorker", "WebSocket", "EventSource"].includes(
        constructorName ?? "",
      ) &&
      isUnshadowedGlobalName(
        constructorName,
        node.expression,
        bindings,
        sourceFile,
      ) &&
      node.arguments?.[0]
    ) {
      return [node.arguments[0]];
    }
  }

  return [];
}

function requestPropertyReceiverStatus(expression, bindings, sourceFile) {
  if (ts.isPropertyAccessExpression(expression)) {
    return isRequestAttribute(expression.name.text)
      ? domReceiverStatus(
          expression.expression,
          bindings,
          sourceFile,
          new Set(),
        )
      : "not-dom";
  }
  if (ts.isElementAccessExpression(expression)) {
    return isRequestAttribute(staticStringValue(expression.argumentExpression))
      ? domReceiverStatus(
          expression.expression,
          bindings,
          sourceFile,
          new Set(),
        )
      : "not-dom";
  }
  return "not-dom";
}

function isRequestAttribute(value) {
  return ["src", "srcset", "poster", "data"].includes(
    value?.toLowerCase() ?? "",
  );
}

function isJavaScriptUrlLiteral(value, allowRelativeUrls) {
  return allowRelativeUrls
    ? value.length > 0
    : /^(?:https?:)?\/\//i.test(value);
}

function isNonNetworkJavaScriptUrl(value) {
  return /^(?:about|blob|data|javascript):/i.test(value);
}

function isJavaScriptScope(node) {
  return (
    ts.isSourceFile(node) ||
    ts.isBlock(node) ||
    ts.isCatchClause(node) ||
    ts.isFunctionLike(node)
  );
}

function javaScriptScope(node) {
  for (let current = node; current; current = current.parent) {
    if (isJavaScriptScope(current)) return current;
  }
  return undefined;
}

function outerJavaScriptScope(scope) {
  for (let current = scope?.parent; current; current = current.parent) {
    if (isJavaScriptScope(current)) return current;
  }
  return undefined;
}

function declarationParentScope(node) {
  return javaScriptScope(node.parent);
}

function variableBindingScope(node) {
  const declarationList = node.parent;
  const blockScoped =
    ts.isVariableDeclarationList(declarationList) &&
    (declarationList.flags & ts.NodeFlags.BlockScoped) !== 0;
  if (blockScoped) return declarationParentScope(node);
  for (let current = node.parent; current; current = current.parent) {
    if (ts.isFunctionLike(current) || ts.isSourceFile(current)) return current;
  }
  return undefined;
}

function findJavaScriptBinding(
  name,
  useNode,
  bindings,
  sourceFile,
  { requirePriorValue = false } = {},
) {
  const useStart = useNode.getStart(sourceFile);
  for (
    let scope = javaScriptScope(useNode);
    scope;
    scope = outerJavaScriptScope(scope)
  ) {
    const candidates = bindings
      .filter(
        (binding) =>
          binding.name === name &&
          binding.scope === scope &&
          (!requirePriorValue ||
            binding.declaration.getStart(sourceFile) < useStart),
      )
      .sort(
        (left, right) =>
          right.declaration.getStart(sourceFile) -
          left.declaration.getStart(sourceFile),
      );
    if (candidates.length > 0) return candidates[0];
  }
  return undefined;
}

function javaScriptBindingValue(binding, useNode, sourceFile) {
  const state = javaScriptBindingState(binding, useNode, sourceFile);
  return state.kind === "known" ? state.expression : undefined;
}

function javaScriptBindingState(binding, useNode, sourceFile) {
  if (!binding) return { kind: "unknown" };
  const useStart = useNode.getStart(sourceFile);
  if (binding.declaration.getStart(sourceFile) >= useStart) {
    return { kind: "unknown" };
  }
  const priorWrites = (binding.writes ?? [])
    .filter((write) => write.assignment.getStart(sourceFile) < useStart)
    .sort(
      (left, right) =>
        left.assignment.getStart(sourceFile) -
        right.assignment.getStart(sourceFile),
    );
  if (priorWrites.length === 0) {
    return binding.expression
      ? { kind: "known", expression: binding.expression }
      : { kind: "unknown" };
  }
  const lastDirectWrite = priorWrites.findLast((write) =>
    isDirectSequentialAssignment(write.assignment, useNode, sourceFile),
  );
  const possibleWrites = lastDirectWrite
    ? priorWrites.filter(
        (write) =>
          write.assignment.getStart(sourceFile) >
          lastDirectWrite.assignment.getStart(sourceFile),
      )
    : priorWrites;
  if (possibleWrites.length > 0) {
    return {
      kind: "ambiguous",
      expressions: [
        lastDirectWrite?.expression ?? binding.expression,
        ...possibleWrites.map((write) => write.expression),
      ].filter(Boolean),
      mayBeUninitialized: !lastDirectWrite && !binding.expression,
    };
  }
  return { kind: "known", expression: lastDirectWrite.expression };
}

function isDirectSequentialAssignment(assignment, useNode, sourceFile) {
  const assignmentStatement = directAssignmentStatement(assignment);
  const useStatement = directContainingStatement(useNode);
  return (
    assignmentStatement &&
    useStatement &&
    assignmentStatement.parent === useStatement.parent &&
    assignmentStatement.getStart(sourceFile) < useStatement.getStart(sourceFile)
  );
}

function directAssignmentStatement(assignment) {
  let current = assignment;
  while (ts.isParenthesizedExpression(current.parent)) {
    current = current.parent;
  }
  return ts.isExpressionStatement(current.parent) &&
    (ts.isBlock(current.parent.parent) ||
      ts.isSourceFile(current.parent.parent))
    ? current.parent
    : undefined;
}

function directContainingStatement(node) {
  for (let current = node; current.parent; current = current.parent) {
    if (ts.isBlock(current.parent) || ts.isSourceFile(current.parent)) {
      return ts.isStatement(current) ? current : undefined;
    }
    if (ts.isFunctionLike(current.parent)) return undefined;
  }
  return undefined;
}

function isUnshadowedGlobalName(name, useNode, bindings, sourceFile) {
  return !findJavaScriptBinding(name, useNode, bindings, sourceFile);
}

function isGlobalFunctionCall(expression, name, bindings, sourceFile) {
  if (ts.isIdentifier(expression)) {
    return (
      expression.text === name &&
      isUnshadowedGlobalName(name, expression, bindings, sourceFile)
    );
  }
  if (!ts.isPropertyAccessExpression(expression)) return false;
  return (
    expression.name.text === name &&
    ts.isIdentifier(expression.expression) &&
    ["globalThis", "self", "window"].includes(expression.expression.text) &&
    isUnshadowedGlobalName(
      expression.expression.text,
      expression.expression,
      bindings,
      sourceFile,
    )
  );
}

function isNavigatorMethod(expression, name, bindings, sourceFile) {
  return (
    ts.isPropertyAccessExpression(expression) &&
    expression.name.text === name &&
    ts.isIdentifier(expression.expression) &&
    expression.expression.text === "navigator" &&
    isUnshadowedGlobalName(
      "navigator",
      expression.expression,
      bindings,
      sourceFile,
    )
  );
}

function memberReceiver(expression) {
  if (
    ts.isPropertyAccessExpression(expression) ||
    ts.isElementAccessExpression(expression)
  ) {
    return expression.expression;
  }
  return undefined;
}

function domReceiverStatus(expression, bindings, sourceFile, seenIdentifiers) {
  if (!expression) return "not-dom";
  while (
    ts.isParenthesizedExpression(expression) ||
    ts.isAsExpression(expression) ||
    ts.isNonNullExpression(expression)
  ) {
    expression = expression.expression;
  }
  if (ts.isIdentifier(expression)) {
    if (seenIdentifiers.has(expression.text)) return "ambiguous";
    const binding = findJavaScriptBinding(
      expression.text,
      expression,
      bindings,
      sourceFile,
    );
    const bindingState = javaScriptBindingState(
      binding,
      expression,
      sourceFile,
    );
    if (bindingState.kind === "ambiguous") {
      const possibleStatuses = bindingState.expressions.map((candidate) =>
        domReceiverStatus(
          candidate,
          bindings,
          sourceFile,
          new Set(seenIdentifiers).add(expression.text),
        ),
      );
      const hasPossibleDom = possibleStatuses.some(
        (status) => status === "dom" || status === "ambiguous",
      );
      if (!hasPossibleDom) return "not-dom";
      return !bindingState.mayBeUninitialized &&
        possibleStatuses.every((status) => status === "dom")
        ? "dom"
        : "ambiguous";
    }
    return bindingState.kind === "known"
      ? domReceiverStatus(
          bindingState.expression,
          bindings,
          sourceFile,
          new Set(seenIdentifiers).add(expression.text),
        )
      : "not-dom";
  }
  if (
    ts.isBinaryExpression(expression) &&
    expression.operatorToken.kind === ts.SyntaxKind.EqualsToken
  ) {
    return domReceiverStatus(
      expression.right,
      bindings,
      sourceFile,
      seenIdentifiers,
    );
  }
  if (ts.isNewExpression(expression)) {
    const constructorName = expressionName(expression.expression);
    return ["Image", "Audio", "HTMLImageElement"].includes(
      constructorName ?? "",
    ) &&
      isUnshadowedGlobalName(
        constructorName,
        expression.expression,
        bindings,
        sourceFile,
      )
      ? "dom"
      : "not-dom";
  }
  if (!ts.isCallExpression(expression)) return "not-dom";
  if (!ts.isPropertyAccessExpression(expression.expression)) return "not-dom";
  const receiver = expression.expression.expression;
  const method = expression.expression.name.text;
  return isGlobalDocumentExpression(receiver, bindings, sourceFile) &&
    [
      "createElement",
      "getElementById",
      "querySelector",
      "querySelectorAll",
    ].includes(method)
    ? "dom"
    : "not-dom";
}

function isGlobalDocumentExpression(expression, bindings, sourceFile) {
  if (ts.isIdentifier(expression)) {
    return (
      expression.text === "document" &&
      isUnshadowedGlobalName("document", expression, bindings, sourceFile)
    );
  }
  return (
    ts.isPropertyAccessExpression(expression) &&
    expression.name.text === "document" &&
    ts.isIdentifier(expression.expression) &&
    expression.expression.text === "window" &&
    isUnshadowedGlobalName(
      "window",
      expression.expression,
      bindings,
      sourceFile,
    )
  );
}

function isXmlHttpRequestReceiver(expression, bindings, sourceFile) {
  if (!expression) return false;
  if (ts.isNewExpression(expression)) {
    return (
      expressionName(expression.expression) === "XMLHttpRequest" &&
      isUnshadowedGlobalName(
        "XMLHttpRequest",
        expression.expression,
        bindings,
        sourceFile,
      )
    );
  }
  if (!ts.isIdentifier(expression)) return false;
  const binding = findJavaScriptBinding(
    expression.text,
    expression,
    bindings,
    sourceFile,
  );
  const bindingValue = javaScriptBindingValue(binding, expression, sourceFile);
  return (
    bindingValue &&
    ts.isNewExpression(bindingValue) &&
    expressionName(bindingValue.expression) === "XMLHttpRequest" &&
    isUnshadowedGlobalName(
      "XMLHttpRequest",
      bindingValue.expression,
      bindings,
      sourceFile,
    )
  );
}

const WEBFLOW_JQUERY_MODULES = new Set([
  "brand",
  "commerce",
  "dropdown",
  "editor",
  "focus",
  "focus-visible",
  "forms",
  "ix2",
  "links",
  "navbar",
  "scroll",
  "slider",
  "tabs",
  "touch",
]);

function isWebflowJQueryFactoryParameter(parameter, bindings, sourceFile) {
  const factory = parameter.parent;
  if (!ts.isFunctionLike(factory) || factory.parameters[0] !== parameter) {
    return false;
  }

  let hasModuleExportsAssignment = false;
  for (let current = factory; current.parent; current = current.parent) {
    const parent = current.parent;
    if (
      ts.isBinaryExpression(parent) &&
      parent.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      ts.isPropertyAccessExpression(parent.left) &&
      parent.left.name.text === "exports"
    ) {
      hasModuleExportsAssignment = true;
    }
    if (ts.isCallExpression(parent)) {
      const callee = parent.expression;
      const moduleName = staticStringValue(parent.arguments[0]);
      const directWebflowDefine =
        ts.isPropertyAccessExpression(callee) &&
        callee.name.text === "define" &&
        ts.isIdentifier(callee.expression) &&
        callee.expression.text === "Webflow" &&
        isUnshadowedGlobalName(
          "Webflow",
          callee.expression,
          bindings,
          sourceFile,
        );
      const bundledWebflowDefine =
        ts.isPropertyAccessExpression(callee) &&
        callee.name.text === "define" &&
        hasModuleExportsAssignment &&
        isBundledWebflowApi(callee.expression, bindings, sourceFile);
      return (
        WEBFLOW_JQUERY_MODULES.has(moduleName ?? "") &&
        (directWebflowDefine || bundledWebflowDefine)
      );
    }
    if (ts.isStatement(parent) || ts.isSourceFile(parent)) break;
  }
  return false;
}

function isBundledWebflowApi(expression, bindings, sourceFile) {
  if (!ts.isIdentifier(expression)) return false;
  const binding = findJavaScriptBinding(
    expression.text,
    expression,
    bindings,
    sourceFile,
  );
  const bindingValue = javaScriptBindingValue(binding, expression, sourceFile);
  if (
    !bindingValue ||
    !ts.isCallExpression(bindingValue) ||
    !ts.isIdentifier(bindingValue.expression) ||
    bindingValue.arguments.length !== 1 ||
    !ts.isNumericLiteral(bindingValue.arguments[0]) ||
    bindingValue.arguments[0].text !== "43949"
  ) {
    return false;
  }
  const loaderBinding = findJavaScriptBinding(
    bindingValue.expression.text,
    bindingValue.expression,
    bindings,
    sourceFile,
  );
  if (loaderBinding?.kind !== "parameter") return false;
  const factory = loaderBinding.declaration.parent;
  return (
    ts.isFunctionExpression(factory) &&
    factory.parameters[2] === loaderBinding.declaration &&
    ts.isPropertyAssignment(factory.parent) &&
    factory.parent.initializer === factory &&
    ts.isNumericLiteral(factory.parent.name)
  );
}

function isJQueryApi(expression, bindings, sourceFile, seenIdentifiers) {
  if (!expression) return false;
  while (
    ts.isParenthesizedExpression(expression) ||
    ts.isAsExpression(expression) ||
    ts.isNonNullExpression(expression)
  ) {
    expression = expression.expression;
  }
  if (ts.isIdentifier(expression)) {
    if (seenIdentifiers.has(expression.text)) return false;
    const binding = findJavaScriptBinding(
      expression.text,
      expression,
      bindings,
      sourceFile,
    );
    if (!binding) {
      return ["$", "jQuery"].includes(expression.text);
    }
    if (binding.kind === "webflow-jquery-parameter") return true;
    const bindingValue = javaScriptBindingValue(
      binding,
      expression,
      sourceFile,
    );
    return bindingValue
      ? isJQueryApi(
          bindingValue,
          bindings,
          sourceFile,
          new Set(seenIdentifiers).add(expression.text),
        )
      : false;
  }
  return (
    ts.isPropertyAccessExpression(expression) &&
    ["$", "jQuery"].includes(expression.name.text) &&
    ts.isIdentifier(expression.expression) &&
    expression.expression.text === "window" &&
    isUnshadowedGlobalName(
      "window",
      expression.expression,
      bindings,
      sourceFile,
    )
  );
}

function isJQueryObject(expression, bindings, sourceFile, seenIdentifiers) {
  if (!expression) return false;
  while (
    ts.isParenthesizedExpression(expression) ||
    ts.isAsExpression(expression) ||
    ts.isNonNullExpression(expression)
  ) {
    expression = expression.expression;
  }
  if (ts.isIdentifier(expression)) {
    if (seenIdentifiers.has(expression.text)) return false;
    const binding = findJavaScriptBinding(
      expression.text,
      expression,
      bindings,
      sourceFile,
    );
    const bindingValue = javaScriptBindingValue(
      binding,
      expression,
      sourceFile,
    );
    return bindingValue
      ? isJQueryObject(
          bindingValue,
          bindings,
          sourceFile,
          new Set(seenIdentifiers).add(expression.text),
        )
      : false;
  }
  if (!ts.isCallExpression(expression)) return false;
  if (
    isJQueryApi(expression.expression, bindings, sourceFile, seenIdentifiers)
  ) {
    return true;
  }
  if (!ts.isPropertyAccessExpression(expression.expression)) return false;
  return (
    ["children", "closest", "eq", "filter", "find", "first", "last"].includes(
      expression.expression.name.text,
    ) &&
    isJQueryObject(
      expression.expression.expression,
      bindings,
      sourceFile,
      seenIdentifiers,
    )
  );
}

function jqueryAjaxUrlExpression(options) {
  while (ts.isParenthesizedExpression(options)) options = options.expression;
  if (!ts.isObjectLiteralExpression(options)) return options;
  for (const property of options.properties) {
    if (
      ts.isPropertyAssignment(property) &&
      staticPropertyName(property.name) === "url"
    ) {
      return property.initializer;
    }
    if (
      ts.isShorthandPropertyAssignment(property) &&
      property.name.text === "url"
    ) {
      return property.name;
    }
  }
  return options;
}

function staticPropertyName(name) {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name)) return name.text;
  if (ts.isComputedPropertyName(name)) {
    return staticStringValue(name.expression);
  }
  return undefined;
}

function expressionName(expression) {
  if (ts.isIdentifier(expression)) return expression.text;
  if (ts.isPropertyAccessExpression(expression)) return expression.name.text;
  if (ts.isElementAccessExpression(expression)) {
    return staticStringValue(expression.argumentExpression);
  }
  return undefined;
}

function staticStringValue(expression) {
  return expression &&
    (ts.isStringLiteral(expression) ||
      ts.isNoSubstitutionTemplateLiteral(expression))
    ? expression.text
    : undefined;
}

async function rewriteSrcset(value, contextUrl, type, handlers, options = {}) {
  const candidates = value.split(",");
  const rewritten = [];
  for (const candidate of candidates) {
    const match = candidate.trim().match(/^(\S+)([\s\S]*)$/);
    if (!match) {
      rewritten.push(candidate);
      continue;
    }
    rewritten.push(
      `${await rewriteReference(match[1], contextUrl, type, handlers, options)}${match[2]}`,
    );
  }
  return rewritten.join(", ");
}

async function rewriteReference(
  value,
  contextUrl,
  type,
  handlers,
  { htmlEncoded = false } = {},
) {
  const semanticValue = htmlEncoded ? decodeHtmlUrlReference(value) : value;
  if (isInlineReference(semanticValue)) return value;

  let resolved;
  try {
    resolved = new URL(semanticValue, contextUrl);
  } catch {
    return value;
  }
  if (!/^https?:$/.test(resolved.protocol)) return value;
  if (!handlers.isFirstParty(resolved)) {
    handlers.reportExternal?.(
      type.startsWith("iframe:") ? "iframe" : type,
      resolved,
    );
    return semanticValue.startsWith("//") ? resolved.href : value;
  }

  try {
    return await handlers.localize(resolved);
  } catch (error) {
    handlers.reportFailure?.(type, resolved, error);
    return value;
  }
}

function decodeHtmlUrlReference(value) {
  return value
    .replace(/&amp;/gi, "&")
    .replace(/&#0*38;/gi, "&")
    .replace(/&#x0*26;/gi, "&");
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

function isInlineJavaScriptTag(tag) {
  if (/\ssrc\s*=/i.test(tag)) return false;
  const type = tag.match(/\stype\s*=\s*["']([^"']+)["']/i)?.[1];
  if (!type) return true;
  return /^(?:module|(?:application|text)\/javascript)$/i.test(type.trim());
}

function isConnectionHint(tag) {
  const rel = tag.match(/\srel\s*=\s*["']([^"']+)["']/i)?.[1] ?? "";
  return /(?:^|\s)(?:preconnect|dns-prefetch)(?:\s|$)/i.test(rel);
}

function isAttributeForTag(tagName, attribute) {
  const attributes = {
    link: ["href", "imagesrcset"],
    script: ["src"],
    img: ["src", "data-src", "srcset", "data-srcset"],
    source: ["src", "data-src", "srcset", "data-srcset"],
    video: ["src", "data-src", "poster", "data-poster"],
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

function isJavaScript(record) {
  const contentType = record.contentType.toLowerCase();
  return (
    contentType.startsWith("application/javascript") ||
    contentType.startsWith("text/javascript") ||
    record.localPath.endsWith(".js")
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

function resolveSitePath(siteRoot, relativePath) {
  const root = path.resolve(siteRoot);
  const target = path.resolve(root, relativePath);
  const relative = path.relative(root, target);
  if (
    relative === "" ||
    relative.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relative)
  ) {
    throw new Error(`Unsafe mirror output path: ${relativePath}`);
  }
  return target;
}

function addExternalDependency(target, type, url) {
  const dependency = { type, url: url.href };
  if (
    !target.some(
      (item) => item.type === dependency.type && item.url === dependency.url,
    )
  ) {
    target.push(dependency);
  }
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
  const publicRecord = {
    url: record.url,
    localPath: record.localPath,
    contentType: record.contentType,
    sourceSha256: record.sourceSha256,
    sha256: record.sha256,
    bytes: record.bytesWritten ?? record.bytes.byteLength,
  };
  if (record.dependencies.length > 0) {
    publicRecord.dependencies = [...record.dependencies];
  }
  return publicRecord;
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
    for (const diagnostic of manifest.routeDiscovery.diagnostics) {
      if (diagnostic.severity !== "error") continue;
      console.error(
        `route-discovery: ${diagnostic.locator ?? diagnostic.url}: ${diagnostic.message}`,
      );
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
