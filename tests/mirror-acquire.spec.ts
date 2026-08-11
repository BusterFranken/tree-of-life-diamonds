import { expect, test } from "@playwright/test";
import { createHash } from "node:crypto";
import { createServer, type Server } from "node:http";
import { access, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const BADGE_ICON_URL =
  "https://d3e54v103j8qbb.cloudfront.net/img/webflow-badge-icon-d2.89e12c322e.svg";
const BADGE_TEXT_URL =
  "https://d3e54v103j8qbb.cloudfront.net/img/webflow-badge-text-d2.c82cec3b78.svg";
const PROTOCOL_RELATIVE_PLACEHOLDER_URL =
  "//d3e54v103j8qbb.cloudfront.net/img/image-placeholder.svg";
const DYNAMIC_IFRAME_URL =
  "https://saigcapp.blob.core.windows.net/videos/K75400046/K75400046.html";
const ENCODED_MEDIA_URL =
  "https://www.dropbox.com/scl/fi/example/ring.mp4?rlkey=abc&amp;st=def&amp;raw=1";
const CANONICAL_MEDIA_URL =
  "https://www.dropbox.com/scl/fi/example/ring.mp4?rlkey=abc&st=def&raw=1";
const PROTOCOL_RELATIVE_RUNTIME_URL =
  "//cdn.jsdelivr.net/npm/runtime-media@1/player.js";
const TEMPLATE_RUNTIME_URL = "https://media.example.test/template-player.html";
const INLINE_FIRST_PARTY_URL =
  "https://cdn.prod.website-files.com/site/dynamic-inline.jpg";
const TEMPLATE_FIRST_PARTY_URL =
  "https://cdn.prod.website-files.com/site/static-template.jpg";
const DOCUMENT_RELATIVE_PATHS = [
  "./assets/document-relative.jpg",
  "assets/bare-relative.jpg",
  "../shared/data.json",
];
const NON_REQUEST_FIRST_PARTY_URL =
  "https://cdn.prod.website-files.com/site/docs-only.jpg";
const STRIPE_DOCS_URL =
  "https://stripe.com/docs/currencies#minimum-and-maximum-charge-amounts";
const ERROR_HELP_URL = "https://errors.example.test/network";
const SCOPED_MEDIA_URLS = [
  "https://scoped-one.example.test/player.html",
  "https://scoped-two.example.test/player.html",
];
const FALSE_SINK_URLS = [
  "https://docs.example.test/manual",
  "https://logs.example.test/message",
  "https://config.example.test/value",
];

type MirrorManifest = {
  complete: boolean;
  failures: Array<{ type: string; url: string; message: string }>;
  routeDiscovery: {
    diagnostics: Array<{ severity: string; message: string; locator?: string }>;
  };
  routes: Array<{
    route: string;
    html: string;
    assets: Array<{ url: string; localPath: string; dependencies?: string[] }>;
    externalDependencies: Array<{ type: string; url: string }>;
  }>;
};

type AcquireMirror = (options: {
  sourceUrl: string;
  routes?: string[];
  outputRoot: string;
  fetchImpl?: typeof fetch;
}) => Promise<MirrorManifest>;

type RouteDiscovery = {
  routes: string[];
  diagnostics: Array<{ severity: string; url: string; message: string }>;
};

type DiscoverRoutes = (options: {
  sourceUrl: string;
  fallbackRoutes?: string[];
}) => Promise<RouteDiscovery>;

let fixtureServer: Server;
let externalServer: Server;
let fixtureOrigin: string;
let externalOrigin: string;
let outputRoot: string;
let manifest: MirrorManifest;
let acquireMirror: AcquireMirror;
let discoverRoutes: DiscoverRoutes;

test.beforeAll(async () => {
  externalServer = createServer((request, response) => {
    const pathname = new URL(request.url ?? "/", "http://external.test")
      .pathname;
    if (pathname === "/redirected-route") {
      response.setHeader("content-type", "text/html; charset=utf-8");
      response.end("<!doctype html><p>External route</p>");
      return;
    }
    if (pathname === "/redirected-asset.jpg") {
      response.setHeader("content-type", "image/jpeg");
      response.end("external-image");
      return;
    }
    response.statusCode = 404;
    response.end("missing");
  });
  await new Promise<void>((resolve) => {
    externalServer.listen(0, "127.0.0.1", resolve);
  });
  const externalAddress = externalServer.address();
  if (!externalAddress || typeof externalAddress === "string") {
    throw new Error("External fixture server did not expose a TCP port");
  }
  externalOrigin = `http://127.0.0.1:${externalAddress.port}`;

  fixtureServer = createServer((request, response) => {
    const pathname = new URL(request.url ?? "/", "http://fixture.test")
      .pathname;

    if (pathname === "/") {
      const encodedTemplate = encodeURIComponent(
        `<img src="${fixtureOrigin}/assets/template.jpg" srcset="${fixtureOrigin}/assets/template-small.jpg 500w, ${fixtureOrigin}/assets/template.jpg 1000w"><script>fetch(\`${TEMPLATE_RUNTIME_URL}\`);</script>`,
      );
      response.setHeader("content-type", "text/html; charset=utf-8");
      response.end(`<!doctype html>
        <html>
          <head>
            <link rel="preconnect" href="https://cdn.prod.website-files.com">
            <link rel="stylesheet" href="/assets/site.css">
            <link rel="preload" as="image" href="/assets/hero.jpg" imagesrcset="/assets/hero-small.jpg 500w, /assets/hero.jpg 1000w">
            <script src="/assets/webflow.js"></script>
            <script>const template = '<img src="\${imgSrc}">';</script>
            <script>
              const iframeUrl = "${DYNAMIC_IFRAME_URL}";
              document.createElement("iframe").src = iframeUrl;
              fetch("${PROTOCOL_RELATIVE_RUNTIME_URL}");
              fetch("${INLINE_FIRST_PARTY_URL}");
              fetch(\`${TEMPLATE_FIRST_PARTY_URL}\`);
              fetch(\`/assets/template-relative.jpg\`);
              fetch(\`${DOCUMENT_RELATIVE_PATHS[0]}\`);
              fetch(\`${DOCUMENT_RELATIVE_PATHS[1]}\`);
              fetch(\`${DOCUMENT_RELATIVE_PATHS[2]}\`);
              const firstPartyDocs = "${NON_REQUEST_FIRST_PARTY_URL}";
              console.log(firstPartyDocs);
              const stripeDocs = "${STRIPE_DOCS_URL}";
              document.createElement("a").href = stripeDocs;
              const errorUrl = "${ERROR_HELP_URL}";
              const errorText = errorUrl;
              { const mediaUrl = "${SCOPED_MEDIA_URLS[0]}"; document.createElement("iframe").src = mediaUrl; }
              { const mediaUrl = "${SCOPED_MEDIA_URLS[1]}"; document.createElement("iframe").src = mediaUrl; }
              config.src = "${FALSE_SINK_URLS[0]}";
              logger.fetch("${FALSE_SINK_URLS[1]}");
              client.open("GET", "${FALSE_SINK_URLS[2]}");
            </script>
            <script type="text/x-wf-template">${encodedTemplate}</script>
          </head>
          <body style="background-image: url('/assets/inline.png'), url('https://external.example/inline.png')">
            <img src="/assets/hero.jpg" alt="Hero">
            <video><source src="${ENCODED_MEDIA_URL}"></video>
            <iframe src="https://player.vimeo.com/video/12345"></iframe>
            <a href="/linked">Linked route</a>
          </body>
        </html>`);
      return;
    }

    if (pathname === "/second") {
      response.setHeader("content-type", "text/html; charset=utf-8");
      response.end(
        '<!doctype html><link rel="stylesheet" href="/assets/site.css"><main>Second route</main>',
      );
      return;
    }

    if (pathname === "/escape") {
      response.setHeader("content-type", "text/html; charset=utf-8");
      response.end("<!doctype html><p>Traversal target</p>");
      return;
    }

    if (pathname === "/redirect-route") {
      response.statusCode = 302;
      response.setHeader("location", `${externalOrigin}/redirected-route`);
      response.end();
      return;
    }

    if (pathname === "/asset-redirect-page") {
      response.setHeader("content-type", "text/html; charset=utf-8");
      response.end('<!doctype html><img src="/assets/redirect.jpg">');
      return;
    }

    if (pathname === "/malformed-template") {
      const encodedUrl = encodeURIComponent(
        `${fixtureOrigin}/assets/template.jpg`,
      );
      response.setHeader("content-type", "text/html; charset=utf-8");
      response.end(
        `<!doctype html><script type="text/x-wf-template">%3Cimg%20src%3D%22${encodedUrl}%22%3E%</script>`,
      );
      return;
    }

    if (pathname === "/dynamic-template") {
      response.setHeader("content-type", "text/html; charset=utf-8");
      response.end(
        '<!doctype html><script>const assetName = "hero"; fetch(`/assets/${assetName}.jpg`);</script>',
      );
      return;
    }

    if (pathname === "/malformed-script") {
      response.setHeader("content-type", "text/html; charset=utf-8");
      response.end(
        '<!doctype html><script>fetch("https://media.example.test/broken.jpg";</script>',
      );
      return;
    }

    if (pathname === "/linked") {
      response.setHeader("content-type", "text/html; charset=utf-8");
      response.end(
        '<!doctype html><a href="https://example.com/outside">Outside</a>',
      );
      return;
    }

    if (pathname === "/assets/redirect.jpg") {
      response.statusCode = 302;
      response.setHeader("location", `${externalOrigin}/redirected-asset.jpg`);
      response.end();
      return;
    }

    const fixtures: Record<string, { contentType: string; body: string }> = {
      "/assets/site.css": {
        contentType: "text/css; charset=utf-8",
        body: `@import "/assets/base.css";
          @font-face { font-family: "Fixture"; src: url("/assets/fixture.woff2") format("woff2"); }
          .hero { background-image: url('/assets/background%20(1).png'); }
          .external { background-image: url("https://external.example/shared.png"); }`,
      },
      "/assets/base.css": {
        contentType: "text/css; charset=utf-8",
        body: "body { color: #123456; }",
      },
      "/assets/webflow.js": {
        contentType: "application/javascript",
        body: `const badgeIcon = document.createElement("img");
        badgeIcon.src = "${BADGE_ICON_URL}";
        const badgeText = document.createElement("img");
        badgeText.setAttribute("src", '${BADGE_TEXT_URL}');
        const placeholder = "${PROTOCOL_RELATIVE_PLACEHOLDER_URL}";
        document.createElement("img").src = placeholder;
        fetch("https://media.example.test/downloaded-runtime.mp4");
        const external = "https://example.com/runtime.svg";
        const stripeDocs = "${STRIPE_DOCS_URL}";
        document.createElement("a").href = stripeDocs;
        // ${BADGE_ICON_URL} is documentation, not a JavaScript URL literal.
        `,
      },
      "/assets/hero.jpg": { contentType: "image/jpeg", body: "hero-image" },
      "/assets/hero-small.jpg": {
        contentType: "image/jpeg",
        body: "small-hero-image",
      },
      "/assets/inline.png": {
        contentType: "image/png",
        body: "inline-background",
      },
      "/assets/template.jpg": {
        contentType: "image/jpeg",
        body: "template-image",
      },
      "/assets/template-small.jpg": {
        contentType: "image/jpeg",
        body: "small-template-image",
      },
      "/assets/template-relative.jpg": {
        contentType: "image/jpeg",
        body: "relative-template-image",
      },
      "/assets/document-relative.jpg": {
        contentType: "image/jpeg",
        body: "document-relative-image",
      },
      "/assets/bare-relative.jpg": {
        contentType: "image/jpeg",
        body: "bare-relative-image",
      },
      "/shared/data.json": {
        contentType: "application/json",
        body: '{"shared":true}',
      },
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
    acquireMirror: AcquireMirror;
  };
  acquireMirror = acquisition.acquireMirror;
  const routesModuleUrl = pathToFileURL(
    path.resolve("scripts/mirror/routes.mjs"),
  ).href;
  const routeDiscovery = (await import(routesModuleUrl)) as {
    discoverRoutes: DiscoverRoutes;
  };
  discoverRoutes = routeDiscovery.discoverRoutes;
  const fixtureFetch: typeof fetch = async (input, init) => {
    const inputUrl =
      input instanceof URL
        ? input
        : new URL(typeof input === "string" ? input : input.url);
    if (inputUrl.hostname === "d3e54v103j8qbb.cloudfront.net") {
      return new Response(`<svg data-fixture="${inputUrl.pathname}"></svg>`, {
        status: 200,
        headers: { "content-type": "image/svg+xml" },
      });
    }
    if (inputUrl.hostname === "cdn.prod.website-files.com") {
      return new Response(`first-party-fixture:${inputUrl.pathname}`, {
        status: 200,
        headers: { "content-type": "image/jpeg" },
      });
    }
    if (
      [
        "saigcapp.blob.core.windows.net",
        "www.dropbox.com",
        "cdn.jsdelivr.net",
        "media.example.test",
        "example.com",
        "errors.example.test",
        "scoped-one.example.test",
        "scoped-two.example.test",
        "docs.example.test",
        "logs.example.test",
        "config.example.test",
      ].includes(inputUrl.hostname)
    ) {
      throw new Error(`Third-party dependency was fetched: ${inputUrl.href}`);
    }
    return fetch(input, init);
  };
  manifest = await acquireMirror({
    sourceUrl: fixtureOrigin,
    routes: ["/", "/second"],
    outputRoot,
    fetchImpl: fixtureFetch,
  });
});

test.afterAll(async () => {
  await Promise.all(
    [fixtureServer, externalServer].map(
      (server) =>
        new Promise<void>((resolve, reject) => {
          server.close((error) => (error ? reject(error) : resolve()));
        }),
    ),
  );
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

test("localizes recognized first-party URL literals in downloaded JavaScript", async () => {
  const route = manifest.routes[0];
  const runtime = route.assets.find((asset) =>
    asset.url.endsWith("/assets/webflow.js"),
  );
  expect(runtime).toBeTruthy();

  const javascript = await readFile(
    path.join(outputRoot, "site", runtime!.localPath),
    "utf8",
  );
  const localizedUrls = [
    javascript.match(/badgeIcon\.src = "(\/[^"]+)"/)?.[1],
    javascript.match(/setAttribute\("src", '(\/[^']+)'\)/)?.[1],
    javascript.match(/const placeholder = "(\/[^"]+)"/)?.[1],
  ];
  expect(localizedUrls).toEqual([
    expect.stringMatching(/^\/assets\/[a-f0-9]{64}\.svg$/),
    expect.stringMatching(/^\/assets\/[a-f0-9]{64}\.svg$/),
    expect.stringMatching(/^\/assets\/[a-f0-9]{64}\.svg$/),
  ]);
  for (const localizedUrl of localizedUrls) {
    expect(
      new URL(localizedUrl!, "http://mirror.test/product/deep/").pathname,
    ).toMatch(/^\/assets\/[a-f0-9]{64}\.svg$/);
  }
  expect(javascript).toContain(
    'const external = "https://example.com/runtime.svg"',
  );
  expect(javascript).toContain(
    `// ${BADGE_ICON_URL} is documentation, not a JavaScript URL literal.`,
  );

  expect(runtime!.dependencies).toEqual([
    BADGE_ICON_URL,
    BADGE_TEXT_URL,
    `http:${PROTOCOL_RELATIVE_PLACEHOLDER_URL}`,
  ]);
  expect(route.assets).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ url: BADGE_ICON_URL }),
      expect.objectContaining({ url: BADGE_TEXT_URL }),
      expect.objectContaining({
        url: `http:${PROTOCOL_RELATIVE_PLACEHOLDER_URL}`,
      }),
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

test("reports browser-equivalent dynamic external dependencies per route", async () => {
  const route = manifest.routes.find((entry) => entry.route === "/");
  expect(route?.externalDependencies).toEqual(
    expect.arrayContaining([
      { type: "javascript:url", url: DYNAMIC_IFRAME_URL },
      {
        type: "javascript:url",
        url: `http:${PROTOCOL_RELATIVE_RUNTIME_URL}`,
      },
      { type: "javascript:url", url: TEMPLATE_RUNTIME_URL },
      {
        type: "javascript:url",
        url: "https://media.example.test/downloaded-runtime.mp4",
      },
      { type: "source:src", url: CANONICAL_MEDIA_URL },
    ]),
  );

  const html = await readFile(path.join(outputRoot, "site/index.html"), "utf8");
  expect(html).toContain(`fetch("http:${PROTOCOL_RELATIVE_RUNTIME_URL}")`);
  const encodedTemplate = html.match(
    /<script type="text\/x-wf-template">([\s\S]*?)<\/script>/,
  )?.[1];
  expect(decodeURIComponent(encodedTemplate!)).toContain(TEMPLATE_RUNTIME_URL);
  expect(manifest.complete).toBe(true);
  expect(manifest.failures).toEqual([]);
});

test("localizes first-party request sinks in executable inline JavaScript", async () => {
  const route = manifest.routes.find((entry) => entry.route === "/");
  const html = await readFile(path.join(outputRoot, "site/index.html"), "utf8");

  expect(html).not.toContain(INLINE_FIRST_PARTY_URL);
  expect(html).not.toContain(TEMPLATE_FIRST_PARTY_URL);
  for (const relativePath of DOCUMENT_RELATIVE_PATHS) {
    expect(html).not.toContain(relativePath);
  }
  expect(html).toMatch(/fetch\("assets\/[a-f0-9]{64}\.jpg"\)/);
  expect(html).toMatch(/fetch\(`assets\/[a-f0-9]{64}\.jpg`\)/);
  expect(html).toMatch(/fetch\(`assets\/[a-f0-9]{64}\.jpg`\)/);
  expect(route?.assets).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ url: INLINE_FIRST_PARTY_URL }),
      expect.objectContaining({ url: TEMPLATE_FIRST_PARTY_URL }),
      expect.objectContaining({
        url: `${fixtureOrigin}/assets/template-relative.jpg`,
      }),
      expect.objectContaining({
        url: `${fixtureOrigin}/assets/document-relative.jpg`,
      }),
      expect.objectContaining({
        url: `${fixtureOrigin}/assets/bare-relative.jpg`,
      }),
      expect.objectContaining({ url: `${fixtureOrigin}/shared/data.json` }),
    ]),
  );
});

