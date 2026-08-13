import { expect, test } from "@playwright/test";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const ACCOUNT_CLIENT_TAG =
  '<script src="/local-account/local-account.js" data-local-account="true"></script>';
const APPROVED_DESCRIPTION =
  "Discover and preserve the documented journeys of the natural diamonds that matter to you.";
const KNOWN_RUNTIME_FAILURE_OFFSETS = [
  118769, 146482, 147154, 151920, 353959, 356610, 356700, 356728, 356886,
];

type InstallLocalCommerce = (options: {
  siteRoot: string;
  routes: Array<{ route: string; html: string }>;
  clientSourcePath: string;
  accountClientSourcePath: string;
}) => Promise<void>;

type RenderAccountPage = (options: { shellHtml: string }) => string;

function shell({ nested = false }: { nested?: boolean } = {}) {
  const prefix = nested ? "../../" : "";
  return `<!doctype html><html><head><link rel="stylesheet" href="${prefix}assets/captured.css"><script src="${prefix}assets/webflow.js"></script></head><body><header data-captured-header="true">Captured header</header><main class="main-wrapper"><p>Captured route body</p></main><footer data-captured-footer="true">Captured footer</footer><div class="navbar2_button-wrapper"><div data-node-type="commerce-cart-wrapper"><a id="open-cart" data-node-type="commerce-cart-open-link" href="#">Cart</a></div></div></body></html>`;
}

function controlText(markup: string) {
  return markup
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

async function loadInstaller(): Promise<InstallLocalCommerce> {
  const installerUrl = pathToFileURL(
    path.resolve("scripts/mirror/install-local-commerce.mjs"),
  ).href;
  const installerModule = (await import(installerUrl)) as {
    installLocalCommerce: InstallLocalCommerce;
  };
  return installerModule.installLocalCommerce;
}

async function loadAccountRenderer(): Promise<RenderAccountPage> {
  const accountPageUrl = pathToFileURL(
    path.resolve("scripts/mirror/account-page.mjs"),
  ).href;
  const accountPageModule = (await import(accountPageUrl)) as {
    renderAccountPage: RenderAccountPage;
  };
  return accountPageModule.renderAccountPage;
}

async function makeFixture() {
  const root = await mkdtemp(
    path.join(tmpdir(), "tree-of-life-account-install-"),
  );
  const siteRoot = path.join(root, "site");
  const clientSourcePath = path.join(root, "local-commerce.js");
  const accountClientSourcePath = path.join(root, "local-account.js");
  const routes = [
    { route: "/", html: "index.html" },
    {
      route: "/request-for-quotation",
      html: "request-for-quotation/index.html",
    },
    { route: "/product/nested", html: "product/nested/index.html" },
  ];

  await Promise.all(
    routes.map(async ({ html }) => {
      const target = path.join(siteRoot, html);
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, shell({ nested: html.includes("/") }));
    }),
  );
  await writeFile(clientSourcePath, "window.fixtureCommerce = true;\n");
  await writeFile(accountClientSourcePath, "window.fixtureAccount = true;\n");

  return { accountClientSourcePath, clientSourcePath, root, routes, siteRoot };
}

test("installs one source-styled account control immediately before the exact cart opener on root and nested routes", async () => {
  // Guards against a visually plausible account link being installed elsewhere in the header, duplicated, or broken below the root route.
  const fixture = await makeFixture();
  const installLocalCommerce = await loadInstaller();

  await installLocalCommerce({
    siteRoot: fixture.siteRoot,
    routes: fixture.routes,
    clientSourcePath: fixture.clientSourcePath,
    accountClientSourcePath: fixture.accountClientSourcePath,
  });

  for (const route of fixture.routes) {
    const html = await readFile(
      path.join(fixture.siteRoot, route.html),
      "utf8",
    );
    const nav = html.match(
      /<a\b(?=[^>]*\bdata-local-account-nav="true")(?=[^>]*\bhref="\/account")[^>]*>[\s\S]*?<svg\b[\s\S]*?<\/a>/i,
    );

    expect(nav, route.route).not.toBeNull();
    expect(nav?.[0]).toContain("Login");
    expect(
      html.match(/data-local-account-nav="true"/g),
      route.route,
    ).toHaveLength(1);
    expect(html).toMatch(
      /data-local-account-nav="true"[\s\S]*?<\/a>\s*<div\b[^>]*data-node-type="commerce-cart-wrapper"[^>]*>\s*<a\b[^>]*id="open-cart"[^>]*data-node-type="commerce-cart-open-link"/i,
    );
  }
});

