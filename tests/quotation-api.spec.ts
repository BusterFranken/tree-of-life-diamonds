import { expect, test } from "@playwright/test";
import { request as makeRequest, type Server } from "node:http";
import { createConnection } from "node:net";
import path from "node:path";
import { pathToFileURL } from "node:url";

type Catalog = {
  products: Array<{
    slug: string;
    kind: "diamond" | "ring";
    name: string;
    priceLabel: string;
    priceCents: number;
    sizes: string[];
  }>;
};

type Delivery = {
  requestId: string;
  subject: string;
  html: string;
  text: string;
  replyTo: string;
};

type QuotationModule = {
  createRateLimiter: (options?: {
    limit?: number;
    windowMs?: number;
    now?: () => number;
  }) => (address: string) => boolean;
  createResendSender: (options: {
    apiKey: string;
    from: string;
    to: string;
    fetchImpl?: typeof fetch;
    timeoutMs?: number;
  }) => (delivery: Delivery) => Promise<{ id: string }>;
  createQuotationHandler: (options: {
    catalog: Catalog;
    sendEmail?: (delivery: Delivery) => Promise<{ id: string }>;
    rateLimiter?: (address: string) => boolean;
    now?: () => number;
    createRequestId?: () => string;
  }) => (request: unknown, response: unknown) => Promise<void>;
};

type ServerModule = {
  createMirrorServer: (options?: {
    root?: string;
    quotationHandler?: (request: unknown, response: unknown) => Promise<void>;
  }) => Promise<Server>;
  createCliQuotationHandler: (options: {
    catalog: Catalog;
    environment: Record<string, string | undefined>;
    fetchImpl?: typeof fetch;
  }) => (request: unknown, response: unknown) => Promise<void>;
};

const mirrorRoot = path.resolve("mirror/site");
const catalogPath = path.join(mirrorRoot, "local-commerce/catalog.json");
const validRequest = {
  customer: {
    firstName: "Ada",
    email: "ada@example.com",
    phone: "+31 20 123 4567",
    residence: "Amsterdam",
    message: "Please contact me in the afternoon.",
  },
  lines: [{ slug: "K75400046", quantity: 1 }],
  website: "",
};

let quotation: QuotationModule;
let serverModule: ServerModule;
let catalog: Catalog;

test.beforeAll(async () => {
  quotation = (await import(
    pathToFileURL(path.resolve("scripts/mirror/quotation.mjs")).href
  )) as QuotationModule;
  serverModule = (await import(
    pathToFileURL(path.resolve("scripts/mirror/serve.mjs")).href
  )) as ServerModule;
  const commerce = (await import(
    pathToFileURL(path.resolve("scripts/mirror/local-commerce-catalog.mjs"))
      .href
  )) as {
    loadLocalCommerceCatalog: (options: {
      filePath: string;
    }) => Promise<Catalog>;
  };
  catalog = await commerce.loadLocalCommerceCatalog({ filePath: catalogPath });
});

async function listen(
  server: Server,
  host = "127.0.0.1",
): Promise<{ origin: string; port: number }> {
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, host, () => {
      server.off("error", reject);
      resolve();
    });
  });
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Quotation server did not expose a TCP port");
  }
  const originHost = host.includes(":") ? `[${host}]` : host;
  return { origin: `http://${originHost}:${address.port}`, port: address.port };
}

async function close(server: Server): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
}

async function startQuotationServer(
  options: {
    sendEmail?: (delivery: Delivery) => Promise<{ id: string }>;
    rateLimiter?: (address: string) => boolean;
    now?: () => number;
    createRequestId?: () => string;
    listenHost?: string;
  } = {},
) {
  const deliveries: Delivery[] = [];
  const sendEmail =
    "sendEmail" in options
      ? options.sendEmail
      : async (delivery: Delivery) => {
          deliveries.push(structuredClone(delivery));
          return { id: "email-123" };
        };
  const quotationHandler = quotation.createQuotationHandler({
    catalog,
    sendEmail,
    rateLimiter: options.rateLimiter,
    now: options.now ?? (() => Date.parse("2026-08-12T10:15:00.000Z")),
    createRequestId: options.createRequestId ?? (() => "quote-fixed-123"),
  });
  const server = await serverModule.createMirrorServer({
    root: mirrorRoot,
    quotationHandler,
  });
  const listening = await listen(server, options.listenHost);
  return { server, ...listening, deliveries };
}