test("does not localize first-party literals outside request sinks", async () => {
  const route = manifest.routes.find((entry) => entry.route === "/");
  const html = await readFile(path.join(outputRoot, "site/index.html"), "utf8");

  expect(html).toContain(NON_REQUEST_FIRST_PARTY_URL);
  expect(route?.assets).not.toEqual(
    expect.arrayContaining([
      expect.objectContaining({ url: NON_REQUEST_FIRST_PARTY_URL }),
    ]),
  );
});

test("resolves identically named URL bindings in separate lexical scopes", () => {
  const route = manifest.routes.find((entry) => entry.route === "/");
  for (const url of SCOPED_MEDIA_URLS) {
    expect(route?.externalDependencies).toContainEqual({
      type: "javascript:url",
      url,
    });
  }
});

test("does not treat custom APIs with request-like names as browser sinks", () => {
  const route = manifest.routes.find((entry) => entry.route === "/");
  for (const url of FALSE_SINK_URLS) {
    expect(route?.externalDependencies).not.toContainEqual(
      expect.objectContaining({ url }),
    );
  }
});

test("reports only URL values that flow to runtime request sinks", () => {
  const route = manifest.routes.find((entry) => entry.route === "/");
  expect(route?.externalDependencies).not.toContainEqual(
    expect.objectContaining({ url: STRIPE_DOCS_URL }),
  );
  expect(route?.externalDependencies).not.toContainEqual(
    expect.objectContaining({ url: "https://example.com/runtime.svg" }),
  );
  expect(route?.externalDependencies).not.toContainEqual(
    expect.objectContaining({ url: ERROR_HELP_URL }),
  );
});