test("installs one early absolute account client and copies the reviewed source byte-for-byte", async () => {
  // Guards against nested pages resolving the client incorrectly, a stale generated client, or account code loading after captured Webflow runtime.
  const fixture = await makeFixture();
  const installLocalCommerce = await loadInstaller();

  await installLocalCommerce({
    siteRoot: fixture.siteRoot,
    routes: fixture.routes,
    clientSourcePath: fixture.clientSourcePath,
    accountClientSourcePath: fixture.accountClientSourcePath,
  });

  for (const route of fixture.routes) {
    const html = await readFile(
      path.join(fixture.siteRoot, route.html),
      "utf8",
    );
    expect(html.match(/data-local-account="true"/g), route.route).toHaveLength(
      1,
    );
    expect(html).toContain(ACCOUNT_CLIENT_TAG);
    expect(html.indexOf(ACCOUNT_CLIENT_TAG), route.route).toBeLessThan(
      html.search(/<script\b[^>]*\bsrc="(?:\.\.\/)*assets\/webflow\.js"/i),
    );
  }

  await expect(
    readFile(
      path.join(fixture.siteRoot, "local-account/local-account.js"),
      "utf8",
    ),
  ).resolves.toBe("window.fixtureAccount = true;\n");
});

test("renders the account route from the quotation shell with shared chrome and the approved collection hierarchy", async () => {
  // Guards against a detached dashboard page, invented copy, duplicate collection actions, and arbitrary typography replacing captured source classes.
  const renderAccountPage = await loadAccountRenderer();
  const quotationShell = `<!doctype html><html><head><title>Request for quotation</title><link rel="stylesheet" href="assets/captured-first.css"><link rel="stylesheet" href="assets/captured-second.css"></head><body><header data-captured-header="true"><a href="/request-for-quotation" aria-current="page">Request for quotation</a>Captured header</header><main class="main-wrapper"><section>Quotation content</section></main><footer data-captured-footer="true">Captured footer</footer><script>function renderCartItems(){}; const selector = "#quotation-form .selected-products-summary"; new MutationObserver(renderCartItems);</script></body></html>`;
  const html = renderAccountPage({ shellHtml: quotationShell });

  expect(html).toContain('<header data-captured-header="true">');
  expect(html).toContain("Captured header</header>");
  expect(html).toContain(
    '<footer data-captured-footer="true">Captured footer</footer>',
  );
  expect(html.indexOf("captured-first.css")).toBeLessThan(
    html.indexOf("captured-second.css"),
  );
  expect(html).toContain('data-local-account-page="true"');
  expect(html.match(/<h1\b[^>]*>My Diamonds<\/h1>/g)).toHaveLength(1);
  expect(html).toContain(APPROVED_DESCRIPTION);
  expect(html).toContain("<title>My Diamonds</title>");
  expect(html).not.toContain('aria-current="page"');
  expect(html).not.toContain("function renderCartItems()");
  expect(html).not.toContain("new MutationObserver");
  expect(html).not.toContain("Your provenance collection");
  const diamondControls = Array.from(
    html.matchAll(/<(a|button)\b[^>]*>([\s\S]*?)<\/\1>/gi),
  ).filter((match) =>
    /^\+?\s*Add (?:another|your first) diamond$/i.test(controlText(match[0])),
  );
  expect(diamondControls).toHaveLength(1);
  expect(html.match(/data-account-add\b/g)).toHaveLength(1);
  expect(html).toMatch(/<h1\b[^>]*class="[^"]*\bh2\b/);
  expect(html).toMatch(/class="[^"]*\btext-size-medium\b[^"]*"/);

  const fixture = await makeFixture();
  const installLocalCommerce = await loadInstaller();
  await installLocalCommerce({
    siteRoot: fixture.siteRoot,
    routes: fixture.routes,
    clientSourcePath: fixture.clientSourcePath,
    accountClientSourcePath: fixture.accountClientSourcePath,
  });
  const generated = await readFile(
    path.join(fixture.siteRoot, "account/index.html"),
    "utf8",
  );
  expect(generated).toContain('data-local-account-page="true"');
  expect(generated).toContain('data-captured-header="true"');
  expect(generated).toContain('data-captured-footer="true"');
  expect(generated).toContain(ACCOUNT_CLIENT_TAG);
});

