import { expect, test } from "@playwright/test";
import { createHash } from "node:crypto";
import { createServer, type Server } from "node:http";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

type MirrorManifest = {
  complete: boolean;
  failures: Array<{ url: string }>;
  routes: Array<{
    route: string;
    html: string;
    assets: Array<{ url: string; localPath: string }>;
    externalDependencies: Array<{ type: string; url: string }>;
  }>;
};

let fixtureServer: Server;
let fixtureOrigin: string;
let outputRoot: string;
let manifest: MirrorManifest;

test.beforeAll(async () => {
  fixtureServer = createServer((request, response) => {
    const pathname = new URL(request.url ?? "/", "http://fixture.test")
      .pathname;

    if (pathname === "/") {
      response.setHeader("content-type", "text/html; charset=utf-8");
      response.end(`<!doctype html>
        <html>
          <head>
            <link rel="stylesheet" href="/assets/site.css">
            <script src="/assets/webflow.js"></script>
            <script>const template = '<img src="\${imgSrc}">';</script>
          </head>
          <body>
            <img src="/assets/hero.jpg" alt="Hero">
            <iframe src="https://player.vimeo.com/video/12345"></iframe>
            <a href="/linked">Linked route</a>
          </body>
        </html>`);
      return;
    }

    if (pathname === "/linked") {
      response.setHeader("content-type", "text/html; charset=utf-8");
      response.end(
        '<!doctype html><a href="https://example.com/outside">Outside</a>',
      );
      return;
    }

    const fixtures: Record<string, { contentType: string; body: string }> = {
      "/assets/site.css": {
        contentType: "text/css; charset=utf-8",
        body: `@import "/assets/base.css";
          @font-face { font-family: "Fixture"; src: url("/assets/fixture.woff2") format("woff2"); }
          .hero { background-image: url('/assets/background%20(1).png'); }`,
      },
      "/assets/base.css": {
        contentType: "text/css; charset=utf-8",
        body: "body { color: #123456; }",
      },
      "/assets/webflow.js": {
        contentType: "application/javascript",
        body: "window.fixtureWebflow = true;",
      },
      "/assets/hero.jpg": { contentType: "image/jpeg", body: "hero-image" },
      "/assets/background%20(1).png": {
        contentType: "image/png",
        body: "background-image",
      },
      "/assets/fixture.woff2": {
        contentType: "font/woff2",
        body: "fixture-font",
      },
    };
    const fixture = fixtures[pathname];

    if (!fixture) {
      response.statusCode = 404;
      response.end("missing");
      return;
    }

    response.setHeader("content-type", fixture.contentType);
    response.end(fixture.body);
  });

  await new Promise<void>((resolve) => {
    fixtureServer.listen(0, "127.0.0.1", resolve);
  });
  const address = fixtureServer.address();
  if (!address || typeof address === "string") {
    throw new Error("Fixture server did not expose a TCP port");
  }
  fixtureOrigin = `http://127.0.0.1:${address.port}`;
  outputRoot = await mkdtemp(path.join(tmpdir(), "tree-of-life-mirror-"));

  const moduleUrl = pathToFileURL(
    path.resolve("scripts/mirror/acquire.mjs"),
  ).href;
  const acquisition = (await import(moduleUrl)) as {
    acquireMirror: (options: {
      sourceUrl: string;
      routes: string[];
      outputRoot: string;
    }) => Promise<MirrorManifest>;
  };
  manifest = await acquisition.acquireMirror({
    sourceUrl: fixtureOrigin,
    routes: ["/"],
    outputRoot,
  });
});

test.afterAll(async () => {
  await new Promise<void>((resolve, reject) => {
    fixtureServer.close((error) => (error ? reject(error) : resolve()));
  });
});

