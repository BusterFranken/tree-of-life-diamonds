import { expect, test } from "@playwright/test";
import { request as makeRequest, type Server } from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

type CreateMirrorServer = (options?: { root?: string }) => Promise<Server>;

const mirrorRoot = path.resolve("mirror/site");
const firstPartyWebflowHosts = new Set([
  "tree-of-life-diamonds-5b313b7b0a66bcc8a.webflow.io",
  "cdn.prod.website-files.com",
  "d3e54v103j8qbb.cloudfront.net",
]);

let mirrorServer: Server;
let mirrorOrigin: string;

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
): Promise<{ status: number; body: Buffer }> {
  const url = new URL(mirrorOrigin);

  return new Promise((resolve, reject) => {
    const outgoing = makeRequest(
      {
        hostname: url.hostname,
        port: url.port,
        path: requestPath,
        method: "GET",
      },
      (response) => {
        const chunks: Buffer[] = [];
        response.on("data", (chunk: Buffer) => chunks.push(chunk));
        response.on("end", () => {
          resolve({
            status: response.statusCode ?? 0,
            body: Buffer.concat(chunks),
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

test("keeps query and fragment navigation local without requesting a first-party Webflow host", async ({
  page,
}) => {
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

  const target = `${mirrorOrigin}/4cs?campaign=mirror#cut`;
  const response = await page.goto(target, { waitUntil: "domcontentloaded" });

  expect(response?.status()).toBe(200);
  expect(page.url()).toBe(target);
  expect(
    requestedUrls.filter((url) =>
      firstPartyWebflowHosts.has(new URL(url).hostname),
    ),
  ).toEqual([]);
});
