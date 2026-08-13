import { expect, test, type Browser } from "@playwright/test";
import { spawn } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

interface ExternalDependency {
  type: string;
  url: string;
}

interface ManifestFailure {
  type: string;
  route?: string;
  url: string;
  parent: string;
  message: string;
  offset: number;
}

interface VerificationFixture {
  directory: string;
  manifestPath: string;
  outputPath: string;
  root: string;
  screenshotDir: string;
}

interface RequestFinding {
  url: string;
  kind?: string;
  declared?: boolean;
}

interface VerificationRoute {
  route: string;
  status: number | null;
  ok: boolean;
  requests: RequestFinding[];
  firstPartyLeaks: RequestFinding[];
  badLocalRequests: RequestFinding[];
  unsupportedLocalRuntimeRequests: RequestFinding[];
  thirdPartyRequests: RequestFinding[];
  screenshot: { path: string; sha256: string; bytes: number };
}

interface VerificationReport {
  ok: boolean;
  summary: {
    routesExpected: number;
    routesVerified: number;
    badRouteResponses: number;
    firstPartyLeaks: number;
    unsupportedLocalRuntimeRequests: number;
    unreportedThirdPartyRequests: number;
  };
  runtimeBoundary: {
    status: "complete" | "incomplete";
    count: number;
    unresolvedRuntimeRequests: Array<
      Omit<ManifestFailure, "route"> & { route: string | null }
    >;
  };
  routes: VerificationRoute[];
}

type VerifyMirror = (options: {
  browser: Browser;
  manifestPath: string;
  outputPath: string;
  root: string;
  screenshotDir: string;
  quietPeriodMs: number;
  requestTimeoutMs: number;
}) => Promise<VerificationReport>;

const fixtures: string[] = [];
let verifyMirror: VerifyMirror;

async function createFixture({
  complete = true,
  failures = [],
  html,
  externalDependencies = [],
}: {
  complete?: boolean;
  failures?: ManifestFailure[];
  html: string;
  externalDependencies?: ExternalDependency[];
}): Promise<VerificationFixture> {
  const directory = await mkdtemp(path.join(tmpdir(), "mirror-verify-"));
  fixtures.push(directory);
  const root = path.join(directory, "site");
  const manifestPath = path.join(directory, "manifest.json");
  const outputPath = path.join(directory, "verification.json");
  const screenshotDir = path.join(directory, "screenshots");
  await mkdir(path.join(root, "assets"), { recursive: true });
  await writeFile(path.join(root, "index.html"), html);
  await writeFile(
    path.join(root, "assets", "local.css"),
    "html { background: rgb(250, 250, 250); }\n",
  );
  await writeFile(
    manifestPath,
    `${JSON.stringify(
      {
        version: 1,
        source: "https://mirror-source.example/",
        complete,
        routes: [
          {
            route: "/",
            html: "index.html",
            assets: [],
            externalDependencies,
          },
        ],
        failures,
      },
      null,
      2,
    )}\n`,
  );
  return { directory, manifestPath, outputPath, root, screenshotDir };
}

async function runFixtureCli(fixture: VerificationFixture): Promise<{
  exitCode: number | null;
  stderr: string;
  stdout: string;
}> {
  const child = spawn(
    process.execPath,
    [
      path.resolve("scripts/mirror/verify.mjs"),
      "--manifest",
      fixture.manifestPath,
      "--root",
      fixture.root,
      "--output",
      fixture.outputPath,
      "--screenshots",
      fixture.screenshotDir,
      "--quiet-period",
      "100",
      "--request-timeout",
      "1000",
    ],
    { stdio: ["ignore", "pipe", "pipe"] },
  );
  let stdout = "";
  let stderr = "";
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => {
    stdout += chunk;
  });
  child.stderr.on("data", (chunk: string) => {
    stderr += chunk;
  });
  const exitCode = await new Promise<number | null>((resolve, reject) => {
    child.once("error", reject);
    child.once("close", resolve);
  });
  return { exitCode, stderr, stdout };
}