async function postJson(
  origin: string,
  body: unknown,
  headers: Record<string, string> = {},
): Promise<Response> {
  return fetch(`${origin}/api/quotation`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin,
      ...headers,
    },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

async function postFromAddress(
  origin: string,
): Promise<{ status: number; body: unknown }> {
  const target = new URL("/api/quotation", origin);
  const hostname = target.hostname.replace(/^\[|\]$/g, "");
  const body = Buffer.from(JSON.stringify(validRequest));
  return new Promise((resolve, reject) => {
    const outgoing = makeRequest(
      {
        hostname,
        port: target.port,
        path: target.pathname,
        method: "POST",
        headers: {
          "content-type": "application/json",
          "content-length": body.byteLength,
          origin,
        },
      },
      (response) => {
        const chunks: Buffer[] = [];
        response.on("data", (chunk: Buffer) => chunks.push(chunk));
        response.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          resolve({
            status: response.statusCode ?? 0,
            body: JSON.parse(text),
          });
        });
      },
    );
    outgoing.on("error", reject);
    outgoing.end(body);
  });
}

async function postChunkedOverflowWithoutEnding(origin: string): Promise<{
  status: number;
  body: unknown;
  closedByServer: boolean;
}> {
  const target = new URL("/api/quotation", origin);
  return new Promise((resolve, reject) => {
    let responseText = "";
    let settled = false;
    const socket = createConnection({
      host: target.hostname,
      port: Number(target.port),
    });
    const finish = (closedByServer: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      if (!socket.destroyed) socket.destroy();
      const [head, responseBody] = responseText.split("\r\n\r\n", 2);
      const status = Number(head?.match(/^HTTP\/1\.1 (\d{3})/)?.[1]);
      if (!status || !responseBody) {
        reject(new Error("Overflow response was incomplete before close"));
        return;
      }
      resolve({
        status,
        body: JSON.parse(responseBody),
        closedByServer,
      });
    };
    const timeout = setTimeout(() => finish(false), 300);

    socket.setEncoding("utf8");
    socket.on("connect", () => {
      const chunk = Buffer.alloc(32 * 1024 + 1, "x");
      socket.write(
        [
          "POST /api/quotation HTTP/1.1",
          `Host: ${target.host}`,
          `Origin: ${origin}`,
          "Content-Type: application/json",
          "Transfer-Encoding: chunked",
          "Connection: keep-alive",
          "",
          chunk.byteLength.toString(16),
          chunk.toString("ascii"),
          "",
        ].join("\r\n"),
      );
    });
    socket.on("data", (chunk: string) => {
      responseText += chunk;
    });
    socket.on("close", () => finish(true));
    socket.on("error", reject);
  });
}

async function postChunkedRateLimitedWithoutEnding(origin: string): Promise<{
  status: number;
  headers: string;
  body: unknown;
  closedByServer: boolean;
}> {
  const target = new URL("/api/quotation", origin);
  return new Promise((resolve, reject) => {
    let responseText = "";
    let settled = false;
    const socket = createConnection({
      host: target.hostname,
      port: Number(target.port),
    });
    const finish = (closedByServer: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      if (!socket.destroyed) socket.destroy();
      const [head, responseBody] = responseText.split("\r\n\r\n", 2);
      const status = Number(head?.match(/^HTTP\/1\.1 (\d{3})/)?.[1]);
      if (!status || !responseBody) {
        reject(new Error("Rate-limit response was incomplete before close"));
        return;
      }
      resolve({
        status,
        headers: head,
        body: JSON.parse(responseBody),
        closedByServer,
      });
    };
    const timeout = setTimeout(() => finish(false), 300);

    socket.setEncoding("utf8");
    socket.on("connect", () => {
      socket.write(
        [
          "POST /api/quotation HTTP/1.1",
          `Host: ${target.host}`,
          `Origin: ${origin}`,
          "Content-Type: application/json",
          "Transfer-Encoding: chunked",
          "Connection: keep-alive",
          "",
          "1",
          "{",
          "",
        ].join("\r\n"),
      );
    });
    socket.on("data", (chunk: string) => {
      responseText += chunk;
    });
    socket.on("close", () => finish(true));
    socket.on("error", reject);
  });
}

