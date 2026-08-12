import { expect, test, type Page, type Response } from "@playwright/test";
import { request as makeRequest, type Server } from "node:http";
import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

type CreateMirrorServer = (options?: { root?: string }) => Promise<Server>;

const mirrorRoot = path.resolve("mirror/site");
const mirrorManifest = JSON.parse(
  readFileSync(path.resolve("mirror/manifest.json"), "utf8"),
) as { source: string };
const explicitFirstPartyWebflowHosts = new Set([
  new URL(mirrorManifest.source).hostname,
  "assets.website-files.com",
  "cdn.prod.website-files.com",
  "d3e54v103j8qbb.cloudfront.net",
  "global-uploads.webflow.com",
  "uploads-ssl.webflow.com",
]);

let mirrorServer: Server;
let mirrorOrigin: string;

function isFirstPartyWebflowRequest(requestUrl: string): boolean {
  const hostname = new URL(requestUrl).hostname;
  return (
    explicitFirstPartyWebflowHosts.has(hostname) ||
    hostname === "website-files.com" ||
    hostname.endsWith(".website-files.com")
  );
}

async function waitForRequestQuiescence(
  page: Page,
  requestedUrls: string[],
): Promise<void> {
  const quietPeriodMs = 750;
  const timeoutMs = 3_000;
  const startedAt = Date.now();
  let lastRequestAt = startedAt;
  let requestCount = requestedUrls.length;

  while (Date.now() - startedAt < timeoutMs) {
    await page.waitForTimeout(50);
    if (requestedUrls.length !== requestCount) {
      requestCount = requestedUrls.length;
      lastRequestAt = Date.now();
    }
    if (Date.now() - lastRequestAt >= quietPeriodMs) {
      return;
    }
  }

  throw new Error(
    `Mirror request audit did not settle within ${timeoutMs}ms (${requestCount} requests observed)`,
  );
}

async function auditPageRequests(
  page: Page,
  target: string,
): Promise<{
  response: Response | null;
  requestedUrls: string[];
  firstPartyRequests: string[];
  thirdPartyRequests: string[];
}> {
  const requestedUrls: string[] = [];
  page.on("request", (request) => requestedUrls.push(request.url()));
  await page.route("**/*", async (route) => {
    const requestUrl = new URL(route.request().url());
    if (requestUrl.origin === mirrorOrigin) {
      await route.continue();
      return;
    }
    await route.abort();
  });

  const response = await page.goto(target, { waitUntil: "load" });
  await waitForRequestQuiescence(page, requestedUrls);
  const firstPartyRequests = requestedUrls.filter(isFirstPartyWebflowRequest);
  const thirdPartyRequests = requestedUrls.filter((url) => {
    const requestUrl = new URL(url);
    return (
      requestUrl.origin !== mirrorOrigin &&
      !isFirstPartyWebflowRequest(requestUrl.href)
    );
  });

  return {
    response,
    requestedUrls,
    firstPartyRequests,
    thirdPartyRequests,
  };
}

async function listen(server: Server): Promise<string> {
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });

  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Mirror server did not expose a TCP port");
  }

  return `http://127.0.0.1:${address.port}`;
}

async function close(server: Server): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
}

async function rawRequest(
  requestPath: string,
  method = "GET",
): Promise<{
  status: number;
  body: Buffer;
  location: string | null;
  contentLength: string | null;
  allow: string | null;
}> {
  const url = new URL(mirrorOrigin);

  return new Promise((resolve, reject) => {
    const outgoing = makeRequest(
      {
        hostname: url.hostname,
        port: url.port,
        path: requestPath,
        method,
      },
      (response) => {
        const chunks: Buffer[] = [];
        response.on("data", (chunk: Buffer) => chunks.push(chunk));
        response.on("end", () => {
          resolve({
            status: response.statusCode ?? 0,
            body: Buffer.concat(chunks),
            location: response.headers.location ?? null,
            contentLength: response.headers["content-length"] ?? null,
            allow: response.headers.allow ?? null,
          });
        });
      },
    );
    outgoing.on("error", reject);
    outgoing.end();
  });
}

test.beforeAll(async () => {
  const moduleUrl = pathToFileURL(
    path.resolve("scripts/mirror/serve.mjs"),
  ).href;
  const serverModule = (await import(moduleUrl)) as {
    createMirrorServer: CreateMirrorServer;
  };
  mirrorServer = await serverModule.createMirrorServer({ root: mirrorRoot });
  mirrorOrigin = await listen(mirrorServer);
});

test.afterAll(async () => {
  if (mirrorServer) {
    await close(mirrorServer);
  }
});

