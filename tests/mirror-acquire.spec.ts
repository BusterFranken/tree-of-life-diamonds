import { expect, test } from "@playwright/test";
import { spawn } from "node:child_process";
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
const ASSIGNED_FIRST_PARTY_URL =
  "https://cdn.prod.website-files.com/site/assigned-runtime.jpg";
const WEBFLOW_COOKIE_CHECK_URL =
  "https://webflow.com/site/third-party-cookie-check.html";
const TURNSTILE_SCRIPT_URL =
  "https://challenges.cloudflare.com/turnstile/v0/api.js";
const WEBFLOW_AJAX_URL = "https://ajax-runtime.example.test/media.json";
const SHADOWED_FALSE_SINK_URLS = [
  "https://shadowed.example.test/parameter-fetch.json",
  "https://shadowed.example.test/window-fetch.json",
  "https://shadowed.example.test/hoisted-fetch.json",
  "https://shadowed.example.test/class-worker.js",
  "https://shadowed.example.test/helper-attr.jpg",
  "https://shadowed.example.test/custom-webflow-ajax.json",
  "https://shadowed.example.test/custom-bundled-ajax.json",
  "https://shadowed.example.test/local-factory.json",
];
const IMPORT_SHADOWED_FETCH_URL =
  "https://shadowed.example.test/import-fetch.json";
const CATALOG_DIAMOND_IMAGE =
  "https://cdn.prod.website-files.com/66a2454845b95aa7ea6a3fa5/67921d382d4baab5694651f3_diamond-placeholderV2-p-1600.png";