test("marks interpolated URL templates at request sinks incomplete", async () => {
  const dynamicRoot = await mkdtemp(
    path.join(tmpdir(), "tree-of-life-mirror-dynamic-template-"),
  );
  const dynamicManifest = await acquireMirror({
    sourceUrl: fixtureOrigin,
    routes: ["/dynamic-template"],
    outputRoot: dynamicRoot,
  });
  expect(dynamicManifest.complete).toBe(false);
  expect(dynamicManifest.failures).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        type: "javascript",
        message: expect.stringMatching(/dynamic.*template/i),
      }),
    ]),
  );
});

test("replaces a stale complete manifest after malformed executable JavaScript", async () => {
  const malformedRoot = await mkdtemp(
    path.join(tmpdir(), "tree-of-life-mirror-malformed-script-"),
  );
  await writeFile(
    path.join(malformedRoot, "manifest.json"),
    JSON.stringify({ complete: true, stale: true }),
  );
  await mkdir(path.join(malformedRoot, "site"), { recursive: true });
  const staleHtml = path.join(malformedRoot, "site/stale.html");
  await writeFile(staleHtml, "stale");

  const malformedManifest = await acquireMirror({
    sourceUrl: fixtureOrigin,
    routes: ["/malformed-script"],
    outputRoot: malformedRoot,
  });
  const writtenManifest = JSON.parse(
    await readFile(path.join(malformedRoot, "manifest.json"), "utf8"),
  ) as MirrorManifest & { stale?: boolean };

  expect(malformedManifest.complete).toBe(false);
  expect(malformedManifest.failures).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        type: "javascript",
        message: expect.stringMatching(/parse JavaScript/i),
      }),
    ]),
  );
  expect(writtenManifest.complete).toBe(false);
  expect(writtenManifest.stale).toBeUndefined();
  await expect(access(staleHtml)).rejects.toThrow();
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

