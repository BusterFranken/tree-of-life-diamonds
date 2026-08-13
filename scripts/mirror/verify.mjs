#!/usr/bin/env node

import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { createAccountHandler, createAccountRateLimiter } from "./account.mjs";
import { createDemoAccountAdapters } from "./demo-account.mjs";
import { createDemoTracrProvider } from "./tracr.mjs";
import { createMirrorServer } from "./serve.mjs";

const DEFAULT_MANIFEST = path.resolve("mirror/manifest.json");
const DEFAULT_SCREENSHOT_DIR = path.resolve(
  ".firecrawl/mirror-verification/screenshots",
);
const DEFAULT_VIEWPORT = { width: 1440, height: 1000 };
const DEFAULT_QUIET_PERIOD_MS = 750;
const DEFAULT_REQUEST_TIMEOUT_MS = 5_000;
const WEBFLOW_ASSET_HOSTS = new Set([
  "assets.website-files.com",
  "cdn.prod.website-files.com",
  "d3e54v103j8qbb.cloudfront.net",
  "global-uploads.webflow.com",
  "uploads-ssl.webflow.com",
]);

const CONTEXT_OPTIONS = {
  viewport: DEFAULT_VIEWPORT,
  screen: DEFAULT_VIEWPORT,
  deviceScaleFactor: 1,
  colorScheme: "light",
  locale: "en-US",
  timezoneId: "UTC",
  reducedMotion: "reduce",
  serviceWorkers: "block",
};

const SCREENSHOT_OPTIONS = {
  fullPage: true,
  animations: "disabled",
  caret: "hide",
  scale: "css",
};

function portablePath(filePath) {
  return filePath.split(path.sep).join("/");
}

function screenshotName(route) {
  const label =
    route === "/"
      ? "home"
      : route
          .slice(1)
          .replaceAll(/[^a-zA-Z0-9._-]+/g, "--")
          .slice(0, 96) || "route";
  const routeHash = createHash("sha256")
    .update(route)
    .digest("hex")
    .slice(0, 12);
  return `${label}--${routeHash}.png`;
}