const CATALOG_RING_IMAGE =
  "https://cdn.prod.website-files.com/66a2454845b95aa7ea6a3fb9/68d294584826f5f0c6925320_r1.1%20%20%20solitair%20slank-0-p-1600.jpg";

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
  clean?: boolean;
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
        '<!doctype html><html><head><link rel="stylesheet" href="/assets/site.css"></head><body><main>Second route</main></body></html>',
      );
      return;
    }

    if (pathname === "/product/K75400046") {
      response.setHeader("content-type", "text/html; charset=utf-8");
      response.end(`<!doctype html><main>
        <div class="product-layout product-item">
        <div class="title-wrapper">1.06 Carat Round Diamond</div>
        <div class="price-text product-page">€ 8.415,00</div>
        <img src="${CATALOG_DIAMOND_IMAGE}">
        <form data-node-type="commerce-add-to-cart-form" data-commerce-sku-id="fixture-sku-diamond" data-commerce-product-id="fixture-product-diamond"><input id="add-diamond" type="submit"></form>
        <form data-node-type="commerce-add-to-cart-form" data-commerce-sku-id="forged-sku" data-commerce-product-id="forged-product"><input type="submit"></form>
        </div>
        <div class="collection-list-wrapper-2"></div>
      </main>`);
      return;
    }

    if (pathname === "/product/solitair-glad-fijn") {
      response.setHeader("content-type", "text/html; charset=utf-8");
      response.end(`<!doctype html><main>
        <div class="product-layout product-item">
        <div class="title-wrapper-ring">Solitair glad / fijn</div>
        <div class="price-text product-page">€ 775,00</div>
        <img src="${CATALOG_RING_IMAGE}">
        <form data-node-type="commerce-add-to-cart-form" data-commerce-sku-id="fixture-sku-ring" data-commerce-product-id="fixture-product-ring"><select data-node-type="commerce-add-to-cart-option-select"><option value="">Select Size</option>${Array.from({ length: 12 }, (_, index) => `<option value="size-${index + 47}">${index + 47}</option>`).join("")}</select><input id="add-diamond" type="submit"></form>
        </div>
        <div class="collection-list-wrapper-2"></div>
      </main>`);
      return;
    }

    if (pathname === "/product/malformed-catalogue") {
      response.setHeader("content-type", "text/html; charset=utf-8");
      response.end("<!doctype html><main>Malformed product page</main>");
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

    if (pathname === "/branding") {
      response.setHeader("content-type", "text/html; charset=utf-8");
      response.end(`<!doctype html>
        <html data-wf-domain="published.example.webflow.io" data-wf-status="1">
          <body>
            <main>Mirror content</main>
            <a class="w-webflow-badge" href="https://webflow.com?utm_campaign=brandjs">
              <img alt="Made in Webflow" src="/assets/hero.jpg">
            </a>
            <footer>
              <a href="https://www.bramvanvugt.com/" class="footer1_credit-text">Website by Breems</a>
              <a data-class="footer1_credit-text" href="https://www.bramvanvugt.com/">Website by Breems</a>
              <a class="footer1_credit-text" data-href="https://www.bramvanvugt.com/">Website by Breems</a>
              <a data-config="prefix class='footer1_credit-text' suffix" href="https://www.bramvanvugt.com/">Website by Breems</a>
            </footer>
            <script>
              const marker = \` data-wf-domain="runtime-value"\`;
              const template = \`<a class="w-webflow-badge"><span>application data</span></a>\`;
            </script>
          </body>
        </html>`);
      return;
    }

    if (pathname === "/unresolved-request-expressions") {
      response.setHeader("content-type", "text/html; charset=utf-8");
      response.end(`<!doctype html><script>
        const assetName = "hero";
        fetch("/assets/" + assetName + ".jpg");
        fetch(buildUrl());
        const image = document.createElement("img");
        image.src = unresolvedImageUrl;
        const emptyFrame = document.createElement("iframe");
        emptyFrame.src = "";
      </script>`);
      return;
    }

    if (pathname === "/shadowed-module-import") {
      response.setHeader("content-type", "text/html; charset=utf-8");
      response.end(`<!doctype html><script type="module">
        import fetch from "data:text/javascript,export default () => {}";
        fetch("${IMPORT_SHADOWED_FETCH_URL}");
      </script>`);
      return;
    }

    if (pathname === "/reassigned-dataflow") {
      response.setHeader("content-type", "text/html; charset=utf-8");
      response.end(`<!doctype html><script>
        let runtimeUrl = "/assets/known.jpg";
        runtimeUrl = buildUrl();
        fetch(runtimeUrl);

        let actualImage = {};
        actualImage = document.createElement("img");
        actualImage.src = "/assets/actual.jpg";

        let staleImage = document.createElement("img");
        staleImage = {};
        staleImage.src = "https://external.example/not-a-dom-request.jpg";

        let conditionalUrl = "/assets/conditional-a.jpg";
        if (condition) conditionalUrl = "/assets/conditional-b.jpg";
        fetch(conditionalUrl);

        let conditionalImage = {};
        if (condition) conditionalImage = document.createElement("img");
        conditionalImage.src = "https://external.example/conditional-dom.jpg";

        let conditionallyClearedImage = document.createElement("img");
        if (condition) conditionallyClearedImage = {};
        conditionallyClearedImage.src = "https://external.example/conditional-object.jpg";

        let trie = this;
        if (condition) trie = trie.getChildTrie("segment");
        trie.data = "https://external.example/not-a-dom-data-property.json";
      </script>`);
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
        let assignedImage;
        (assignedImage = document.createElement("img")).src = "${ASSIGNED_FIRST_PARTY_URL}";
        let cookieFrame;
        (cookieFrame = window.document.createElement("iframe")).src = "${WEBFLOW_COOKIE_CHECK_URL}";
        let turnstileScript;
        (turnstileScript = document.createElement("script")).src = "${TURNSTILE_SCRIPT_URL}";
        const webflowModules = {
          64054: function(e, t, n) {
            const r = n(43949);
            r.define("forms", e.exports = function(e, t) {
              e.ajax({ url: "${WEBFLOW_AJAX_URL}", dataType: "json" });
            });
          }
        };
        function customApi(fetch) { fetch("${SHADOWED_FALSE_SINK_URLS[0]}"); }
        function customWindow(window) { window.fetch("${SHADOWED_FALSE_SINK_URLS[1]}"); }
        function customHoistedFetch() {
          fetch("${SHADOWED_FALSE_SINK_URLS[2]}");
          function fetch() {}
        }
        function customWorker() {
          new Worker("${SHADOWED_FALSE_SINK_URLS[3]}");
          class Worker {}
        }
        const helper = { attr() {} };
        helper.attr("src", "${SHADOWED_FALSE_SINK_URLS[4]}");
        function customWebflowFactory() {
          const Webflow = { define() {} };
          Webflow.define("forms", function(e) {
            e.ajax({ url: "${SHADOWED_FALSE_SINK_URLS[5]}" });
          });
          const custom = { define() {} };
          custom.define("forms", e.exports = function(e) {
            e.ajax({ url: "${SHADOWED_FALSE_SINK_URLS[6]}" });
          });
          function localFactory() { return { define() {} }; }
          const local = localFactory(43949);
          local.define("forms", module.exports = function($) {
            $.ajax({ url: "${SHADOWED_FALSE_SINK_URLS[7]}" });
          });
        }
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
      "/assets/known.jpg": {
        contentType: "image/jpeg",
        body: "stale-known-image",
      },
      "/assets/actual.jpg": {
        contentType: "image/jpeg",
        body: "actual-image",
      },
      "/assets/conditional-a.jpg": {
        contentType: "image/jpeg",
        body: "conditional-a-image",
      },
      "/assets/conditional-b.jpg": {
        contentType: "image/jpeg",
        body: "conditional-b-image",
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
        "webflow.com",
        "challenges.cloudflare.com",
        "ajax-runtime.example.test",
        "shadowed.example.test",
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
  expect(html.indexOf('.css"')).toBeLessThan(
    html.search(/src="assets\/[a-f0-9]{64}\.js"/),
  );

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

test("installs one local commerce adapter immediately after every captured head and before Webflow", async () => {
  // Removing the per-route installation, duplicating it, or placing it after captured runtime scripts must fail this contract.
  for (const route of manifest.routes) {
    const html = await readFile(
      path.join(outputRoot, "site", route.html),
      "utf8",
    );
    const adapterTag =
      '<script src="/local-commerce/local-commerce.js" data-local-commerce="true"></script>';

    expect(html.match(/data-local-commerce="true"/g)).toHaveLength(1);
    expect(html).toMatch(
      new RegExp(
        `<head[^>]*>${adapterTag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`,
        "i",
      ),
    );
    const capturedRuntimeIndex = html.search(
      /<script\b(?![^>]*data-local-commerce)/i,
    );
    if (capturedRuntimeIndex !== -1) {
      expect(html.indexOf(adapterTag)).toBeLessThan(capturedRuntimeIndex);
    }
  }
});

test("copies the committed browser source as the generated local commerce asset", async () => {
  // A stale generated browser file must not diverge from the reviewed source installed by acquisition.
  const [source, generated] = await Promise.all([
    readFile(path.resolve("scripts/mirror/client/local-commerce.js"), "utf8"),
    readFile(
      path.join(outputRoot, "site/local-commerce/local-commerce.js"),
      "utf8",
    ),
  ]);

  expect(generated).toBe(source);
});

test("installer is idempotent and leaves raw-text lookalikes byte-for-byte intact", async () => {
  // Whole-document replacement would corrupt or mistake lookalikes inside script, style, textarea, or title bodies.
  const installerRoot = await mkdtemp(
    path.join(tmpdir(), "tree-of-life-local-commerce-installer-"),
  );
  const siteRoot = path.join(installerRoot, "site");
  const clientSourcePath = path.join(installerRoot, "local-commerce.js");
  const routePath = path.join(siteRoot, "raw-text/index.html");
  const lookalike =
    '<script src="/local-commerce/local-commerce.js" data-local-commerce="true"></script>';
  const scriptLookalike = lookalike.replace("</script>", "<\\/script>");
  const input = `<!doctype html><html><head><title>${lookalike}</title><script>const lookalike = ${JSON.stringify(scriptLookalike)};</script><style>/* ${lookalike} */</style></head><body><textarea>${lookalike}</textarea></body></html>`;
  const expected = input.replace("<head>", `<head>${lookalike}`);
  await mkdir(path.dirname(routePath), { recursive: true });
  await writeFile(routePath, input);
  await writeFile(clientSourcePath, "window.fixtureLocalCommerce = true;\n");

  const installerUrl = pathToFileURL(
    path.resolve("scripts/mirror/install-local-commerce.mjs"),
  ).href;
  const { installLocalCommerce } = (await import(installerUrl)) as {
    installLocalCommerce: (options: {
      siteRoot: string;
      routes: Array<{ html: string }>;
      clientSourcePath: string;
    }) => Promise<void>;
  };
  const options = {
    siteRoot,
    routes: [{ html: "raw-text/index.html" }],
    clientSourcePath,
  };
  await installLocalCommerce(options);
  const once = await readFile(routePath, "utf8");
  await installLocalCommerce(options);
  const twice = await readFile(routePath, "utf8");

  expect(once).toBe(expected);
  expect(twice).toBe(expected);
  await expect(
    readFile(path.join(siteRoot, "local-commerce/local-commerce.js"), "utf8"),
  ).resolves.toBe("window.fixtureLocalCommerce = true;\n");
});

test("installer preserves marker-like text inside unrelated script attributes", async () => {
  // Searching the serialized opening tag can mistake quoted attribute text for a real adapter marker and delete the script.
  const installerRoot = await mkdtemp(
    path.join(tmpdir(), "tree-of-life-local-commerce-hostile-attribute-"),
  );
  const siteRoot = path.join(installerRoot, "site");
  const clientSourcePath = path.join(installerRoot, "local-commerce.js");
  const routePath = path.join(siteRoot, "hostile/index.html");
  const adapter =
    '<script src="/local-commerce/local-commerce.js" data-local-commerce="true"></script>';
  const unrelated =
    '<script src="/unrelated.js" data-note=\'hostile data-local-commerce="true" suffix\'></script>';
  const ambiguousDuplicate =
    '<script src="/ambiguous.js" data-local-commerce="true" DATA-LOCAL-COMMERCE="false"></script>';
  const validCaseInsensitiveMarker =
    '<script src="/stale-adapter.js" DATA-LOCAL-COMMERCE="TRUE"></script>';
  const input = `<!doctype html><html><head>${unrelated}${ambiguousDuplicate}${validCaseInsensitiveMarker}</head><body></body></html>`;
  const expected = input
    .replace("<head>", `<head>${adapter}`)
    .replace(validCaseInsensitiveMarker, "");
  await mkdir(path.dirname(routePath), { recursive: true });
  await writeFile(routePath, input);
  await writeFile(clientSourcePath, "window.fixtureLocalCommerce = true;\n");

  const installerUrl = pathToFileURL(
    path.resolve("scripts/mirror/install-local-commerce.mjs"),
  ).href;
  const { installLocalCommerce } = (await import(installerUrl)) as {
    installLocalCommerce: (options: {
      siteRoot: string;
      routes: Array<{ html: string }>;
      clientSourcePath: string;
    }) => Promise<void>;
  };
  const options = {
    siteRoot,
    routes: [{ html: "hostile/index.html" }],
    clientSourcePath,
  };

  await installLocalCommerce(options);
  expect(await readFile(routePath, "utf8")).toBe(expected);
  await installLocalCommerce(options);
  expect(await readFile(routePath, "utf8")).toBe(expected);
});

test("installer removes only the executable three-marker quotation script on the canonical route", async () => {
  // Broad marker deletion would corrupt application data or other raw-text bodies, while route-agnostic deletion would alter unrelated captures.
  const installerRoot = await mkdtemp(
    path.join(tmpdir(), "tree-of-life-local-commerce-quotation-script-"),
  );
  const siteRoot = path.join(installerRoot, "site");
  const clientSourcePath = path.join(installerRoot, "local-commerce.js");
  const quotationPath = path.join(siteRoot, "request-for-quotation/index.html");
  const unrelatedPath = path.join(siteRoot, "unrelated/index.html");
  const adapter =
    '<script src="/local-commerce/local-commerce.js" data-local-commerce="true"></script>';
  const markerText =
    "function renderCartItems() {} #quotation-form .selected-products-summary new MutationObserver";
  const obsolete = `<script>\n${markerText}\n</script>`;
  const partial =
    "<script>function renderCartItems() {} new MutationObserver</script>";
  const applicationData = `<script type="application/json">${JSON.stringify({ markerText })}</script>`;
  const rawText = `<title>${markerText}</title><style>/* ${markerText} */</style><textarea>${markerText}</textarea>`;
  const input = `<!doctype html><html><head>${partial}${applicationData}${rawText}</head><body>${obsolete}</body></html>`;
  const expectedQuotation = input
    .replace("<head>", `<head>${adapter}`)
    .replace(obsolete, "");
  const expectedUnrelated = input.replace("<head>", `<head>${adapter}`);
  await mkdir(path.dirname(quotationPath), { recursive: true });
  await mkdir(path.dirname(unrelatedPath), { recursive: true });
  await writeFile(quotationPath, input);
  await writeFile(unrelatedPath, input);
  await writeFile(clientSourcePath, "window.fixtureLocalCommerce = true;\n");

  const installerUrl = pathToFileURL(
    path.resolve("scripts/mirror/install-local-commerce.mjs"),
  ).href;
  const { installLocalCommerce } = (await import(installerUrl)) as {
    installLocalCommerce: (options: {
      siteRoot: string;
      routes: Array<{ route: string; html: string }>;
      clientSourcePath: string;
    }) => Promise<void>;
  };
  const options = {
    siteRoot,
    routes: [
      {
        route: "/request-for-quotation",
        html: "request-for-quotation/index.html",
      },
      { route: "/unrelated", html: "unrelated/index.html" },
    ],
    clientSourcePath,
  };

  await installLocalCommerce(options);
  expect(await readFile(quotationPath, "utf8")).toBe(expectedQuotation);
  expect(await readFile(unrelatedPath, "utf8")).toBe(expectedUnrelated);
  await installLocalCommerce(options);
  expect(await readFile(quotationPath, "utf8")).toBe(expectedQuotation);
  expect(await readFile(unrelatedPath, "utf8")).toBe(expectedUnrelated);
});

test("installer CLI refreshes generated routes from an explicit manifest", async () => {
  // A package command that points at an export-only module would exit successfully without installing the reviewed adapter anywhere.
  const installerRoot = await mkdtemp(
    path.join(tmpdir(), "tree-of-life-local-commerce-cli-"),
  );
  const siteRoot = path.join(installerRoot, "site");
  const routePath = path.join(siteRoot, "request-for-quotation/index.html");
  const manifestPath = path.join(installerRoot, "manifest.json");
  const clientSourcePath = path.join(installerRoot, "local-commerce.js");
  await mkdir(path.dirname(routePath), { recursive: true });
  await writeFile(
    routePath,
    "<!doctype html><html><head></head><body>Quotation</body></html>",
  );
  await writeFile(
    manifestPath,
    JSON.stringify({
      routes: [
        {
          route: "/request-for-quotation",
          html: "request-for-quotation/index.html",
        },
      ],
    }),
  );
  await writeFile(clientSourcePath, "window.cliAdapter = true;\n");

  const child = spawn(
    process.execPath,
    [
      path.resolve("scripts/mirror/install-local-commerce.mjs"),
      "--root",
      siteRoot,
      "--manifest",
      manifestPath,
      "--client",
      clientSourcePath,
    ],
    { stdio: ["ignore", "pipe", "pipe"] },
  );
  let stderr = "";
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk: string) => {
    stderr += chunk;
  });
  const exitCode = await new Promise<number | null>((resolve, reject) => {
    child.once("error", reject);
    child.once("close", resolve);
  });

  expect({ exitCode, stderr }).toEqual({ exitCode: 0, stderr: "" });
  await expect(readFile(routePath, "utf8")).resolves.toContain(
    'data-local-commerce="true"',
  );
  await expect(
    readFile(path.join(siteRoot, "local-commerce/local-commerce.js"), "utf8"),
  ).resolves.toBe("window.cliAdapter = true;\n");
});

test("fails closed when the captured quotation shell cannot generate the synthetic account page", async () => {
  // A source markup change must never publish a complete manifest entry for an account file that was not written.
  const malformedRoot = await mkdtemp(
    path.join(tmpdir(), "tree-of-life-account-shell-malformed-"),
  );
  const malformed = await acquireMirror({
    sourceUrl: fixtureOrigin,
    routes: ["/request-for-quotation"],
    outputRoot: malformedRoot,
    fetchImpl: async (input, init) => {
      const url = new URL(input instanceof URL ? input.href : String(input));
      if (url.pathname === "/request-for-quotation") {
        return new Response(
          "<!doctype html><html><head></head><body><main>Changed shell</main></body></html>",
          {
            status: 200,
            headers: { "content-type": "text/html; charset=utf-8" },
          },
        );
      }
      return fetch(input, init);
    },
  });

  expect(malformed.complete).toBe(false);
  expect(malformed.routes.some((route) => route.route === "/account")).toBe(
    false,
  );
  expect(malformed.failures).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ type: "account-page", route: "/account" }),
    ]),
  );
  await expect(
    access(path.join(malformedRoot, "site/account/index.html")),
  ).rejects.toThrow();
});