test("removes first-party Webflow preconnect hints from captured HTML", async () => {
  const html = await readFile(path.join(outputRoot, "site/index.html"), "utf8");

  expect(html).not.toMatch(/<link[^>]+rel="preconnect"[^>]*>/);
  expect(html).not.toMatch(
    /<link[^>]+href="https:\/\/cdn\.prod\.website-files\.com"[^>]*>/,
  );
});

test("rewrites encoded src and srcset references in Webflow template scripts", async () => {
  const html = await readFile(path.join(outputRoot, "site/index.html"), "utf8");
  const encodedTemplate = html.match(
    /<script type="text\/x-wf-template">([\s\S]*?)<\/script>/,
  )?.[1];
  expect(encodedTemplate).toBeTruthy();

  const template = decodeURIComponent(encodedTemplate!);
  expect(template).toMatch(/src="assets\/[a-f0-9]{64}\.jpg"/);
  expect(template).toMatch(
    /srcset="assets\/[a-f0-9]{64}\.jpg 500w, assets\/[a-f0-9]{64}\.jpg 1000w"/,
  );
  expect(template).not.toContain(fixtureOrigin);
  expect(manifest.routes[0].assets).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ url: `${fixtureOrigin}/assets/template.jpg` }),
      expect.objectContaining({
        url: `${fixtureOrigin}/assets/template-small.jpg`,
      }),
    ]),
  );
});