async function runFixture(browser: Browser, fixture: VerificationFixture) {
  return verifyMirror({
    browser,
    manifestPath: fixture.manifestPath,
    outputPath: fixture.outputPath,
    root: fixture.root,
    screenshotDir: fixture.screenshotDir,
    quietPeriodMs: 100,
    requestTimeoutMs: 1_000,
  });
}

test.afterAll(async () => {
  await Promise.all(
    fixtures.map((directory) =>
      rm(directory, { recursive: true, force: true }),
    ),
  );
});

test.beforeAll(async () => {
  const moduleUrl = pathToFileURL(
    path.resolve("scripts/mirror/verify.mjs"),
  ).href;
  const verifierModule = (await import(moduleUrl)) as {
    verifyMirror: VerifyMirror;
  };
  verifyMirror = verifierModule.verifyMirror;
});

test("verifies a manifest route and records its local requests and screenshot", async ({
  browser,
}) => {
  const fixture = await createFixture({
    html: `<!doctype html>
      <html><head><link rel="stylesheet" href="/assets/local.css"></head>
      <body><h1>Local mirror</h1></body></html>`,
  });

  const report = await runFixture(browser, fixture);
  const persisted = JSON.parse(await readFile(fixture.outputPath, "utf8"));
  const route = report.routes[0];
  const screenshotPath = path.resolve(
    path.dirname(fixture.outputPath),
    route.screenshot.path,
  );

  expect(report.ok).toBe(true);
  expect(report.summary).toMatchObject({
    routesExpected: 1,
    routesVerified: 1,
    badRouteResponses: 0,
    firstPartyLeaks: 0,
    unreportedThirdPartyRequests: 0,
  });
  expect(route).toMatchObject({ route: "/", status: 200, ok: true });
  expect(
    route.requests.map((request) => new URL(request.url).pathname),
  ).toEqual(expect.arrayContaining(["/", "/assets/local.css"]));
  expect(route.screenshot).toMatchObject({
    sha256: expect.stringMatching(/^[a-f0-9]{64}$/),
    bytes: expect.any(Number),
  });
  expect((await readFile(screenshotPath)).byteLength).toBeGreaterThan(0);
  expect(persisted).toEqual(report);
});

test("verifies the installed shared account session probe with the deterministic local account boundary", async ({
  browser,
}) => {
  // Starting verification without the same local account handler as the shipped demo server makes every shared nav probe a false 503.
  const fixture = await createFixture({
    html: `<!doctype html><html><body><script>
      fetch("/api/account/session", { credentials: "same-origin" })
        .then((response) => response.status === 401
          ? fetch("/api/account/refresh", {
              method: "POST",
              credentials: "same-origin",
              headers: { "content-type": "application/json" },
              body: "{}",
            })
          : response)
        .catch(() => undefined);
    </script></body></html>`,
  });

  const report = await runFixture(browser, fixture);

  expect(report.routes[0].badLocalRequests).toEqual([]);
  expect(report.routes[0]).toMatchObject({
    status: 200,
    firstPartyLeaks: [],
    thirdPartyRequests: [],
    errors: [],
  });
  expect(report.summary.routesVerified).toBe(1);
});

test("rejects near-miss anonymous account responses instead of broadening the verifier exception", async ({
  browser,
}) => {
  // Guards against hiding broken account methods, paths, queries, or non-401 responses behind the anonymous probe allowance.
  const fixture = await createFixture({
    html: `<!doctype html><html><body><script>
      for (const [path, options] of [
        ["/api/account/session?probe=1", {}],
        ["/api/account/session", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }],
        ["/api/account/sessions", {}],
        ["/api/account/refresh?probe=1", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }],
        ["/api/account/refresh", {}],
      ]) fetch(path, options).catch(() => undefined);
    </script></body></html>`,
  });

  const report = await runFixture(browser, fixture);

  expect(report.routes[0].badLocalRequests).toHaveLength(5);
  expect(report.summary.routesVerified).toBe(0);
});

