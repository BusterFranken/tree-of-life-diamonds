const DEFAULT_SOURCE_URL =
  "https://tree-of-life-diamonds-5b313b7b0a66bcc8a.webflow.io/";

const CORE_ROUTES = [
  "/",
  "/4cs",
  "/rings",
  "/bespoke",
  "/diamonds",
  "/about",
  "/diamonds-do-good",
  "/contact",
  "/unearthed-marvels",
  "/code-of-origine",
  "/real-rare-and-responsable",
  "/checkout",
  "/request-for-quotation",
  "/terms-and-conditions",
];

export { CORE_ROUTES, DEFAULT_SOURCE_URL };

export function normalizeRoute(value) {
  if (typeof value !== "string" || value.length === 0) {
    throw new Error("Unsafe route: expected a non-empty string");
  }
  const pathname = /^[a-z][a-z\d+.-]*:\/\//i.test(value)
    ? new URL(value).pathname
    : value.split(/[?#]/, 1)[0];
  assertSafeRoutePath(pathname);
  const withLeadingSlash = pathname.startsWith("/") ? pathname : `/${pathname}`;
  const normalized = withLeadingSlash.replace(/\/+/g, "/");
  return normalized === "/" ? normalized : normalized.replace(/\/$/, "");
}

function assertSafeRoutePath(pathname) {
  if (pathname.includes("\\") || pathname.includes("\0")) {
    throw new Error(`Unsafe route path: ${pathname}`);
  }

  for (const segment of pathname.split("/")) {
    let decoded = segment;
    try {
      for (let pass = 0; pass < 4; pass += 1) {
        const next = decodeURIComponent(decoded);
        if (next === decoded) break;
        decoded = next;
      }
    } catch {
      throw new Error(`Unsafe route path: ${pathname}`);
    }
    if (
      decoded === "." ||
      decoded === ".." ||
      decoded.includes("/") ||
      decoded.includes("\\") ||
      decoded.includes("\0")
    ) {
      throw new Error(`Unsafe route path: ${pathname}`);
    }
  }
}

export async function discoverRoutes({
  sourceUrl = DEFAULT_SOURCE_URL,
  fetchImpl = fetch,
  fallbackRoutes = CORE_ROUTES,
} = {}) {
  const source = new URL(sourceUrl);
  const routes = new Set(["/", ...fallbackRoutes.map(normalizeRoute)]);
  const visitedSitemaps = new Set();
  const diagnostics = [];

  async function visitSitemap(sitemapUrl) {
    if (visitedSitemaps.has(sitemapUrl)) return;
    visitedSitemaps.add(sitemapUrl);

    try {
      const response = await fetchImpl(sitemapUrl, {
        headers: { "user-agent": "TreeOfLifeAuthorizedMirror/1.0" },
      });
      const finalUrl = validateDiscoveryResponseUrl({
        response,
        requestedUrl: sitemapUrl,
        source,
        diagnostics,
        type: "sitemap",
      });
      if (!finalUrl) return;
      if (!response.ok) {
        diagnostics.push({
          severity: "warning",
          url: sitemapUrl,
          status: response.status,
          message: `Sitemap returned HTTP ${response.status}`,
        });
        return;
      }

      const xml = await response.text();
      const locations = [
        ...xml.matchAll(/<loc\b[^>]*>([\s\S]*?)<\/loc>/gi),
      ].map(([, location]) => decodeXml(location.trim()));
      const isSitemapIndex = /<sitemapindex\b/i.test(xml);

      for (const location of locations) {
        try {
          const resolved = new URL(location, sitemapUrl);
          if (resolved.origin !== source.origin) continue;
          if (isSitemapIndex || resolved.pathname.endsWith(".xml")) {
            await visitSitemap(resolved.href);
          } else {
            routes.add(normalizeRoute(resolved.pathname));
          }
        } catch (error) {
          diagnostics.push({
            severity: "error",
            url: sitemapUrl,
            locator: location,
            message: `Invalid sitemap locator: ${error instanceof Error ? error.message : String(error)}`,
          });
        }
      }
    } catch (error) {
      diagnostics.push({
        severity: "warning",
        url: sitemapUrl,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  await visitSitemap(new URL("/sitemap.xml", source).href);
  const crawledRouteCount = await crawlSameOriginLinks({
    source,
    routes,
    fetchImpl,
    diagnostics,
  });
  if (crawledRouteCount === 0) {
    diagnostics.push({
      severity: "error",
      url: source.href,
      message: "Could not fetch any same-origin HTML route",
    });
  }

  return {
    routes: [...routes],
    diagnostics,
    sitemaps: [...visitedSitemaps],
  };
}

async function crawlSameOriginLinks({
  source,
  routes,
  fetchImpl,
  diagnostics,
}) {
  const pending = [...routes];
  const queued = new Set(pending);
  const visited = new Set();
  let fetchedHtmlRoutes = 0;

  while (pending.length > 0) {
    const route = pending.shift();
    if (visited.has(route)) continue;
    visited.add(route);

    let response;
    const requestedUrl = new URL(route, source);
    try {
      response = await fetchImpl(requestedUrl, {
        headers: { "user-agent": "TreeOfLifeAuthorizedMirror/1.0" },
      });
    } catch {
      continue;
    }
    const finalUrl = validateDiscoveryResponseUrl({
      response,
      requestedUrl: requestedUrl.href,
      source,
      diagnostics,
      type: "route",
    });
    if (!finalUrl) continue;
    if (!response.ok) continue;
    const contentType = response.headers.get("content-type") ?? "";
    if (!contentType.toLowerCase().includes("text/html")) continue;

    fetchedHtmlRoutes += 1;
    routes.add(route);
    const html = await response.text();
    for (const [, , href] of html.matchAll(
      /<a\b[^>]*\shref\s*=\s*(["'])([\s\S]*?)\1[^>]*>/gi,
    )) {
      let linked;
      try {
        linked = new URL(decodeHtmlAttribute(href), new URL(route, source));
      } catch {
        continue;
      }
      if (
        linked.origin !== source.origin ||
        !/^https?:$/.test(linked.protocol)
      ) {
        continue;
      }
      if (hasNonHtmlExtension(linked.pathname)) continue;

      let linkedRoute;
      try {
        linkedRoute = normalizeRoute(linked.pathname);
      } catch (error) {
        diagnostics.push({
          severity: "error",
          url: new URL(route, source).href,
          locator: href,
          message: `Invalid discovered route: ${error instanceof Error ? error.message : String(error)}`,
        });
        continue;
      }
      if (!queued.has(linkedRoute)) {
        queued.add(linkedRoute);
        pending.push(linkedRoute);
      }
    }
  }
  return fetchedHtmlRoutes;
}

function validateDiscoveryResponseUrl({
  response,
  requestedUrl,
  source,
  diagnostics,
  type,
}) {
  let finalUrl;
  try {
    finalUrl = new URL(response.url || requestedUrl);
  } catch (error) {
    diagnostics.push({
      severity: "error",
      url: requestedUrl,
      message: `Invalid final URL for ${type} discovery: ${error instanceof Error ? error.message : String(error)}`,
    });
    return null;
  }

  if (finalUrl.origin !== source.origin) {
    diagnostics.push({
      severity: "error",
      url: requestedUrl,
      finalUrl: finalUrl.href,
      message: `External redirect blocked for ${type} discovery: ${finalUrl.href}`,
    });
    return null;
  }

  return finalUrl;
}

function hasNonHtmlExtension(pathname) {
  const lastSegment = pathname.split("/").pop() ?? "";
  const extension = lastSegment
    .match(/\.([a-z0-9]{1,8})$/i)?.[1]
    ?.toLowerCase();
  return Boolean(extension && extension !== "html" && extension !== "htm");
}

function decodeHtmlAttribute(value) {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&#38;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function decodeXml(value) {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'");
}