test("writes a local commerce catalogue only for supplied product routes with local image paths", async () => {
  const catalogueRoot = await mkdtemp(
    path.join(tmpdir(), "tree-of-life-mirror-local-commerce-"),
  );
  const catalogueManifest = await acquireMirror({
    sourceUrl: fixtureOrigin,
    routes: ["/product/K75400046", "/product/solitair-glad-fijn"],
    outputRoot: catalogueRoot,
  });
  const catalogue = JSON.parse(
    await readFile(
      path.join(catalogueRoot, "site/local-commerce/catalog.json"),
      "utf8",
    ),
  ) as { products: Array<{ slug: string; imagePath: string }> };

  expect(catalogueManifest.complete).toBe(true);
  expect(catalogue.products.map((product) => product.slug)).toEqual([
    "K75400046",
    "solitair-glad-fijn",
  ]);
  await Promise.all(
    catalogue.products.map((product) =>
      access(path.join(catalogueRoot, "site", product.imagePath)),
    ),
  );
});

test("records a local-commerce failure and removes a stale catalogue for malformed product markup", async () => {
  const malformedRoot = await mkdtemp(
    path.join(tmpdir(), "tree-of-life-mirror-local-commerce-malformed-"),
  );
  const staleCatalogue = path.join(
    malformedRoot,
    "site/local-commerce/catalog.json",
  );
  await mkdir(path.dirname(staleCatalogue), { recursive: true });
  await writeFile(staleCatalogue, JSON.stringify({ version: 1, products: [] }));
  const malformedManifest = await acquireMirror({
    sourceUrl: fixtureOrigin,
    routes: ["/product/K75400046"],
    outputRoot: malformedRoot,
    clean: false,
    fetchImpl: async (input, init) => {
      const url = new URL(input instanceof URL ? input.href : String(input));
      if (url.pathname === "/product/K75400046") {
        return new Response(
          "<!doctype html><main>Malformed product page</main>",
          {
            status: 200,
            headers: { "content-type": "text/html; charset=utf-8" },
          },
        );
      }
      return fetch(input, init);
    },
  });

  expect(malformedManifest.complete).toBe(false);
  expect(malformedManifest.failures).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ type: "local-commerce" }),
    ]),
  );
  await expect(access(staleCatalogue)).rejects.toThrow();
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