async function requestChunkedRejectedWithoutEnding({
  origin,
  method,
  requestOrigin,
  contentType,
}: {
  origin: string;
  method: string;
  requestOrigin: string;
  contentType: string;
}): Promise<{
  status: number;
  headers: string;
  body: unknown;
  closedByServer: boolean;
}> {
  const target = new URL("/api/quotation", origin);
  return new Promise((resolve, reject) => {
    let responseText = "";
    let settled = false;
    const socket = createConnection({
      host: target.hostname,
      port: Number(target.port),
    });
    const finish = (closedByServer: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      if (!socket.destroyed) socket.destroy();
      const [head, responseBody] = responseText.split("\r\n\r\n", 2);
      const status = Number(head?.match(/^HTTP\/1\.1 (\d{3})/)?.[1]);
      if (!status || !responseBody) {
        reject(
          new Error("Early-rejection response was incomplete before close"),
        );
        return;
      }
      resolve({
        status,
        headers: head,
        body: JSON.parse(responseBody),
        closedByServer,
      });
    };
    const timeout = setTimeout(() => finish(false), 300);

    socket.setEncoding("utf8");
    socket.on("connect", () => {
      socket.write(
        [
          `${method} /api/quotation HTTP/1.1`,
          `Host: ${target.host}`,
          `Origin: ${requestOrigin}`,
          `Content-Type: ${contentType}`,
          "Transfer-Encoding: chunked",
          "Connection: keep-alive",
          "",
          "1",
          "{",
          "",
        ].join("\r\n"),
      );
    });
    socket.on("data", (chunk: string) => {
      responseText += chunk;
    });
    socket.on("close", () => finish(true));
    socket.on("error", reject);
  });
}

test("redirects GET and HEAD checkout requests without serving captured checkout bytes", async () => {
  const running = await startQuotationServer();
  try {
    for (const method of ["GET", "HEAD"]) {
      const response = await fetch(`${running.origin}/checkout`, {
        method,
        redirect: "manual",
      });
      expect(response.status).toBe(302);
      expect(response.headers.get("location")).toBe("/request-for-quotation");
      expect(response.headers.get("x-content-type-options")).toBe("nosniff");
      expect(await response.arrayBuffer()).toHaveProperty("byteLength", 0);
    }
  } finally {
    await close(running.server);
  }
});