function isHttpUrl(value) {
  try {
    const protocol = new URL(value).protocol;
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
}

function externalDependencyKey(value) {
  const url = new URL(value);
  return `${url.host}${url.pathname}${url.search}`;
}

function configuredFirstPartyHosts(manifest, additionalHosts) {
  const hosts = new Set(WEBFLOW_ASSET_HOSTS);
  hosts.add(new URL(manifest.source).hostname.toLowerCase());
  for (const host of manifest.firstPartyHosts ?? []) {
    hosts.add(String(host).toLowerCase());
  }
  for (const host of additionalHosts) {
    hosts.add(String(host).toLowerCase());
  }
  return hosts;
}

function isFirstPartyUrl(value, hosts) {
  if (!isHttpUrl(value)) return false;
  const hostname = new URL(value).hostname.toLowerCase();
  return (
    hosts.has(hostname) ||
    hostname === "website-files.com" ||
    hostname.endsWith(".website-files.com")
  );
}

function uniqueByUrl(values) {
  const seen = new Set();
  return values.filter((value) => {
    const key = `${value.kind ?? "request"}\0${value.url}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

async function listen(server, host, port) {
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => {
      server.off("error", reject);
      resolve();
    });
  });
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Mirror server did not expose a TCP port");
  }
  return `http://${host}:${address.port}`;
}

async function closeServer(server) {
  await new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
}

async function waitForRequestQuiescence({
  getActivity,
  quietPeriodMs,
  requestTimeoutMs,
}) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < requestTimeoutMs) {
    const activity = getActivity();
    if (
      activity.activeRequests === 0 &&
      Date.now() - activity.lastActivityAt >= quietPeriodMs
    ) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  const activity = getActivity();
  throw new Error(
    `Request audit did not settle within ${requestTimeoutMs}ms (${activity.activeRequests} active, ${activity.requestCount} observed)`,
  );
}

function validateManifest(manifest) {
  if (!manifest || typeof manifest !== "object") {
    throw new Error("Mirror manifest must be a JSON object");
  }
  if (!isHttpUrl(manifest.source)) {
    throw new Error("Mirror manifest source must be an HTTP(S) URL");
  }
  if (!Array.isArray(manifest.routes) || manifest.routes.length === 0) {
    throw new Error("Mirror manifest must contain at least one route");
  }
  for (const entry of manifest.routes) {
    if (
      typeof entry.route !== "string" ||
      !entry.route.startsWith("/") ||
      entry.route.startsWith("//")
    ) {
      throw new Error(`Invalid mirror route: ${String(entry.route)}`);
    }
  }
}

async function verifyRoute({
  browser,
  entry,
  firstPartyHosts,
  origin,
  outputPath,
  quietPeriodMs,
  requestTimeoutMs,
  routeEntries,
  screenshotDir,
}) {
  const context = await browser.newContext(CONTEXT_OPTIONS);
  const page = await context.newPage();
  const requests = [];
  const observations = new Map();
  const settledRequests = new WeakSet();
  let activeRequests = 0;
  let lastActivityAt = Date.now();
  const errors = [];

  const touchActivity = () => {
    lastActivityAt = Date.now();
  };

  page.on("request", (request) => {
    const requestUrl = request.url();
    const local =
      isHttpUrl(requestUrl) && new URL(requestUrl).origin === origin;
    const firstPartyLeak =
      !local && isFirstPartyUrl(requestUrl, firstPartyHosts);
    const external = !local && isHttpUrl(requestUrl);
    const childDocument =
      external &&
      request.resourceType() === "document" &&
      request.frame() !== page.mainFrame();
    const observation = {
      url: requestUrl,
      method: request.method(),
      resourceType: request.resourceType(),
      frame: request.frame() === page.mainFrame() ? "main" : "child",
      classification: local
        ? "local"
        : firstPartyLeak
          ? "first-party-leak"
          : external
            ? "third-party"
            : "browser-internal",
      status: null,
      failure: null,
      kind: childDocument ? "external-iframe" : undefined,
      declared: external && !firstPartyLeak ? false : undefined,
    };
    observations.set(request, observation);
    requests.push(observation);
    activeRequests += 1;
    touchActivity();
  });

  page.on("response", (response) => {
    const observation = observations.get(response.request());
    if (observation) {
      observation.status = response.status();
      if (isExpectedSignedOutAccountResponse(observation, origin)) {
        settleRequest(response.request());
      }
    }
    touchActivity();
  });

  function settleRequest(request) {
    if (settledRequests.has(request)) return;
    settledRequests.add(request);
    activeRequests = Math.max(0, activeRequests - 1);
    touchActivity();
  }

  const finishRequest = (request) => {
    const observation = observations.get(request);
    if (observation && observation.status === null) {
      observation.failure = request.failure()?.errorText ?? null;
    }
    settleRequest(request);
  };
  page.on("requestfinished", finishRequest);
  page.on("requestfailed", finishRequest);

  await page.route("**/*", async (route) => {
    const requestUrl = route.request().url();
    if (isHttpUrl(requestUrl) && new URL(requestUrl).origin === origin) {
      await route.continue();
      return;
    }
    await route.abort("blockedbyclient");
  });

  let response = null;
  let screenshot = null;
  try {
    try {
      response = await page.goto(new URL(entry.route, origin).href, {
        waitUntil: "load",
        timeout: requestTimeoutMs,
      });
    } catch (error) {
      errors.push(error instanceof Error ? error.message : String(error));
    }

    try {
      await waitForRequestQuiescence({
        getActivity: () => ({
          activeRequests,
          lastActivityAt,
          requestCount: requests.length,
        }),
        quietPeriodMs,
        requestTimeoutMs,
      });
    } catch (error) {
      errors.push(error instanceof Error ? error.message : String(error));
    }

    if (response?.status() === 200) {
      try {
        await Promise.race([
          page.evaluate(() => document.fonts.ready.then(() => undefined)),
          new Promise((resolve) => setTimeout(resolve, requestTimeoutMs)),
        ]);
        const screenshotPath = path.join(
          screenshotDir,
          screenshotName(entry.route),
        );
        const png = await page.screenshot(SCREENSHOT_OPTIONS);
        await writeFile(screenshotPath, png);
        screenshot = {
          path: portablePath(
            path.relative(path.dirname(outputPath), screenshotPath),
          ),
          sha256: createHash("sha256").update(png).digest("hex"),
          bytes: png.byteLength,
          width: png.readUInt32BE(16),
          height: png.readUInt32BE(20),
        };
        try {
          await waitForRequestQuiescence({
            getActivity: () => ({
              activeRequests,
              lastActivityAt,
              requestCount: requests.length,
            }),
            quietPeriodMs,
            requestTimeoutMs,
          });
        } catch (error) {
          errors.push(error instanceof Error ? error.message : String(error));
        }
      } catch (error) {
        errors.push(
          `Screenshot failed: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
  } finally {
    await context.close();
  }

  const finalRoute = response ? new URL(response.url()).pathname : entry.route;
  const declarationEntry = routeEntries.get(finalRoute) ?? entry;
  const declaredExternal = new Set(
    (declarationEntry.externalDependencies ?? [])
      .map((dependency) => dependency?.url)
      .filter(isHttpUrl)
      .map(externalDependencyKey),
  );
  for (const request of requests) {
    if (request.classification === "third-party") {
      request.declared = declaredExternal.has(
        externalDependencyKey(request.url),
      );
    }
  }

  const firstPartyLeaks = uniqueByUrl(
    requests
      .filter((request) => request.classification === "first-party-leak")
      .map(({ url, method, resourceType, frame }) => ({
        url,
        method,
        resourceType,
        frame,
      })),
  );
  const thirdPartyRequests = uniqueByUrl(
    requests
      .filter((request) => request.classification === "third-party")
      .map(({ url, method, resourceType, frame, kind, declared }) => ({
        url,
        method,
        resourceType,
        frame,
        kind: kind ?? "external-dependency",
        declared,
      })),
  );
  const badLocalRequests = uniqueByUrl(
    requests
      .filter(
        (request) =>
          request.classification === "local" &&
          !isExpectedSignedOutAccountResponse(request, origin) &&
          (request.failure !== null ||
            request.status === null ||
            request.status < 200 ||
            request.status >= 400),
      )
      .map(({ url, method, resourceType, status, failure }) => ({
        url,
        method,
        resourceType,
        status,
        failure,
      })),
  );
  const unsupportedLocalRuntimeRequests = [];
  const unreportedThirdPartyRequests = thirdPartyRequests.filter(
    (request) => !request.declared,
  );
  const status = response?.status() ?? null;
  const ok =
    status === 200 &&
    screenshot !== null &&
    errors.length === 0 &&
    firstPartyLeaks.length === 0 &&
    badLocalRequests.length === 0 &&
    unreportedThirdPartyRequests.length === 0;

  return {
    route: entry.route,
    target: new URL(entry.route, origin).href,
    status,
    ok,
    requests,
    firstPartyLeaks,
    badLocalRequests,
    unsupportedLocalRuntimeRequests,
    thirdPartyRequests,
    unreportedThirdPartyRequests,
    screenshot,
    errors,
  };
}

function isExpectedSignedOutAccountResponse(request, origin) {
  if (request.status !== 401) return false;
  try {
    const url = new URL(request.url);
    return (
      url.origin === origin &&
      ((request.method === "GET" && url.pathname === "/api/account/session") ||
        (request.method === "POST" &&
          url.pathname === "/api/account/refresh")) &&
      url.search === ""
    );
  } catch {
    return false;
  }
}

export async function verifyMirror({
  manifestPath = DEFAULT_MANIFEST,
  root,
  outputPath,
  screenshotDir = DEFAULT_SCREENSHOT_DIR,
  origin,
  host = "127.0.0.1",
  port = 0,
  firstPartyHosts = [],
  quietPeriodMs = DEFAULT_QUIET_PERIOD_MS,
  requestTimeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
  browser: providedBrowser,
} = {}) {
  const resolvedManifestPath = path.resolve(manifestPath);
  const resolvedRoot = path.resolve(
    root ?? path.join(path.dirname(resolvedManifestPath), "site"),
  );
  const resolvedOutputPath = path.resolve(
    outputPath ??
      path.join(path.dirname(resolvedManifestPath), "verification.json"),
  );
  const resolvedScreenshotDir = path.resolve(screenshotDir);
  const manifest = JSON.parse(await readFile(resolvedManifestPath, "utf8"));
  validateManifest(manifest);
  const hosts = configuredFirstPartyHosts(manifest, firstPartyHosts);
  let server = null;
  let browser = providedBrowser;
  let ownsBrowser = false;
  let localOrigin = origin ? new URL(origin).origin : null;

  await mkdir(path.dirname(resolvedOutputPath), { recursive: true });
  await mkdir(resolvedScreenshotDir, { recursive: true });

  try {
    if (!localOrigin) {
      const addressOrigin = `http://${host}:${port || 80}`;
      const accountHandler = createAccountHandler({
        ...createDemoAccountAdapters(),
        tracrProvider: createDemoTracrProvider(),
        origin: addressOrigin,
        rateLimiter: createAccountRateLimiter(),
      });
      server = await createMirrorServer({
        root: resolvedRoot,
        accountHandler,
      });
      localOrigin = await listen(server, host, port);
      if (new URL(addressOrigin).port !== new URL(localOrigin).port) {
        await closeServer(server);
        const boundAccountHandler = createAccountHandler({
          ...createDemoAccountAdapters(),
          tracrProvider: createDemoTracrProvider(),
          origin: localOrigin,
          rateLimiter: createAccountRateLimiter(),
        });
        server = await createMirrorServer({
          root: resolvedRoot,
          accountHandler: boundAccountHandler,
        });
        localOrigin = await listen(server, host, new URL(localOrigin).port);
      }
    }
    if (!browser) {
      browser = await chromium.launch({ headless: true });
      ownsBrowser = true;
    }

    const routes = [];
    const routeEntries = new Map(
      manifest.routes.map((entry) => [entry.route, entry]),
    );
    for (const entry of manifest.routes) {
      routes.push(
        await verifyRoute({
          browser,
          entry,
          firstPartyHosts: hosts,
          origin: localOrigin,
          outputPath: resolvedOutputPath,
          quietPeriodMs,
          requestTimeoutMs,
          routeEntries,
          screenshotDir: resolvedScreenshotDir,
        }),
      );
    }

    const summary = {
      routesExpected: manifest.routes.length,
      routesVerified: routes.filter((route) => route.ok).length,
      badRouteResponses: routes.filter((route) => route.status !== 200).length,
      badLocalRequests: routes.reduce(
        (total, route) => total + route.badLocalRequests.length,
        0,
      ),
      firstPartyLeaks: routes.reduce(
        (total, route) => total + route.firstPartyLeaks.length,
        0,
      ),
      unsupportedLocalRuntimeRequests: routes.reduce(
        (total, route) => total + route.unsupportedLocalRuntimeRequests.length,
        0,
      ),
      thirdPartyRequests: routes.reduce(
        (total, route) => total + route.thirdPartyRequests.length,
        0,
      ),
      unreportedThirdPartyRequests: routes.reduce(
        (total, route) => total + route.unreportedThirdPartyRequests.length,
        0,
      ),
      routeErrors: routes.reduce(
        (total, route) => total + route.errors.length,
        0,
      ),
    };
    const ok =
      manifest.complete === true &&
      summary.routesVerified === summary.routesExpected &&
      summary.badRouteResponses === 0 &&
      summary.badLocalRequests === 0 &&
      summary.firstPartyLeaks === 0 &&
      summary.unreportedThirdPartyRequests === 0 &&
      summary.routeErrors === 0;
    const unresolvedRuntimeRequests = (manifest.failures ?? []).map(
      (failure) => ({ route: failure.route ?? null, ...failure }),
    );
    const report = {
      version: 1,
      generatedAt: new Date().toISOString(),
      ok,
      source: manifest.source,
      manifestComplete: manifest.complete === true,
      runtimeBoundary: {
        status: manifest.complete === true ? "complete" : "incomplete",
        count: unresolvedRuntimeRequests.length,
        unresolvedRuntimeRequests,
      },
      localOrigin,
      capture: {
        context: CONTEXT_OPTIONS,
        screenshot: SCREENSHOT_OPTIONS,
        quietPeriodMs,
        requestTimeoutMs,
      },
      configuredFirstPartyHosts: [...hosts].sort(),
      summary,
      routes,
    };
    await writeFile(resolvedOutputPath, `${JSON.stringify(report, null, 2)}\n`);
    return report;
  } finally {
    if (ownsBrowser && browser) await browser.close();
    if (server) await closeServer(server);
  }
}

function parseCliOptions(argv) {
  const options = { firstPartyHosts: [] };
  const valueOptions = new Set([
    "--manifest",
    "--root",
    "--output",
    "--screenshots",
    "--origin",
    "--host",
    "--port",
    "--first-party-host",
    "--quiet-period",
    "--request-timeout",
  ]);
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (!valueOptions.has(argument)) {
      throw new Error(`Unknown argument: ${argument}`);
    }
    const value = argv[index + 1];
    if (!value) throw new Error(`Missing value for ${argument}`);
    index += 1;
    if (argument === "--manifest") options.manifestPath = value;
    if (argument === "--root") options.root = value;
    if (argument === "--output") options.outputPath = value;
    if (argument === "--screenshots") options.screenshotDir = value;
    if (argument === "--origin") options.origin = value;
    if (argument === "--host") options.host = value;
    if (argument === "--port") options.port = Number(value);
    if (argument === "--first-party-host") options.firstPartyHosts.push(value);
    if (argument === "--quiet-period") options.quietPeriodMs = Number(value);
    if (argument === "--request-timeout")
      options.requestTimeoutMs = Number(value);
  }
  for (const [label, value] of [
    ["port", options.port],
    ["quiet period", options.quietPeriodMs],
    ["request timeout", options.requestTimeoutMs],
  ]) {
    if (value !== undefined && (!Number.isInteger(value) || value < 0)) {
      throw new Error(`Invalid ${label}: ${value}`);
    }
  }
  if (options.port !== undefined && options.port > 65_535) {
    throw new Error(`Invalid port: ${options.port}`);
  }
  return options;
}

async function runCli() {
  const options = parseCliOptions(process.argv.slice(2));
  const report = await verifyMirror(options);
  const { summary } = report;
  console.log(
    `Verified ${summary.routesVerified}/${summary.routesExpected} routes; ` +
      `${summary.firstPartyLeaks} first-party leak(s), ` +
      `${summary.badLocalRequests} bad local request(s), and ` +
      `${summary.unreportedThirdPartyRequests} unreported third-party request(s).`,
  );
  if (!report.manifestComplete) {
    console.log(
      `Manifest incomplete: ${report.runtimeBoundary.count} unresolved runtime request(s).`,
    );
  }
  if (!report.ok) process.exitCode = 1;
}

const invokedPath = process.argv[1]
  ? pathToFileURL(path.resolve(process.argv[1])).href
  : null;
if (invokedPath === import.meta.url) {
  runCli().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