test("rejects traversal routes before any write can escape the site root", async () => {
  for (const unsafeRoute of ["/../escape", "/%2e%2e/escape"]) {
    const traversalRoot = await mkdtemp(
      path.join(tmpdir(), "tree-of-life-mirror-traversal-"),
    );

    await expect(
      acquireMirror({
        sourceUrl: fixtureOrigin,
        routes: [unsafeRoute],
        outputRoot: traversalRoot,
      }),
    ).rejects.toThrow(/unsafe route/i);
    await expect(
      access(path.join(traversalRoot, "escape/index.html")),
    ).rejects.toThrow();
  }
});

test("reports shared CSS external dependencies on every consuming route", () => {
  for (const routeName of ["/", "/second"]) {
    const route = manifest.routes.find((entry) => entry.route === routeName);
    expect(route?.externalDependencies).toContainEqual({
      type: "css:url",
      url: "https://external.example/shared.png",
    });
  }
});

test("rewrites first-party inline-style URLs and reports external ones", async () => {
  const html = await readFile(path.join(outputRoot, "site/index.html"), "utf8");
  const route = manifest.routes.find((entry) => entry.route === "/");

  expect(html).toMatch(
    /style="background-image: url\('assets\/[a-f0-9]{64}\.png'\), url\('https:\/\/external\.example\/inline\.png'\)"/,
  );
  expect(route?.assets).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ url: `${fixtureOrigin}/assets/inline.png` }),
    ]),
  );
  expect(route?.externalDependencies).toContainEqual({
    type: "css:url",
    url: "https://external.example/inline.png",
  });
});