test("selects the real shell main and footer instead of tag lookalikes inside raw text", async () => {
  // Guards against executable or template text redirecting account-page splicing into application data.
  const renderAccountPage = await loadAccountRenderer();
  const decoy = `<main class="main-wrapper"><p>Script decoy</p></main><footer>Script footer</footer>`;
  const quotationShell = `<!doctype html><html><head><script>const template = ${JSON.stringify(decoy)};</script><template>${decoy}</template></head><body><header data-captured-header="true">Captured header</header><main class="main-wrapper"><section>Real quotation content</section></main><footer data-captured-footer="true">Captured footer</footer></body></html>`;

  const html = renderAccountPage({ shellHtml: quotationShell });

  expect(html).toContain(
    `<script>const template = ${JSON.stringify(decoy)};</script>`,
  );
  expect(html).toContain(`<template>${decoy}</template>`);
  expect(html).toContain('data-captured-header="true"');
  expect(html).toContain('data-captured-footer="true"');
  expect(html.match(/data-local-account-page="true"/g)).toHaveLength(1);
  expect(html).not.toContain("Real quotation content");
});

test("preserves a captured footer nested inside main while replacing only route content", async () => {
  // Guards the published Webflow shell shape where the shared footer is a descendant of the route main.
  const renderAccountPage = await loadAccountRenderer();
  const quotationShell = `<!doctype html><html><head><title>Request for quotation</title></head><body><header>Header</header><main class="main-wrapper"><section>Quotation content</section><footer data-captured-footer="true">Captured footer</footer></main></body></html>`;

  const html = renderAccountPage({ shellHtml: quotationShell });

  expect(html).toContain('data-local-account-page="true"');
  expect(html).toContain(
    '<footer data-captured-footer="true">Captured footer</footer>',
  );
  expect(html).not.toContain("Quotation content");
});

test("is idempotent while preserving marker-like raw text and fails closed on ambiguous account markers", async () => {
  // Guards against serialized-string replacement corrupting executable/application data and against a hostile duplicate marker silently selecting the wrong script.
  const fixture = await makeFixture();
  const installLocalCommerce = await loadInstaller();
  const route = { route: "/raw-text", html: "raw-text/index.html" };
  const routePath = path.join(fixture.siteRoot, route.html);
  const lookalike = ACCOUNT_CLIENT_TAG.replace("</script>", "<\\/script>");
  const input = `<!doctype html><html><head><title>${ACCOUNT_CLIENT_TAG}</title><script>const accountTag = ${JSON.stringify(lookalike)};</script><style>/* ${ACCOUNT_CLIENT_TAG} */</style><script src="/stale-account.js" data-local-account="true"></script><script src="/assets/webflow.js"></script></head><body><textarea>${ACCOUNT_CLIENT_TAG}</textarea><div data-node-type="commerce-cart-wrapper"><a id="open-cart" data-node-type="commerce-cart-open-link" href="#">Cart</a></div></body></html>`;
  await mkdir(path.dirname(routePath), { recursive: true });
  await writeFile(routePath, input);
  const options = {
    siteRoot: fixture.siteRoot,
    routes: [route],
    clientSourcePath: fixture.clientSourcePath,
    accountClientSourcePath: fixture.accountClientSourcePath,
  };

  await installLocalCommerce(options);
  const once = await readFile(routePath, "utf8");
  await installLocalCommerce(options);
  const twice = await readFile(routePath, "utf8");

  expect(twice).toBe(once);
  expect(once).toContain(`const accountTag = ${JSON.stringify(lookalike)};`);
  expect(once).toContain(`<textarea>${ACCOUNT_CLIENT_TAG}</textarea>`);

  const hostileRoute = { route: "/hostile", html: "hostile/index.html" };
  const hostilePath = path.join(fixture.siteRoot, hostileRoute.html);
  const hostile = `<!doctype html><html><head><script src="/ambiguous.js" data-local-account="true" DATA-LOCAL-ACCOUNT="false"></script></head><body><div data-node-type="commerce-cart-wrapper"><a id="open-cart" data-node-type="commerce-cart-open-link" href="#">Cart</a></div></body></html>`;
  await mkdir(path.dirname(hostilePath), { recursive: true });
  await writeFile(hostilePath, hostile);

  await expect(
    installLocalCommerce({ ...options, routes: [hostileRoute] }),
  ).rejects.toThrow(/ambiguous.*account/i);
  await expect(readFile(hostilePath, "utf8")).resolves.toBe(hostile);
});