test("removes Webflow branding triggers and static badge markup from captured pages", async () => {
  const brandingRoot = await mkdtemp(
    path.join(tmpdir(), "tree-of-life-mirror-branding-"),
  );
  const brandingManifest = await acquireMirror({
    sourceUrl: fixtureOrigin,
    routes: ["/branding"],
    outputRoot: brandingRoot,
  });
  const html = await readFile(
    path.join(brandingRoot, "site", "branding", "index.html"),
    "utf8",
  );

  expect(brandingManifest.complete).toBe(true);
  expect(html).toContain("Mirror content");
  expect(html.match(/<html\b[^>]*>/i)?.[0]).not.toMatch(
    /\bdata-wf-(?:domain|status)\s*=/i,
  );
  expect(html).not.toMatch(
    /<a\b[^>]*\bw-webflow-badge\b[^>]*\b(?:href|data-href)\s*=/i,
  );
  expect(html).not.toMatch(/<img\b[^>]*\bmade in webflow\b/i);
  expect(html).toContain(
    '<a href="https://www.eigenvector.pro" class="footer1_credit-text">Website by Buster</a>',
  );
  expect(html).toContain(
    '<a data-class="footer1_credit-text" href="https://www.bramvanvugt.com/">Website by Breems</a>',
  );
  expect(html).toContain(
    '<a class="footer1_credit-text" data-href="https://www.bramvanvugt.com/">Website by Breems</a>',
  );
  expect(html).toContain(
    '<a data-config="prefix class=\'footer1_credit-text\' suffix" href="https://www.bramvanvugt.com/">Website by Breems</a>',
  );
  expect(html).toContain('const marker = ` data-wf-domain="runtime-value"`;');
  expect(html).toContain(
    'const template = `<a class="w-webflow-badge"><span>application data</span></a>`;',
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
    ASSIGNED_FIRST_PARTY_URL,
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

test("recognizes assignment-derived DOM and Webflow jQuery request sinks", async () => {
  const route = manifest.routes.find((entry) => entry.route === "/");
  const runtime = route?.assets.find((asset) =>
    asset.url.endsWith("/assets/webflow.js"),
  );
  expect(runtime).toBeTruthy();

  const javascript = await readFile(
    path.join(outputRoot, "site", runtime!.localPath),
    "utf8",
  );
  expect(javascript).not.toContain(ASSIGNED_FIRST_PARTY_URL);
  expect(javascript).toMatch(
    /\(assignedImage = document\.createElement\("img"\)\)\.src = "\/assets\/[a-f0-9]{64}\.jpg"/,
  );
  expect(runtime?.dependencies).toContain(ASSIGNED_FIRST_PARTY_URL);
  for (const url of [
    WEBFLOW_COOKIE_CHECK_URL,
    TURNSTILE_SCRIPT_URL,
    WEBFLOW_AJAX_URL,
  ]) {
    expect(route?.externalDependencies).toContainEqual({
      type: "javascript:url",
      url,
    });
  }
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

test("does not treat shadowed browser globals or arbitrary attr methods as request sinks", async () => {
  const route = manifest.routes.find((entry) => entry.route === "/");
  const runtime = route?.assets.find((asset) =>
    asset.url.endsWith("/assets/webflow.js"),
  );
  const javascript = await readFile(
    path.join(outputRoot, "site", runtime!.localPath),
    "utf8",
  );

  for (const url of SHADOWED_FALSE_SINK_URLS) {
    expect(javascript).toContain(url);
    expect(route?.externalDependencies).not.toContainEqual(
      expect.objectContaining({ url }),
    );
  }
});

test("does not treat an imported fetch binding as the browser global", async () => {
  const moduleRoot = await mkdtemp(
    path.join(tmpdir(), "tree-of-life-mirror-import-shadow-"),
  );
  const moduleManifest = await acquireMirror({
    sourceUrl: fixtureOrigin,
    routes: ["/shadowed-module-import"],
    outputRoot: moduleRoot,
  });
  const html = await readFile(
    path.join(moduleRoot, "site/shadowed-module-import/index.html"),
    "utf8",
  );

  expect(moduleManifest.complete).toBe(true);
  expect(moduleManifest.failures).toEqual([]);
  expect(html).toContain(IMPORT_SHADOWED_FETCH_URL);
  expect(moduleManifest.routes[0].externalDependencies).not.toContainEqual(
    expect.objectContaining({ url: IMPORT_SHADOWED_FETCH_URL }),
  );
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

test("marks every unresolved recognized request expression incomplete", async () => {
  const unresolvedRoot = await mkdtemp(
    path.join(tmpdir(), "tree-of-life-mirror-unresolved-requests-"),
  );
  const unresolvedManifest = await acquireMirror({
    sourceUrl: fixtureOrigin,
    routes: ["/unresolved-request-expressions"],
    outputRoot: unresolvedRoot,
  });

  expect(unresolvedManifest.complete).toBe(false);
  expect(unresolvedManifest.failures).toHaveLength(3);
  expect(unresolvedManifest.failures).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        type: "javascript",
        message: expect.stringMatching(/unresolved.*request sink/i),
      }),
    ]),
  );
});

test("uses the latest safe direct assignment for URL and DOM receiver dataflow", async () => {
  const dataflowRoot = await mkdtemp(
    path.join(tmpdir(), "tree-of-life-mirror-reassigned-dataflow-"),
  );
  const dataflowManifest = await acquireMirror({
    sourceUrl: fixtureOrigin,
    routes: ["/reassigned-dataflow"],
    outputRoot: dataflowRoot,
  });
  const html = await readFile(
    path.join(dataflowRoot, "site/reassigned-dataflow/index.html"),
    "utf8",
  );
  const route = dataflowManifest.routes[0];

  expect(dataflowManifest.complete).toBe(false);
  expect(dataflowManifest.failures).toHaveLength(4);
  expect(dataflowManifest.failures).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        type: "javascript",
        message: expect.stringMatching(/unresolved.*request sink/i),
      }),
      expect.objectContaining({
        type: "javascript",
        message: expect.stringMatching(/ambiguous.*receiver/i),
      }),
    ]),
  );
  expect(route.assets).not.toContainEqual(
    expect.objectContaining({ url: `${fixtureOrigin}/assets/known.jpg` }),
  );
  expect(route.assets).toContainEqual(
    expect.objectContaining({ url: `${fixtureOrigin}/assets/actual.jpg` }),
  );
  expect(route.assets).not.toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        url: `${fixtureOrigin}/assets/conditional-a.jpg`,
      }),
      expect.objectContaining({
        url: `${fixtureOrigin}/assets/conditional-b.jpg`,
      }),
    ]),
  );
  expect(html).toMatch(/actualImage\.src = "\.\.\/assets\/[a-f0-9]{64}\.jpg"/);
  expect(route.externalDependencies).not.toContainEqual(
    expect.objectContaining({
      url: "https://external.example/not-a-dom-request.jpg",
    }),
  );
  expect(route.externalDependencies).not.toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        url: "https://external.example/conditional-dom.jpg",
      }),
      expect.objectContaining({
        url: "https://external.example/conditional-object.jpg",
      }),
      expect.objectContaining({
        url: "https://external.example/not-a-dom-data-property.json",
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