test("rewrites responsive imagesrcset candidates on preload links", async () => {
  const html = await readFile(path.join(outputRoot, "site/index.html"), "utf8");

  expect(html).toMatch(
    /imagesrcset="assets\/[a-f0-9]{64}\.jpg 500w, assets\/[a-f0-9]{64}\.jpg 1000w"/,
  );
  expect(manifest.routes[0].assets).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        url: `${fixtureOrigin}/assets/hero-small.jpg`,
      }),
    ]),
  );
});

test("marks an HTML route redirect to an external final URL incomplete", async () => {
  const redirectRoot = await mkdtemp(
    path.join(tmpdir(), "tree-of-life-mirror-route-redirect-"),
  );
  const redirectManifest = await acquireMirror({
    sourceUrl: fixtureOrigin,
    routes: ["/redirect-route"],
    outputRoot: redirectRoot,
  });

  expect(redirectManifest.complete).toBe(false);
  expect(redirectManifest.routes).toEqual([]);
  expect(redirectManifest.failures).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        type: "route",
        message: expect.stringMatching(
          /external.*redirect|redirect.*external/i,
        ),
      }),
    ]),
  );
});

test("does not store an asset redirected to an external final URL", async () => {
  const redirectRoot = await mkdtemp(
    path.join(tmpdir(), "tree-of-life-mirror-asset-redirect-"),
  );
  const redirectManifest = await acquireMirror({
    sourceUrl: fixtureOrigin,
    routes: ["/asset-redirect-page"],
    outputRoot: redirectRoot,
  });

  expect(redirectManifest.complete).toBe(false);
  expect(redirectManifest.routes[0].assets).toEqual([]);
  expect(redirectManifest.failures).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        type: "asset",
        message: expect.stringMatching(
          /external.*redirect|redirect.*external/i,
        ),
      }),
    ]),
  );
});