test("committed mirror adds the synthetic account route and client without weakening the nine recorded runtime diagnostics", async () => {
  // Guards against account installation being omitted from deterministic reacquisition or falsely claiming that the pre-existing Webflow runtime diagnostics disappeared.
  const mirrorRoot = path.resolve("mirror");
  const manifest = JSON.parse(
    await readFile(path.join(mirrorRoot, "manifest.json"), "utf8"),
  ) as {
    routes: Array<{
      route: string;
      html: string;
      assets: Array<{ localPath: string; url: string }>;
    }>;
    failures: Array<{ type: string; url: string; message: string }>;
  };

  expect(manifest.routes).toHaveLength(126);
  expect(manifest.failures).toHaveLength(9);
  expect(manifest.failures).toEqual(
    KNOWN_RUNTIME_FAILURE_OFFSETS.map((offset) => ({
      type: "javascript",
      url: "https://cdn.prod.website-files.com/66a2454845b95aa7ea6a3fa5/js/webflow.f985ec01.e789198027685301.js",
      parent:
        "https://cdn.prod.website-files.com/66a2454845b95aa7ea6a3fa5/js/webflow.f985ec01.e789198027685301.js",
      message: `Could not safely acquire unresolved URL expression at request sink in https://cdn.prod.website-files.com/66a2454845b95aa7ea6a3fa5/js/webflow.f985ec01.e789198027685301.js (offset ${offset})`,
    })),
  );

  const accountRoute = manifest.routes.find(
    (route) => route.route === "/account",
  );
  expect(accountRoute).toEqual(
    expect.objectContaining({ route: "/account", html: "account/index.html" }),
  );
  expect(accountRoute?.assets).toContainEqual(
    expect.objectContaining({
      localPath: "local-account/local-account.js",
      url: "/local-account/local-account.js",
    }),
  );

  const [sourceClient, generatedClient, accountHtml] = await Promise.all([
    readFile("scripts/mirror/client/local-account.js", "utf8"),
    readFile(
      path.join(mirrorRoot, "site/local-account/local-account.js"),
      "utf8",
    ),
    readFile(path.join(mirrorRoot, "site/account/index.html"), "utf8"),
  ]);
  expect(generatedClient).toBe(sourceClient);
  expect(accountHtml).toContain(ACCOUNT_CLIENT_TAG);
  expect(accountHtml.match(/data-local-account-nav="true"/g)).toHaveLength(1);
  expect(accountHtml).toContain("<title>My Diamonds</title>");
  expect(accountHtml).not.toContain('aria-current="page"');
  expect(accountHtml).not.toContain("function renderCartItems()");
  expect(accountHtml).not.toContain("new MutationObserver");
  expect(accountHtml).toContain(
    'href="https://www.eigenvector.pro" class="footer1_credit-text">Website by Buster</a>',
  );
  expect(accountHtml).not.toContain("Website by Breems");

  for (const route of manifest.routes) {
    const html = await readFile(
      path.join(mirrorRoot, "site", route.html),
      "utf8",
    );
    expect(
      html.match(/data-local-account-nav="true"/g),
      route.route,
    ).toHaveLength(1);
  }
});
