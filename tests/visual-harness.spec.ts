import { createServer } from "node:http";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { pathToFileURL } from "node:url";
import { expect, test } from "@playwright/test";
import { PNG } from "pngjs";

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

const localHttpFailureCase = {
  id: "home-desktop-local-http-failure",
  route: "/local-failure",
  viewport: "desktop" as const,
  state: "rest" as const,
};

const delayedStateCases = [
  {
    id: "home-desktop-menu-open-delayed",
    route: "/delayed-menu",
    viewport: "desktop" as const,
    state: "menu-open" as const,
  },
  {
    id: "home-desktop-cart-empty-delayed",
    route: "/delayed-cart",
    viewport: "desktop" as const,
    state: "cart-empty" as const,
  },
  {
    id: "home-desktop-gallery-next-delayed",
    route: "/delayed-gallery",
    viewport: "desktop" as const,
    state: "gallery-next" as const,
  },
];

const caratFilterCase = {
  id: "diamonds-mobile-filter-open-carat",
  route: "/filter-carat",
  viewport: "mobile" as const,
  state: "filter-open" as const,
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
  const root = await outputRoot();
  const result = await runHarness({
    cases: [homeRestCase],
    sourceBase: source.url,
    localBase: local.url,
    outputRoot: root,
  });
  await expectCompleteArtifacts(result, root);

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

test("visual harness turns a non-OK local HTTP response into an error", async () => {
  const result = await runHarness({
    cases: [localHttpFailureCase],
    sourceBase: source.url,
    localBase: local.url,
    outputRoot: await outputRoot(),
  });

  expect(result.exitCode).toBe(1);
  expect(result.cases[0]).toMatchObject({
    status: "error",
    reason: expect.stringMatching(/local response was 503/i),
  });
});

test("visual harness waits for delayed menu, cart, and gallery postconditions before capturing", async () => {
  for (const visualCase of delayedStateCases) {
    const root = await outputRoot();
    const result = await runHarness({
      cases: [visualCase],
      sourceBase: source.url,
      localBase: local.url,
      outputRoot: root,
    });

    expect(result.exitCode).toBe(0);
    expect(result.cases[0].status).toBe("passed");
    await expectCapturedPixelToBeBlack(result, root, "source");
    await expectCapturedPixelToBeBlack(result, root, "local");
  }
});

test("visual harness opens the named CARAT filter on both source and local", async () => {
  const root = await outputRoot();
  const result = await runHarness({
    cases: [caratFilterCase],
    sourceBase: source.url,
    localBase: local.url,
    outputRoot: root,
  });

  expect(result.exitCode).toBe(0);
  expect(result.cases[0].status).toBe("passed");
  await expectCapturedPixelToBeBlack(result, root, "source");
  await expectCapturedPixelToBeBlack(result, root, "local");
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
    runId: string;
    exitCode: number;
    cases: Array<{
      status: string;
      reason?: string;
      capture: Record<string, unknown>;
      artifacts: Record<"source" | "local" | "overlay" | "diff", string>;
      diff: { mismatchPixels: number };
    }>;
  };
}

async function expectCompleteArtifacts(
  result: Awaited<ReturnType<typeof runHarness>>,
  root: string,
) {
  const visualCase = result.cases[0];
  for (const artifact of Object.values(visualCase.artifacts)) {
    const buffer = await readFile(path.join(root, result.runId, artifact));
    expect(buffer.length).toBeGreaterThan(0);
    expect(PNG.sync.read(buffer).width).toBeGreaterThan(0);
  }
  const report = JSON.parse(
    await readFile(path.join(root, result.runId, "report.json"), "utf8"),
  );
  expect(report.runId).toBe(result.runId);
  await expect(
    readFile(path.join(root, "latest", "index.html"), "utf8"),
  ).resolves.toContain(result.runId);
}

async function expectCapturedPixelToBeBlack(
  result: Awaited<ReturnType<typeof runHarness>>,
  root: string,
  artifact: "source" | "local",
) {
  const visualCase = result.cases[0];
  const png = PNG.sync.read(
    await readFile(
      path.join(root, result.runId, visualCase.artifacts[artifact]),
    ),
  );
  expect([...png.data.subarray(0, 3)]).toEqual([0, 0, 0]);
}

async function startFixtureServer(
  kind: "source" | "local",
): Promise<FixtureServer> {
  const server = createServer((request, response) => {
    const isDifferent = request.url === "/different" && kind === "local";
    const isSourceFailure =
      request.url === "/source-failure" && kind === "source";
    const isLocalFailure = request.url === "/local-failure" && kind === "local";
    response.writeHead(isSourceFailure || isLocalFailure ? 503 : 200, {
      "content-type": "text/html",
    });
    const sourceOnlyMenu =
      request.url === "/missing-local-menu" && kind === "source";
    const delayedState = delayedStateMarkup(request.url, kind);
    const filter = filterMarkup(request.url, kind);
    response.end(`<!doctype html><html><head><style>
      html,body{margin:0;background:${isDifferent ? "#000" : "#fff"};color:#111;font:16px Arial,sans-serif}
      main{width:100%;height:1200px;padding:24px;box-sizing:border-box}
    </style></head><body>${sourceOnlyMenu ? '<button aria-label="menu" aria-expanded="false">Menu</button><script>document.querySelector("button").addEventListener("click",()=>{document.body.dataset.visualState="menu-open";document.querySelector("button").setAttribute("aria-expanded","true")})</script>' : ""}${delayedState}${filter}<main>Visual harness fixture</main></body></html>`);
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

function delayedStateMarkup(url: string | undefined, kind: "source" | "local") {
  const states = {
    "/delayed-menu": {
      state: "menu-open",
      source: '<button aria-label="menu" aria-expanded="false">Menu</button>',
      local: '<button aria-label="menu" aria-expanded="false">Menu</button>',
    },
    "/delayed-cart": {
      state: "cart-empty",
      source: '<button class="w-commerce-commercecartopenlink">Cart</button>',
      local: '<button aria-label="Open empty cart">Cart</button>',
    },
    "/delayed-gallery": {
      state: "gallery-next",
      source: '<button class="w-slider-arrow-right">Next</button>',
      local: '<button aria-label="next image">Next</button>',
    },
  }[url ?? ""];
  if (!states) return "";
  const control = states[kind];
  return `${control}<script>document.querySelector('button').addEventListener('click',()=>setTimeout(()=>{document.body.dataset.visualState='${states.state}';document.body.style.background='#000';document.querySelector('button').setAttribute('aria-expanded','true')},120))</script>`;
}

function filterMarkup(url: string | undefined, kind: "source" | "local") {
  if (url !== "/filter-carat") return "";
  const controls =
    kind === "source"
      ? '<button class="filter_select">DIAMOND SHAPE</button><button class="filter_select">CARAT</button>'
      : '<button aria-label="SORT & FILTER">SORT & FILTER</button><button>CARAT</button>';
  return `${controls}<script>[...document.querySelectorAll('button')].forEach(button=>button.addEventListener('click',()=>{if(button.textContent.trim()==='CARAT'){setTimeout(()=>{document.body.dataset.visualState='filter-open';button.setAttribute('aria-expanded','true');document.body.style.background='#000';document.body.style.color='#000';document.querySelectorAll('button').forEach(control=>control.style.display='none')},120)}}))</script>`;
}

interface FixtureServer {
  url: string;
  close: () => Promise<void>;
}