test("recovers after a malformed sitemap locator and keeps the manifest incomplete", async () => {
  let sitemapOrigin = "";
  const sitemapServer = createServer((request, response) => {
    const pathname = new URL(request.url ?? "/", "http://sitemap.test")
      .pathname;
    response.setHeader("content-type", "text/html; charset=utf-8");
    if (pathname === "/sitemap.xml") {
      response.setHeader("content-type", "application/xml");
      response.end(
        `<urlset><url><loc>%</loc></url><url><loc>${sitemapOrigin}/good</loc></url></urlset>`,
      );
      return;
    }
    if (pathname === "/" || pathname === "/good") {
      response.end(`<!doctype html><p>${pathname}</p>`);
      return;
    }
    response.statusCode = 404;
    response.end("missing");
  });
  await new Promise<void>((resolve) => {
    sitemapServer.listen(0, "127.0.0.1", resolve);
  });
  const address = sitemapServer.address();
  if (!address || typeof address === "string") {
    throw new Error("Sitemap fixture server did not expose a TCP port");
  }
  sitemapOrigin = `http://127.0.0.1:${address.port}`;

  try {
    const sitemapRoot = await mkdtemp(
      path.join(tmpdir(), "tree-of-life-mirror-sitemap-"),
    );
    const sitemapManifest = await acquireMirror({
      sourceUrl: sitemapOrigin,
      outputRoot: sitemapRoot,
    });

    expect(sitemapManifest.routeDiscovery.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          severity: "error",
          locator: "%",
        }),
      ]),
    );
    expect(sitemapManifest.routes.map((entry) => entry.route)).toContain(
      "/good",
    );
    expect(sitemapManifest.complete).toBe(false);
  } finally {
    await new Promise<void>((resolve, reject) => {
      sitemapServer.close((error) => (error ? reject(error) : resolve()));
    });
  }
});

test("marks malformed encoded Webflow templates containing first-party URLs incomplete", async () => {
  const malformedRoot = await mkdtemp(
    path.join(tmpdir(), "tree-of-life-mirror-malformed-template-"),
  );
  const malformedManifest = await acquireMirror({
    sourceUrl: fixtureOrigin,
    routes: ["/malformed-template"],
    outputRoot: malformedRoot,
  });

  expect(malformedManifest.complete).toBe(false);
  expect(malformedManifest.failures).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        type: "template",
        message: expect.stringMatching(/decode.*Webflow template/i),
      }),
    ]),
  );
});