for (const routeCase of [
  { label: "home", route: "/", file: "index.html" },
  { label: "4Cs", route: "/4cs", file: "4cs/index.html" },
  { label: "editorial", route: "/about", file: "about/index.html" },
  {
    label: "product",
    route: "/product/K75400046",
    file: "product/K75400046/index.html",
  },
]) {
  test(`serves the captured ${routeCase.label} route bytes as HTML`, async () => {
    const expected = await readFile(path.join(mirrorRoot, routeCase.file));
    const response = await fetch(`${mirrorOrigin}${routeCase.route}`);
    const actual = Buffer.from(await response.arrayBuffer());

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe(
      "text/html; charset=utf-8",
    );
    expect(response.headers.get("content-length")).toBe(
      String(expected.byteLength),
    );
    expect(actual.equals(expected)).toBe(true);
  });
}

for (const assetCase of [
  {
    file: "assets/82651a111e307f564ee98a599a869faa92ce0c9c63a89e049a707011884ee568.css",
    contentType: "text/css; charset=utf-8",
  },
  {
    file: "assets/ff9cbafae8345dbfa7619e2ba18a955e1a6243388695e0554f83cd36037af21c.svg",
    contentType: "image/svg+xml",
  },
]) {
  test(`serves ${path.extname(assetCase.file)} asset bytes with the correct MIME type`, async () => {
    const expected = await readFile(path.join(mirrorRoot, assetCase.file));
    const response = await fetch(`${mirrorOrigin}/${assetCase.file}`);
    const actual = Buffer.from(await response.arrayBuffer());

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe(assetCase.contentType);
    expect(response.headers.get("content-length")).toBe(
      String(expected.byteLength),
    );
    expect(actual.equals(expected)).toBe(true);
  });
}

test("returns 404 for missing files instead of falling back to a captured page", async () => {
  const response = await fetch(`${mirrorOrigin}/not-a-captured-route`);

  expect(response.status).toBe(404);
  expect(await response.text()).toBe("Not found\n");
});

for (const route of ["/checkout", "/checkout/", "/checkout/index.html"]) {
  test(`redirects GET and HEAD ${route} without serving captured checkout bytes`, async () => {
    for (const suffix of ["", "?campaign=mirror-review"]) {
      for (const method of ["GET", "HEAD"]) {
        const response = await fetch(`${mirrorOrigin}${route}${suffix}`, {
          method,
          redirect: "manual",
        });

        expect(response.status).toBe(302);
        expect(response.headers.get("location")).toBe("/request-for-quotation");
        expect(response.headers.get("content-length")).toBe("0");
        expect(await response.arrayBuffer()).toHaveProperty("byteLength", 0);
      }
    }
  });
}

for (const route of [
  "/request-for-quotation/",
  "/request-for-quotation/index.html",
]) {
  test(`redirects GET and HEAD ${route} to the canonical quotation URL`, async () => {
    for (const suffix of ["", "?campaign=mirror-review"]) {
      for (const method of ["GET", "HEAD"]) {
        const response = await fetch(`${mirrorOrigin}${route}${suffix}`, {
          method,
          redirect: "manual",
        });

        expect(response.status).toBe(302);
        expect(response.headers.get("location")).toBe("/request-for-quotation");
        expect(response.headers.get("content-length")).toBe("0");
        expect(await response.arrayBuffer()).toHaveProperty("byteLength", 0);
      }
    }
  });
}

for (const route of [
  "/checkout//",
  "/checkout///index.html",
  "/checkout/%2findex.html",
  "/checkout/%252F/index.html",
  "/request-for-quotation//",
  "/request-for-quotation///index.html",
  "/request-for-quotation/%2Findex.html",
  "/request-for-quotation/%252f/index.html",
]) {
  test(`canonicalizes semantic alias ${route} before static resolution`, async () => {
    for (const method of ["GET", "HEAD"]) {
      const response = await rawRequest(
        `${route}?campaign=hostile-alias-review`,
        method,
      );

      expect(response.status).toBe(302);
      expect(response.location).toBe("/request-for-quotation");
      expect(response.contentLength).toBe("0");
      expect(response.body.byteLength).toBe(0);
    }
  });
}

for (const route of [
  "/Checkout",
  "/CHECKOUT/",
  "/cHeCkOuT/InDeX.HtMl",
  "/ChEcKoUt//%2FInDeX.HtMl",
  "/Request-For-Quotation",
  "/REQUEST-FOR-QUOTATION/",
  "/rEqUeSt-FoR-qUoTaTiOn/InDeX.HtMl",
  "/ReQuEsT-FoR-QuOtAtIoN/%252F/InDeX.HtMl",
]) {
  test(`canonicalizes case-insensitive semantic alias ${route} before static resolution`, async () => {
    for (const method of ["GET", "HEAD"]) {
      const response = await rawRequest(
        `${route}?campaign=case-alias-review`,
        method,
      );

      expect(response.status).toBe(302);
      expect(response.location).toBe("/request-for-quotation");
      expect(response.contentLength).toBe("0");
      expect(response.body.byteLength).toBe(0);
    }
  });
}