test("accepts a same-origin request and builds a trusted, escaped quotation email", async () => {
  const running = await startQuotationServer();
  try {
    const response = await postJson(running.origin, {
      customer: {
        firstName: `  Ada <Admin> & "Owner" '  `,
        email: "  ada@example.com  ",
        phone: `  +31 <20> & "123" '4567  `,
        residence: `  Amsterdam <North> & "Canal" '  `,
        message: "  Please <call> & follow up.  ",
      },
      lines: [
        {
          slug: "K75400046",
          quantity: 2,
          name: "FORGED PRODUCT",
          unitPriceCents: 1,
        },
      ],
      website: "",
    });

    expect(response.status).toBe(202);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await response.json()).toEqual({
      ok: true,
      requestId: "quote-fixed-123",
    });
    expect(running.deliveries).toHaveLength(1);

    const delivery = running.deliveries[0];
    expect(delivery.replyTo).toBe("ada@example.com");
    expect(delivery.subject).toContain("Quotation request");
    expect(delivery.subject).toContain("quote-fixed-123");
    expect(delivery.subject).not.toContain("+31 <20>");
    expect(delivery.subject).not.toContain("Please <call>");
    expect(delivery.html).toContain("1.06 Carat Round Diamond");
    expect(delivery.html).toContain("€ 8.415,00");
    expect(delivery.html).toContain("Estimated total: € 16.830,00");
    expect(delivery.html).not.toContain("FORGED PRODUCT");
    expect(delivery.html).not.toContain("unitPriceCents: 1");
    expect(delivery.html).toContain(
      "Ada &lt;Admin&gt; &amp; &quot;Owner&quot; &#39;",
    );
    expect(delivery.html).toContain(
      "+31 &lt;20&gt; &amp; &quot;123&quot; &#39;4567",
    );
    expect(delivery.html).toContain(
      "Amsterdam &lt;North&gt; &amp; &quot;Canal&quot; &#39;",
    );
    expect(delivery.html).not.toContain("Please <call>");
    expect(delivery.html).toContain("Please &lt;call&gt; &amp; follow up.");
    for (const label of [
      "First name",
      "Email",
      "Phone",
      "Residence",
      "Message",
    ]) {
      expect(delivery.text).toContain(`${label}:`);
    }
    expect(delivery.text).toContain("Estimated total: € 16.830,00");
    expect(delivery.text).toMatch(/diamond expert.+contact/i);
  } finally {
    await close(running.server);
  }
});

test("rejects untrusted cart lines without delivering an email", async () => {
  const ring = catalog.products.find((product) => product.kind === "ring");
  expect(ring).toBeDefined();
  const cases = [
    [{ slug: "unknown", quantity: 1 }],
    [{ slug: ring!.slug, quantity: 1, size: "59" }],
    [{ slug: "K75400046", quantity: 0 }],
    [{ slug: "K75400046", quantity: 21 }],
    [{ slug: "K75400046", quantity: 1.5 }],
  ];

  for (const lines of cases) {
    const running = await startQuotationServer();
    try {
      const response = await postJson(running.origin, {
        ...validRequest,
        lines,
      });
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({
        ok: false,
        code: "invalid-request",
      });
      expect(running.deliveries).toEqual([]);
    } finally {
      await close(running.server);
    }
  }
});

test("rejects missing, malformed, oversized, or spam customer input without delivery", async () => {
  const cases: unknown[] = [
    { ...validRequest, customer: { ...validRequest.customer, firstName: "" } },
    { ...validRequest, customer: { ...validRequest.customer, email: "" } },
    { ...validRequest, customer: { ...validRequest.customer, email: "bad@" } },
    { ...validRequest, customer: { ...validRequest.customer, phone: "" } },
    {
      ...validRequest,
      customer: { ...validRequest.customer, residence: "" },
    },
    {
      ...validRequest,
      customer: { ...validRequest.customer, firstName: "x".repeat(121) },
    },
    {
      ...validRequest,
      customer: {
        ...validRequest.customer,
        email: `${"x".repeat(243)}@example.com`,
      },
    },
    {
      ...validRequest,
      customer: { ...validRequest.customer, phone: "x".repeat(51) },
    },
    {
      ...validRequest,
      customer: { ...validRequest.customer, residence: "x".repeat(121) },
    },
    {
      ...validRequest,
      customer: { ...validRequest.customer, message: "x".repeat(5_001) },
    },
    { ...validRequest, website: "gotcha" },
    { ...validRequest, lines: [] },
    {
      ...validRequest,
      lines: catalog.products.slice(0, 21).map((product) => ({
        slug: product.slug,
        quantity: 1,
        ...(product.kind === "ring" ? { size: product.sizes[0] } : {}),
      })),
    },
  ];

  for (const body of cases) {
    const running = await startQuotationServer();
    try {
      const response = await postJson(running.origin, body);
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({
        ok: false,
        code: "invalid-request",
      });
      expect(running.deliveries).toEqual([]);
    } finally {
      await close(running.server);
    }
  }
});

