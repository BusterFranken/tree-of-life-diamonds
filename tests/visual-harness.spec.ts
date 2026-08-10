import { createServer } from "node:http";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { pathToFileURL } from "node:url";
import { expect, test } from "@playwright/test";

const execFileAsync = promisify(execFile);

const homeRestCase = {
  id: "home-desktop-rest",
  route: "/stable",
  viewport: "desktop" as const,
  state: "rest" as const,
};

const intentionallyDifferentFixtureCase = {
  id: "home-desktop-rest-different",
  route: "/different",
  viewport: "desktop" as const,
  state: "rest" as const,
};

const unavailableSourceCase = {
  id: "home-desktop-source-unavailable",
  route: "/source-failure",
  viewport: "desktop" as const,
  state: "rest" as const,
};

const missingLocalControlCase = {
  id: "home-desktop-menu-open-local-missing",
  route: "/missing-local-menu",
  viewport: "desktop" as const,
  state: "menu-open" as const,
};

let source: FixtureServer;
let local: FixtureServer;

test.beforeAll(async () => {
  source = await startFixtureServer("source");
  local = await startFixtureServer("local");
});

test.afterAll(async () => {
  await Promise.all([source.close(), local.close()]);
});

test("visual harness waits for fonts and captures source and local with identical context settings", async () => {
  const result = await runHarness({
    cases: [homeRestCase],
    sourceBase: source.url,
    localBase: local.url,
    outputRoot: await outputRoot(),
  });

  expect(result.exitCode).toBe(0);
  expect(result.cases[0]).toMatchObject({
    status: "passed",
    capture: {
      deviceScaleFactor: 1,
      colorScheme: "light",
      locale: "en-US",
      timezoneId: "UTC",
      reducedMotion: "reduce",
      animations: "disabled",
      fontsReady: true,
      scale: "css",
    },
  });
});

test("visual harness exits nonzero and writes an inspectable diff for an unmasked mismatch", async () => {
  const result = await runHarness({
    cases: [intentionallyDifferentFixtureCase],
    sourceBase: source.url,
    localBase: local.url,
    outputRoot: await outputRoot(),
  });

  expect(result.exitCode).toBe(1);
  expect(result.cases[0]).toMatchObject({
    status: "failed",
    diff: { mismatchPixels: expect.any(Number) },
    artifacts: { diff: expect.stringMatching(/\.png$/) },
  });
  expect(result.cases[0].diff.mismatchPixels).toBeGreaterThan(0);
});

test("visual harness records an unavailable source as an explicit skipped case", async () => {
  const result = await runHarness({
    cases: [homeRestCase],
    sourceBase: "http://127.0.0.1:9",
    localBase: local.url,
    outputRoot: await outputRoot(),
  });

  expect(result.exitCode).toBe(0);
  expect(result.cases[0]).toMatchObject({
    status: "skipped",
    reason: expect.stringMatching(/source/i),
  });
});

test("visual harness records an HTTP source failure as an explicit skipped case", async () => {
  const result = await runHarness({
    cases: [unavailableSourceCase],
    sourceBase: source.url,
    localBase: local.url,
    outputRoot: await outputRoot(),
  });

  expect(result.exitCode).toBe(0);
  expect(result.cases[0]).toMatchObject({
    status: "skipped",
    reason: expect.stringMatching(/source.*503/i),
  });
});

test("visual harness fails when the local state driver cannot expose a required control", async () => {
  const result = await runHarness({
    cases: [missingLocalControlCase],
    sourceBase: source.url,
    localBase: local.url,
    outputRoot: await outputRoot(),
  });

  expect(result.exitCode).toBe(1);
  expect(result.cases[0]).toMatchObject({
    status: "error",
    reason: expect.stringMatching(/local state driver failed/i),
  });
});

async function outputRoot() {
  return mkdtemp(path.join(tmpdir(), "tree-of-life-visual-harness-"));
}

async function runHarness(options: Record<string, unknown>) {
  const runner = pathToFileURL(
    path.resolve(process.cwd(), "scripts/visual/run.mjs"),
  ).href;
  const program = `import { runVisualHarness } from ${JSON.stringify(runner)};\nconst report = await runVisualHarness(${JSON.stringify(options)});\nconsole.log(JSON.stringify(report));`;
  const { stdout } = await execFileAsync(process.execPath, [
    "--input-type=module",
    "--eval",
    program,
  ]);
  return JSON.parse(stdout) as {
    exitCode: number;
    cases: Array<{
      status: string;
      reason?: string;
      capture: Record<string, unknown>;
      artifacts: { diff: string };
      diff: { mismatchPixels: number };
    }>;
  };
}

async function startFixtureServer(
  kind: "source" | "local",
): Promise<FixtureServer> {
  const server = createServer((request, response) => {
    const isDifferent = request.url === "/different" && kind === "local";
    const isSourceFailure =
      request.url === "/source-failure" && kind === "source";
    response.writeHead(isSourceFailure ? 503 : 200, {
      "content-type": "text/html",
    });
    const sourceOnlyMenu =
      request.url === "/missing-local-menu" && kind === "source";
    response.end(`<!doctype html><html><head><style>
      html,body{margin:0;background:${isDifferent ? "#000" : "#fff"};color:#111;font:16px Arial,sans-serif}
      main{width:100%;height:1200px;padding:24px;box-sizing:border-box}
    </style></head><body>${sourceOnlyMenu ? '<button aria-label="menu">Menu</button>' : ""}<main>Visual harness fixture</main></body></html>`);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Fixture server did not bind to a TCP port.");
  }
  return {
    url: `http://127.0.0.1:${address.port}`,
    close: () =>
      new Promise((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      ),
  };
}

interface FixtureServer {
  url: string;
  close: () => Promise<void>;
}