test("rejects an external final redirect while crawling the home route", async () => {
  let sourceOrigin = "";
  const sourceRequests: string[] = [];
  const redirectedServer = createServer((_request, response) => {
    response.setHeader("content-type", "text/html; charset=utf-8");
    response.end(`<a href="${sourceOrigin}/poisoned">Poisoned route</a>`);
  });
  await new Promise<void>((resolve) => {
    redirectedServer.listen(0, "127.0.0.1", resolve);
  });
  const redirectedAddress = redirectedServer.address();
  if (!redirectedAddress || typeof redirectedAddress === "string") {
    throw new Error("Redirect fixture did not expose a TCP port");
  }
  const redirectedOrigin = `http://127.0.0.1:${redirectedAddress.port}`;

  const sourceServer = createServer((request, response) => {
    const pathname = new URL(request.url ?? "/", "http://source.test").pathname;
    sourceRequests.push(pathname);
    if (pathname === "/sitemap.xml") {
      response.statusCode = 404;
      response.end("missing");
      return;
    }
    if (pathname === "/") {
      response.statusCode = 302;
      response.setHeader("location", `${redirectedOrigin}/outside-home`);
      response.end();
      return;
    }
    if (pathname === "/good" || pathname === "/poisoned") {
      response.setHeader("content-type", "text/html; charset=utf-8");
      response.end(`<p>${pathname}</p>`);
      return;
    }
    response.statusCode = 404;
    response.end("missing");
  });
  await new Promise<void>((resolve) => {
    sourceServer.listen(0, "127.0.0.1", resolve);
  });
  const sourceAddress = sourceServer.address();
  if (!sourceAddress || typeof sourceAddress === "string") {
    throw new Error("Source fixture did not expose a TCP port");
  }
  sourceOrigin = `http://127.0.0.1:${sourceAddress.port}`;

  try {
    const discovery = await discoverRoutes({
      sourceUrl: sourceOrigin,
      fallbackRoutes: ["/good"],
    });

    expect(discovery.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          severity: "error",
          url: `${sourceOrigin}/`,
          message: expect.stringMatching(
            /external.*redirect|redirect.*external/i,
          ),
        }),
      ]),
    );
    expect(discovery.routes).not.toContain("/poisoned");
    expect(sourceRequests).not.toContain("/poisoned");
    expect(sourceRequests).toContain("/good");
  } finally {
    await Promise.all(
      [sourceServer, redirectedServer].map(
        (server) =>
          new Promise<void>((resolve, reject) => {
            server.close((error) => (error ? reject(error) : resolve()));
          }),
      ),
    );
  }
});

test("rejects an external final redirect while fetching the sitemap", async () => {
  let sourceOrigin = "";
  const sourceRequests: string[] = [];
  const redirectedServer = createServer((_request, response) => {
    response.setHeader("content-type", "application/xml");
    response.end(
      `<urlset><url><loc>${sourceOrigin}/poisoned</loc></url></urlset>`,
    );
  });
  await new Promise<void>((resolve) => {
    redirectedServer.listen(0, "127.0.0.1", resolve);
  });
  const redirectedAddress = redirectedServer.address();
  if (!redirectedAddress || typeof redirectedAddress === "string") {
    throw new Error("Redirect fixture did not expose a TCP port");
  }
  const redirectedOrigin = `http://127.0.0.1:${redirectedAddress.port}`;

  const sourceServer = createServer((request, response) => {
    const pathname = new URL(request.url ?? "/", "http://source.test").pathname;
    sourceRequests.push(pathname);
    if (pathname === "/sitemap.xml") {
      response.statusCode = 302;
      response.setHeader("location", `${redirectedOrigin}/outside-sitemap`);
      response.end();
      return;
    }
    if (pathname === "/") {
      response.setHeader("content-type", "text/html; charset=utf-8");
      response.end('<a href="/good">Good route</a>');
      return;
    }
    if (pathname === "/good" || pathname === "/poisoned") {
      response.setHeader("content-type", "text/html; charset=utf-8");
      response.end(`<p>${pathname}</p>`);
      return;
    }
    response.statusCode = 404;
    response.end("missing");
  });
  await new Promise<void>((resolve) => {
    sourceServer.listen(0, "127.0.0.1", resolve);
  });
  const sourceAddress = sourceServer.address();
  if (!sourceAddress || typeof sourceAddress === "string") {
    throw new Error("Source fixture did not expose a TCP port");
  }
  sourceOrigin = `http://127.0.0.1:${sourceAddress.port}`;

  try {
    const discovery = await discoverRoutes({
      sourceUrl: sourceOrigin,
      fallbackRoutes: [],
    });

    expect(discovery.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          severity: "error",
          url: `${sourceOrigin}/sitemap.xml`,
          message: expect.stringMatching(
            /external.*redirect|redirect.*external/i,
          ),
        }),
      ]),
    );
    expect(discovery.routes).toContain("/good");
    expect(discovery.routes).not.toContain("/poisoned");
    expect(sourceRequests).not.toContain("/poisoned");
  } finally {
    await Promise.all(
      [sourceServer, redirectedServer].map(
        (server) =>
          new Promise<void>((resolve, reject) => {
            server.close((error) => (error ? reject(error) : resolve()));
          }),
      ),
    );
  }
});