test("rewrites first-party stylesheet, script, and image references to content-addressed local files", async () => {
  const html = await readFile(path.join(outputRoot, "site/index.html"), "utf8");

  expect(html).toMatch(/href="assets\/[a-f0-9]{64}\.css"/);
  expect(html).toMatch(/src="assets\/[a-f0-9]{64}\.js"/);
  expect(html).toMatch(/src="assets\/[a-f0-9]{64}\.jpg"/);
  expect(html.indexOf('.css"')).toBeLessThan(html.indexOf('.js"'));

  const route = manifest.routes.find((entry) => entry.route === "/");
  expect(route?.html).toBe("index.html");
  expect(route?.assets).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ url: `${fixtureOrigin}/assets/site.css` }),
      expect.objectContaining({ url: `${fixtureOrigin}/assets/webflow.js` }),
      expect.objectContaining({ url: `${fixtureOrigin}/assets/hero.jpg` }),
    ]),
  );
});

test("discovers and rewrites first-party dependencies referenced by CSS", async () => {
  const route = manifest.routes[0];
  const stylesheet = route.assets.find((asset) =>
    asset.url.endsWith("/assets/site.css"),
  );
  expect(stylesheet).toBeTruthy();

  const css = await readFile(
    path.join(outputRoot, "site", stylesheet!.localPath),
    "utf8",
  );
  expect(css).toMatch(/@import "\.\/[a-f0-9]{64}\.css"/);
  expect(css).toMatch(/url\("\.\/[a-f0-9]{64}\.woff2"\)/);
  expect(css).toMatch(/url\('\.\/[a-f0-9]{64}\.png'\)/);
  expect(route.assets).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ url: `${fixtureOrigin}/assets/base.css` }),
    ]),
  );
});

test("names every downloaded asset after the SHA-256 of its written bytes", async () => {
  for (const asset of manifest.routes[0].assets) {
    const bytes = await readFile(
      path.join(outputRoot, "site", asset.localPath),
    );
    const digest = createHash("sha256").update(bytes).digest("hex");
    expect(path.basename(asset.localPath).split(".")[0]).toBe(digest);
  }
});

test("does not treat markup-like text inside inline scripts as dependencies", async () => {
  const html = await readFile(path.join(outputRoot, "site/index.html"), "utf8");

  expect(html).toContain('<img src="${imgSrc}">');
  expect(manifest.complete).toBe(true);
  expect(manifest.failures).toEqual([]);
});

test("keeps a third-party iframe URL and reports it as an external dependency", async () => {
  const html = await readFile(path.join(outputRoot, "site/index.html"), "utf8");
  const route = manifest.routes[0];

  expect(html).toContain('src="https://player.vimeo.com/video/12345"');
  expect(route.externalDependencies).toContainEqual({
    type: "iframe",
    url: "https://player.vimeo.com/video/12345",
  });

  const writtenManifest = JSON.parse(
    await readFile(path.join(outputRoot, "manifest.json"), "utf8"),
  ) as MirrorManifest;
  expect(writtenManifest.routes[0].externalDependencies).toContainEqual({
    type: "iframe",
    url: "https://player.vimeo.com/video/12345",
  });
});

test("discovers same-origin routes from links when the source sitemap is unavailable", async () => {
  const moduleUrl = pathToFileURL(
    path.resolve("scripts/mirror/routes.mjs"),
  ).href;
  const routesModule = (await import(moduleUrl)) as {
    discoverRoutes: (options: {
      sourceUrl: string;
      fallbackRoutes: string[];
    }) => Promise<{
      routes: string[];
      diagnostics: Array<{ severity: string }>;
    }>;
  };

  const discovery = await routesModule.discoverRoutes({
    sourceUrl: fixtureOrigin,
    fallbackRoutes: [],
  });

  expect(discovery.routes).toEqual(["/", "/linked"]);
  expect(discovery.diagnostics).toEqual([
    expect.objectContaining({ severity: "warning" }),
  ]);
  expect(discovery.diagnostics).not.toEqual(
    expect.arrayContaining([expect.objectContaining({ severity: "error" })]),
  );
});