test("fails when a page requests the configured first-party source host", async ({
  browser,
}) => {
  const leakedUrl = "https://mirror-source.example/leaked-image.png";
  const fixture = await createFixture({
    html: `<!doctype html><html><body><img src="${leakedUrl}"></body></html>`,
  });

  const report = await runFixture(browser, fixture);

  expect(report.ok).toBe(false);
  expect(report.summary.firstPartyLeaks).toBe(1);
  expect(report.routes[0].firstPartyLeaks).toEqual([
    expect.objectContaining({ url: leakedUrl }),
  ]);
  expect(report.routes[0].thirdPartyRequests).toEqual([]);
});

test("requires an observed third-party iframe request to be declared and reported", async ({
  browser,
}) => {
  const iframeUrl = "https://embed.example.test/video?id=fixture";
  const undeclared = await createFixture({
    html: `<!doctype html><html><body><iframe src="${iframeUrl}"></iframe></body></html>`,
  });

  const failedReport = await runFixture(browser, undeclared);

  expect(failedReport.ok).toBe(false);
  expect(failedReport.summary.unreportedThirdPartyRequests).toBe(1);
  expect(failedReport.routes[0].thirdPartyRequests).toEqual([
    expect.objectContaining({
      url: iframeUrl,
      kind: "external-iframe",
      declared: false,
    }),
  ]);

  const declared = await createFixture({
    html: `<!doctype html><html><body><iframe src="${iframeUrl}"></iframe></body></html>`,
    externalDependencies: [{ type: "iframe", url: iframeUrl }],
  });
  const passingReport = await runFixture(browser, declared);

  expect(passingReport.ok).toBe(true);
  expect(passingReport.summary.unreportedThirdPartyRequests).toBe(0);
  expect(passingReport.routes[0].thirdPartyRequests).toEqual([
    expect.objectContaining({
      url: iframeUrl,
      kind: "external-iframe",
      declared: true,
    }),
  ]);
});

test("fails any exact Webflow CSRF bootstrap that escapes the local adapter", async ({
  browser,
}) => {
  // Special-casing this escaped write as an accepted diagnostic would let the installed mirror retain a commerce network dependency.
  const fixture = await createFixture({
    html: `<!doctype html><html><body><script>
      window.fetch("/.wf_graphql/csrf", { method: "POST" }).catch(() => undefined);
    </script></body></html>`,
  });

  const report = await runFixture(browser, fixture);

  expect(report.ok).toBe(false);
  expect(report.summary.unsupportedLocalRuntimeRequests).toBe(0);
  expect(report.routes[0].unsupportedLocalRuntimeRequests).toEqual([]);
  expect(report.routes[0].badLocalRequests).toEqual([
    expect.objectContaining({
      url: expect.stringMatching(/\/\.wf_graphql\/csrf$/),
      status: 405,
    }),
  ]);

  const otherPost = await createFixture({
    html: `<!doctype html><html><body><script>
      window.fetch("/another-endpoint", { method: "POST" }).catch(() => undefined);
    </script></body></html>`,
  });
  const otherReport = await runFixture(browser, otherPost);

  expect(otherReport.ok).toBe(false);
  expect(otherReport.routes[0].unsupportedLocalRuntimeRequests).toEqual([]);
  expect(otherReport.routes[0].badLocalRequests).toEqual([
    expect.objectContaining({
      url: expect.stringMatching(/\/another-endpoint$/),
      status: 405,
    }),
  ]);
});