test("rejects control characters, whitespace, and malformed mailbox syntax while preserving common addresses", async () => {
  const invalidEmails = [
    "a\u0000@example.com",
    "ada\n@example.com",
    "ada @example.com",
    ".ada@example.com",
    "ada.@example.com",
    "ada..lovelace@example.com",
    "ada@example",
    "ada@-example.com",
    "ada@example-.com",
    "ada@example..com",
  ];

  for (const email of invalidEmails) {
    const running = await startQuotationServer();
    try {
      const response = await postJson(running.origin, {
        ...validRequest,
        customer: { ...validRequest.customer, email },
      });
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({
        ok: false,
        code: "invalid-request",
      });
      expect(running.deliveries).toEqual([]);
    } finally {
      await close(running.server);
    }
  }

  for (const email of [
    "ada.lovelace+quotes@example.co.uk",
    "first_last@example-domain.com",
    "o'hara@example.com",
  ]) {
    const running = await startQuotationServer();
    try {
      const response = await postJson(running.origin, {
        ...validRequest,
        customer: { ...validRequest.customer, email },
      });
      expect(response.status).toBe(202);
      expect(running.deliveries[0].replyTo).toBe(email);
    } finally {
      await close(running.server);
    }
  }
});

test("enforces same-origin JSON and bounded parsing before delivery", async () => {
  const running = await startQuotationServer();
  try {
    const cases: Array<{
      response: () => Promise<Response>;
      status: number;
      code: string;
    }> = [
      {
        response: () =>
          fetch(`${running.origin}/api/quotation`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(validRequest),
          }),
        status: 403,
        code: "invalid-origin",
      },
      {
        response: () =>
          postJson(running.origin, validRequest, {
            origin: "https://attacker.example",
          }),
        status: 403,
        code: "invalid-origin",
      },
      {
        response: () =>
          fetch(`${running.origin}/api/quotation`, {
            method: "POST",
            headers: { origin: running.origin },
            body: JSON.stringify(validRequest),
          }),
        status: 415,
        code: "unsupported-media-type",
      },
      {
        response: () =>
          postJson(running.origin, {
            ...validRequest,
            customer: {
              ...validRequest.customer,
              message: "x".repeat(33_000),
            },
          }),
        status: 413,
        code: "payload-too-large",
      },
      {
        response: () => postJson(running.origin, "{not-json"),
        status: 400,
        code: "invalid-json",
      },
      {
        response: () =>
          fetch(`${running.origin}/api/quotation`, {
            method: "PUT",
            headers: {
              origin: running.origin,
              "content-type": "application/json",
            },
            body: JSON.stringify(validRequest),
          }),
        status: 405,
        code: "method-not-allowed",
      },
    ];

    for (const requestCase of cases) {
      const response = await requestCase.response();
      expect(response.status).toBe(requestCase.status);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(await response.json()).toEqual({
        ok: false,
        code: requestCase.code,
      });
    }
    expect(running.deliveries).toEqual([]);
  } finally {
    await close(running.server);
  }
});

test("limits each client to five attempts per ten-minute window independently", async () => {
  let currentTime = 1_000_000;
  let requestNumber = 0;
  const running = await startQuotationServer({
    rateLimiter: quotation.createRateLimiter({ now: () => currentTime }),
    createRequestId: () => `quote-${++requestNumber}`,
    listenHost: "::",
  });
  const ipv6Origin = `http://[::1]:${running.port}`;
  const ipv4Origin = `http://127.0.0.1:${running.port}`;
  try {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      expect(await postFromAddress(ipv6Origin)).toMatchObject({
        status: 202,
        body: { ok: true },
      });
    }
    expect(await postFromAddress(ipv6Origin)).toEqual({
      status: 429,
      body: { ok: false, code: "rate-limit-exceeded" },
    });
    expect(await postFromAddress(ipv4Origin)).toMatchObject({
      status: 202,
      body: { ok: true },
    });

    currentTime += 600_001;
    expect(await postFromAddress(ipv6Origin)).toMatchObject({
      status: 202,
      body: { ok: true },
    });
    expect(running.deliveries).toHaveLength(7);
  } finally {
    await close(running.server);
  }
});