for (const route of [
  "/checkout/%5cindex.html",
  "/checkout/%255C/index.html",
  "/request-for-quotation/%5Cindex.html",
  "/request-for-quotation/%255c/index.html",
]) {
  test(`rejects encoded backslash alias ${route}`, async () => {
    for (const method of ["GET", "HEAD"]) {
      const response = await rawRequest(route, method);

      expect(response.status).toBe(404);
      expect(response.location).toBeNull();
      expect(response.contentLength).toBe("10");
      expect(response.body.toString("utf8")).toBe(
        method === "GET" ? "Not found\n" : "",
      );
    }
  });
}

test("does not redirect write methods on normalized static aliases", async () => {
  for (const route of [
    "/checkout//index.html",
    "/request-for-quotation/%2Findex.html",
    "/ChEcKoUt//%2FInDeX.HtMl",
    "/ReQuEsT-FoR-QuOtAtIoN/%252F/InDeX.HtMl",
  ]) {
    const response = await rawRequest(route, "POST");

    expect(response.status).toBe(405);
    expect(response.location).toBeNull();
    expect(response.allow).toBe("GET, HEAD");
    expect(response.body.toString("utf8")).toBe("Method not allowed\n");
  }
});

test("method-gates an unconfigured quotation route before reporting unavailable delivery", async () => {
  const unsupported = await fetch(`${mirrorOrigin}/api/quotation`, {
    method: "PUT",
  });

  expect(unsupported.status).toBe(405);
  expect(unsupported.headers.get("allow")).toBe("POST");
  expect(await unsupported.json()).toEqual({
    ok: false,
    code: "method-not-allowed",
  });

  const unavailable = await fetch(`${mirrorOrigin}/api/quotation`, {
    method: "POST",
  });
  expect(unavailable.status).toBe(503);
  expect(await unavailable.json()).toEqual({
    ok: false,
    code: "service-unavailable",
  });
});

for (const traversalPath of [
  "/../package.json",
  "/%2e%2e/package.json",
  "/%252e%252e/package.json",
  "/assets/%2e%2e/%2e%2e/package.json",
]) {
  test(`rejects traversal path ${traversalPath}`, async () => {
    const response = await rawRequest(traversalPath);

    expect(response.status).toBe(404);
    expect(response.body.toString("utf8")).toBe("Not found\n");
  });
}

test("keeps query and fragment navigation local without requesting first-party Webflow hosts", async ({
  page,
}) => {
  const target = `${mirrorOrigin}/4cs?campaign=mirror#cut`;
  const audit = await auditPageRequests(page, target);

  expect(audit.response?.status()).toBe(200);
  expect(page.url()).toBe(target);
  expect(audit.firstPartyRequests).toEqual([]);
});

test("classifies every authorized Webflow host while leaving a true third-party iframe external", () => {
  expect(
    [
      mirrorManifest.source,
      "https://cdn.prod.website-files.com/asset.css",
      "https://d3e54v103j8qbb.cloudfront.net/asset.svg",
      "https://global-uploads.webflow.com/asset.png",
      "https://uploads-ssl.webflow.com/asset.jpg",
      "https://assets-global.website-files.com/asset.js",
      "https://players.brightcove.net/1799386198001/default_default/index.html",
      "https://assets-global.website-files.com.example.test/asset.js",
    ].map(isFirstPartyWebflowRequest),
  ).toEqual([true, true, true, true, true, true, false, false]);
});

test("captures a delayed first-party request and reports a true third-party iframe separately", async ({
  page,
}) => {
  const delayedFirstPartyUrl =
    "https://assets-global.website-files.com/delayed-audit.svg";
  const thirdPartyIframeUrl =
    "https://players.brightcove.net/1799386198001/default_default/index.html?videoId=audit";
  await page.addInitScript(
    ({ firstPartyUrl, iframeUrl }) => {
      if (window.top !== window) {
        return;
      }
      window.setTimeout(() => {
        void window.fetch(firstPartyUrl).catch(() => undefined);
        const iframe = document.createElement("iframe");
        iframe.src = iframeUrl;
        document.documentElement.append(iframe);
      }, 500);
    },
    {
      firstPartyUrl: delayedFirstPartyUrl,
      iframeUrl: thirdPartyIframeUrl,
    },
  );

  const audit = await auditPageRequests(page, `${mirrorOrigin}/about`);

  expect(audit.firstPartyRequests).toContain(delayedFirstPartyUrl);
  expect(audit.thirdPartyRequests).toContain(thirdPartyIframeUrl);
});