test("audits redirect responses against the final local route declarations", async ({
  browser,
}) => {
  // Using the requested checkout route's dependency list for its quotation redirect creates a false undeclared-third-party failure.
  const stylesheetUrl =
    "https://cdn.example.test/quotation-only-stylesheet.css";
  const fixture = await createFixture({
    html: "<!doctype html><html><body>Unused checkout fixture</body></html>",
  });
  await mkdir(path.join(fixture.root, "request-for-quotation"), {
    recursive: true,
  });
  await writeFile(
    path.join(fixture.root, "request-for-quotation/index.html"),
    `<!doctype html><html><head><link rel="stylesheet" href="${stylesheetUrl}"></head><body>Quotation</body></html>`,
  );
  const manifest = JSON.parse(await readFile(fixture.manifestPath, "utf8"));
  manifest.routes = [
    {
      route: "/checkout",
      html: "index.html",
      assets: [],
      externalDependencies: [],
    },
    {
      route: "/request-for-quotation",
      html: "request-for-quotation/index.html",
      assets: [],
      externalDependencies: [{ type: "link:href", url: stylesheetUrl }],
    },
  ];
  await writeFile(
    fixture.manifestPath,
    `${JSON.stringify(manifest, null, 2)}\n`,
  );

  const report = await runFixture(browser, fixture);
  const checkout = report.routes.find((route) => route.route === "/checkout");

  expect(checkout).toMatchObject({ status: 200, ok: true });
  expect(checkout?.thirdPartyRequests).toEqual([
    expect.objectContaining({ url: stylesheetUrl, declared: true }),
  ]);
  expect(report.summary.unreportedThirdPartyRequests).toBe(0);
});

test("matches an HTTPS manifest declaration to protocol-relative markup loaded over local HTTP", async ({
  browser,
}) => {
  const dependencyUrl =
    "https://cdn.example.test/protocol-relative-fixture.css";
  const fixture = await createFixture({
    html: `<!doctype html><html><head>
      <link rel="stylesheet" href="//cdn.example.test/protocol-relative-fixture.css">
    </head><body></body></html>`,
    externalDependencies: [{ type: "link:href", url: dependencyUrl }],
  });

  const report = await runFixture(browser, fixture);

  expect(report.ok).toBe(true);
  expect(report.routes[0].thirdPartyRequests).toEqual([
    expect.objectContaining({
      url: "http://cdn.example.test/protocol-relative-fixture.css",
      declared: true,
    }),
  ]);
});

test("reports an incomplete manifest as a structured runtime boundary and exits nonzero", async () => {
  const runtimeFailures: ManifestFailure[] = [
    {
      type: "javascript",
      route: "/",
      url: "https://cdn.prod.website-files.com/site/runtime.js",
      parent: "https://cdn.prod.website-files.com/site/runtime.js",
      message: "Unresolved request sink at offset 17",
      offset: 17,
    },
    {
      type: "javascript",
      url: "https://cdn.prod.website-files.com/site/runtime.js",
      parent: "https://cdn.prod.website-files.com/site/runtime.js",
      message: "Unresolved request sink at offset 29",
      offset: 29,
    },
  ];
  const fixture = await createFixture({
    complete: false,
    failures: runtimeFailures,
    html: "<!doctype html><html><body>Incomplete fixture</body></html>",
  });

  const cli = await runFixtureCli(fixture);
  const report = JSON.parse(
    await readFile(fixture.outputPath, "utf8"),
  ) as VerificationReport;

  expect(cli.exitCode).toBe(1);
  expect(cli.stdout).toContain(
    "Manifest incomplete: 2 unresolved runtime request(s).",
  );
  expect(report.ok).toBe(false);
  expect(report.runtimeBoundary).toEqual({
    status: "incomplete",
    count: 2,
    unresolvedRuntimeRequests: [
      {
        route: "/",
        type: "javascript",
        url: "https://cdn.prod.website-files.com/site/runtime.js",
        parent: "https://cdn.prod.website-files.com/site/runtime.js",
        message: "Unresolved request sink at offset 17",
        offset: 17,
      },
      {
        route: null,
        type: "javascript",
        url: "https://cdn.prod.website-files.com/site/runtime.js",
        parent: "https://cdn.prod.website-files.com/site/runtime.js",
        message: "Unresolved request sink at offset 29",
        offset: 29,
      },
    ],
  });
});