test("counts malformed eligible POST attempts against the client rate limit", async () => {
  const running = await startQuotationServer({
    rateLimiter: quotation.createRateLimiter({ limit: 1 }),
  });
  try {
    const malformed = await postJson(running.origin, {});
    expect(malformed.status).toBe(400);
    expect(await malformed.json()).toEqual({
      ok: false,
      code: "invalid-request",
    });

    const valid = await postJson(running.origin, validRequest);
    expect(valid.status).toBe(429);
    expect(await valid.json()).toEqual({
      ok: false,
      code: "rate-limit-exceeded",
    });
    expect(running.deliveries).toEqual([]);
  } finally {
    await close(running.server);
  }
});

test("closes a rate-limited chunked request without waiting for its body to end", async () => {
  const running = await startQuotationServer({ rateLimiter: () => false });
  try {
    const result = await postChunkedRateLimitedWithoutEnding(running.origin);
    expect(result.status).toBe(429);
    expect(result.headers.toLowerCase()).toContain("connection: close");
    expect(result.body).toEqual({
      ok: false,
      code: "rate-limit-exceeded",
    });
    expect(result.closedByServer).toBe(true);
    expect(running.deliveries).toEqual([]);
  } finally {
    await close(running.server);
  }
});

test("closes every pre-body API rejection without waiting for a chunked body to end", async () => {
  const running = await startQuotationServer();
  try {
    for (const requestCase of [
      {
        method: "PUT",
        requestOrigin: running.origin,
        contentType: "application/json",
        status: 405,
        code: "method-not-allowed",
        allow: "POST",
      },
      {
        method: "POST",
        requestOrigin: "https://attacker.example",
        contentType: "application/json",
        status: 403,
        code: "invalid-origin",
        allow: undefined,
      },
      {
        method: "POST",
        requestOrigin: running.origin,
        contentType: "text/plain",
        status: 415,
        code: "unsupported-media-type",
        allow: undefined,
      },
    ]) {
      const result = await requestChunkedRejectedWithoutEnding({
        origin: running.origin,
        method: requestCase.method,
        requestOrigin: requestCase.requestOrigin,
        contentType: requestCase.contentType,
      });
      expect(result.status).toBe(requestCase.status);
      expect(result.headers.toLowerCase()).toContain("connection: close");
      if (requestCase.allow) {
        expect(result.headers.toLowerCase()).toContain(
          `allow: ${requestCase.allow.toLowerCase()}`,
        );
      }
      expect(result.body).toEqual({ ok: false, code: requestCase.code });
      expect(result.closedByServer).toBe(true);
    }
    expect(running.deliveries).toEqual([]);
  } finally {
    await close(running.server);
  }
});

test("terminates a chunked request that crosses the body cap without ending", async () => {
  const running = await startQuotationServer();
  try {
    expect(await postChunkedOverflowWithoutEnding(running.origin)).toEqual({
      status: 413,
      body: { ok: false, code: "payload-too-large" },
      closedByServer: true,
    });
    expect(running.deliveries).toEqual([]);
  } finally {
    await close(running.server);
  }
});

test("bounds delivery failure and unavailable configuration responses", async () => {
  const failed = await startQuotationServer({
    sendEmail: async () => {
      throw new Error("Resend provider leaked re_secret_api_key");
    },
  });
  try {
    const response = await postJson(failed.origin, validRequest);
    const responseText = await response.text();
    expect(response.status).toBe(502);
    expect(JSON.parse(responseText)).toEqual({
      ok: false,
      code: "delivery-failed",
    });
    expect(responseText).not.toContain("re_secret_api_key");
    expect(responseText).not.toContain("Resend");
  } finally {
    await close(failed.server);
  }

  const unavailable = await startQuotationServer({ sendEmail: undefined });
  try {
    const response = await postJson(unavailable.origin, validRequest);
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      ok: false,
      code: "service-unavailable",
    });
  } finally {
    await close(unavailable.server);
  }
});

test("constructs CLI delivery with the documented default recipient and safe missing configuration", async () => {
  const providerRequests: Array<{ body: string }> = [];
  const configuredHandler = serverModule.createCliQuotationHandler({
    catalog,
    environment: {
      RESEND_API_KEY: "re_test_key",
      QUOTATION_FROM_EMAIL: "Tree of Life <quotes@example.com>",
    },
    fetchImpl: async (_url, init) => {
      providerRequests.push({ body: String(init?.body) });
      return new Response(JSON.stringify({ id: "email-default-recipient" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    },
  });
  const configuredServer = await serverModule.createMirrorServer({
    root: mirrorRoot,
    quotationHandler: configuredHandler,
  });
  const configured = await listen(configuredServer);
  try {
    const response = await postJson(configured.origin, validRequest);
    expect(response.status).toBe(202);
    expect(providerRequests).toHaveLength(1);
    expect(JSON.parse(providerRequests[0].body)).toMatchObject({
      to: ["vuurvogel33@gmail.com"],
    });
  } finally {
    await close(configuredServer);
  }

  let providerCalled = false;
  const unavailableHandler = serverModule.createCliQuotationHandler({
    catalog,
    environment: {},
    fetchImpl: async () => {
      providerCalled = true;
      throw new Error("Provider must not be called without configuration");
    },
  });
  const unavailableServer = await serverModule.createMirrorServer({
    root: mirrorRoot,
    quotationHandler: unavailableHandler,
  });
  const unavailable = await listen(unavailableServer);
  try {
    const response = await postJson(unavailable.origin, validRequest);
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      ok: false,
      code: "service-unavailable",
    });
    expect(providerCalled).toBe(false);
  } finally {
    await close(unavailableServer);
  }
});

test("sends the documented Resend payload and accepts only a nonempty success id", async () => {
  const requests: Array<{ url: string; init?: RequestInit }> = [];
  const sender = quotation.createResendSender({
    apiKey: "re_test_key",
    from: "Tree of Life <quotes@example.com>",
    to: "expert@example.com",
    fetchImpl: async (url, init) => {
      requests.push({ url: String(url), init });
      return new Response(JSON.stringify({ id: "email-123" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    },
  });
  const delivery: Delivery = {
    requestId: "quote-fixed-123",
    subject: "Quotation request quote-fixed-123",
    html: "<p>Quotation</p>",
    text: "Quotation",
    replyTo: "ada@example.com",
  };

  await expect(sender(delivery)).resolves.toEqual({ id: "email-123" });
  expect(requests).toHaveLength(1);
  expect(requests[0].url).toBe("https://api.resend.com/emails");
  expect(requests[0].init).toMatchObject({
    method: "POST",
    headers: {
      authorization: "Bearer re_test_key",
      "content-type": "application/json",
      "user-agent": "TreeOfLifeLocalQuotation/1.0",
      "idempotency-key": "quote-fixed-123",
    },
    body: JSON.stringify({
      from: "Tree of Life <quotes@example.com>",
      to: ["expert@example.com"],
      subject: delivery.subject,
      html: delivery.html,
      text: delivery.text,
      replyTo: delivery.replyTo,
    }),
  });
  expect(requests[0].init?.signal).toBeInstanceOf(AbortSignal);

  for (const response of [
    new Response("provider secret", { status: 429 }),
    new Response(JSON.stringify({ id: "" }), {
      status: 200,
      headers: { "content-type": "application/json" },
    }),
    new Response("not-json", { status: 200 }),
  ]) {
    const rejectingSender = quotation.createResendSender({
      apiKey: "re_test_key",
      from: "quotes@example.com",
      to: "expert@example.com",
      fetchImpl: async () => response.clone(),
    });
    await expect(rejectingSender(delivery)).rejects.toThrow(
      "Quotation delivery failed",
    );
  }
});

test("aborts a stalled Resend request at the configured timeout", async () => {
  let receivedSignal: AbortSignal | undefined;
  const sender = quotation.createResendSender({
    apiKey: "re_test_key",
    from: "quotes@example.com",
    to: "expert@example.com",
    timeoutMs: 10,
    fetchImpl: async (_url, init) => {
      receivedSignal = init?.signal ?? undefined;
      return new Promise<Response>((resolve, reject) => {
        receivedSignal?.addEventListener(
          "abort",
          () => reject(receivedSignal?.reason),
          { once: true },
        );
        setTimeout(
          () =>
            resolve(
              new Response(JSON.stringify({ id: "late-email" }), {
                status: 200,
              }),
            ),
          200,
        );
      });
    },
  });
  const startedAt = Date.now();

  await expect(
    sender({
      requestId: "quote-timeout",
      subject: "Quotation request quote-timeout",
      html: "<p>Quotation</p>",
      text: "Quotation",
      replyTo: "ada@example.com",
    }),
  ).rejects.toThrow("Quotation delivery failed");
  expect(receivedSignal?.aborted).toBe(true);
  expect(Date.now() - startedAt).toBeLessThan(150);
});

test("does not wait for stalled response-body cancellation after timeout", async () => {
  let canceled = false;
  const body = new ReadableStream<Uint8Array>({
    pull() {
      return new Promise<void>(() => undefined);
    },
    cancel() {
      canceled = true;
      return new Promise<void>(() => undefined);
    },
  });
  const sender = quotation.createResendSender({
    apiKey: "re_test_key",
    from: "quotes@example.com",
    to: "expert@example.com",
    timeoutMs: 10,
    fetchImpl: async () => new Response(body, { status: 200 }),
  });
  const startedAt = Date.now();

  await expect(
    sender({
      requestId: "quote-stalled-body",
      subject: "Quotation request quote-stalled-body",
      html: "<p>Quotation</p>",
      text: "Quotation",
      replyTo: "ada@example.com",
    }),
  ).rejects.toThrow("Quotation delivery failed");
  expect(canceled).toBe(true);
  expect(Date.now() - startedAt).toBeLessThan(150);
});

test("caps successful Resend response bytes and cancels the unread remainder", async () => {
  let canceled = false;
  let pulls = 0;
  const hugeJson = Buffer.from(
    JSON.stringify({ id: `email-${"x".repeat(100_000)}` }),
  );
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      const start = pulls * 16_384;
      pulls += 1;
      if (start >= hugeJson.byteLength) {
        controller.close();
        return;
      }
      controller.enqueue(hugeJson.subarray(start, start + 16_384));
    },
    cancel() {
      canceled = true;
    },
  });
  const sender = quotation.createResendSender({
    apiKey: "re_test_key",
    from: "quotes@example.com",
    to: "expert@example.com",
    fetchImpl: async () =>
      new Response(body, {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
  });

  await expect(
    sender({
      requestId: "quote-huge-response",
      subject: "Quotation request quote-huge-response",
      html: "<p>Quotation</p>",
      text: "Quotation",
      replyTo: "ada@example.com",
    }),
  ).rejects.toThrow("Quotation delivery failed");
  expect(canceled).toBe(true);
  expect(pulls).toBeLessThanOrEqual(4);
});

test("cancels non-success Resend bodies without exposing provider content", async () => {
  let canceled = false;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      controller.enqueue(
        new TextEncoder().encode("provider leaked re_secret_api_key"),
      );
    },
    async cancel() {
      canceled = true;
      throw new Error("provider body cancellation failed");
    },
  });
  const sender = quotation.createResendSender({
    apiKey: "re_test_key",
    from: "quotes@example.com",
    to: "expert@example.com",
    fetchImpl: async () => new Response(body, { status: 429 }),
  });

  await expect(
    sender({
      requestId: "quote-provider-error",
      subject: "Quotation request quote-provider-error",
      html: "<p>Quotation</p>",
      text: "Quotation",
      replyTo: "ada@example.com",
    }),
  ).rejects.toThrow(/^Quotation delivery failed$/);
  expect(canceled).toBe(true);
  await new Promise((resolve) => setTimeout(resolve, 0));
});
