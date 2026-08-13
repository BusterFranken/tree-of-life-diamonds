import { expect, test } from "@playwright/test";
import path from "node:path";
import { pathToFileURL } from "node:url";

type NormalizedDiamond = {
  tracrId: string;
  parentId?: string;
  lifecycleState?: string;
  currentStage?: string;
  assuranceLevel?: string;
  unlockStatus?: string;
  provenance?: Record<string, unknown>;
  rough?: Record<string, unknown>;
  polished?: Record<string, unknown>;
  grading?: Record<string, unknown>;
  objectiveVerification?: Record<string, unknown>;
  assets?: Array<Record<string, unknown>>;
  history?: Array<Record<string, unknown>>;
  details?: Record<string, unknown>;
};

type ProviderResult = {
  diamond: NormalizedDiamond;
  fetchedAt: string;
  mode: "demo" | "live";
};

type TracrProvider = {
  getDiamond: (tracrId: string) => Promise<ProviderResult>;
  getHistory: (tracrId: string) => Promise<Array<Record<string, unknown>>>;
  getFile: (tracrId: string, fileHash: string) => Promise<string>;
};

type TracrModule = {
  normalizeTracrId: (value: unknown) => string;
  normalizeTracrDiamond: (payload: unknown) => NormalizedDiamond;
  createDemoTracrProvider: (options?: {
    now?: () => Date | number | string;
  }) => TracrProvider;
  createTracrXpsProvider: (options: {
    clientId: string;
    clientSecret: string;
    authUrl: string;
    baseUrl: string;
    fetchImpl?: typeof fetch;
    now?: () => Date | number | string;
    requestTimeoutMs?: number;
    maxResponseBytes?: number;
    fileUrlHosts?: string[];
  }) => TracrProvider;
};

const VALID_ID = "ab12cd34ef56gh78ij90";
const SECOND_VALID_ID = "z9y8x7w6v5u4t3s2r1q0";
const SECRET = "tracr-client-secret-must-never-leak";
const TOKEN = "oauth-bearer-token-must-never-leak";

let tracr: TracrModule;

test.beforeAll(async () => {
  tracr = (await import(
    pathToFileURL(path.resolve("scripts/mirror/tracr.mjs")).href
  )) as TracrModule;
});

function jsonResponse(
  body: unknown,
  options: { status?: number; headers?: Record<string, string> } = {},
): Response {
  return new Response(JSON.stringify(body), {
    status: options.status ?? 200,
    headers: {
      "content-type": "application/json; charset=utf-8",
      ...options.headers,
    },
  });
}

function completeV1Record(tracrId = VALID_ID) {
  return {
    tracrId: tracrId.toUpperCase(),
    parentId: "PARENT-001",
    lifecycleState: "POLISHED",
    currentStage: "RETAIL_READY",
    assuranceLevel: "ASSURED",
    unlockStatus: "UNLOCKED",
    provenance: {
      name: "Northern Lights Mine",
      type: "MINE",
      mine: "Northern Lights",
      country: "Botswana",
    },
    rough: {
      carat: 1.82,
      recoveredAt: "2024-01-02",
    },
    polished: {
      shape: "ROUND",
      carat: 1.02,
      colour: "G",
      clarity: "VS1",
      cut: "EXCELLENT",
      polish: "EXCELLENT",
      symmetry: "EXCELLENT",
      fluorescence: "NONE",
    },
    grading: {
      laboratory: "GIA",
      certificateNumber: "1234567890",
      inscription: "TRACR 1234567890",
    },
    objectiveVerification: {
      status: "VERIFIED",
      method: "PHYSICAL_MATCH",
    },
    assets: [
      {
        hash: "certificate-pdf",
        type: "CERTIFICATE",
        name: "Grading certificate",
      },
    ],
    history: [
      { occurredAt: "2024-01-02T00:00:00.000Z", stage: "MINED" },
      { occurredAt: "2024-03-02T00:00:00.000Z", stage: "POLISHED" },
    ],
    provenanceNarrative: "Documented from extraction to polishing.",
    responsibleJewelleryCouncil: {
      member: true,
      certificate: "RJC-001",
    },
    ignoredArray: Array.from({ length: 30 }, (_, index) => index),
  };
}

function sparseLockedV2Record(tracrId = SECOND_VALID_ID) {
  return {
    results: [
      {
        kind: "locked",
        identity_type: "diamond_id",
        diamond: {
          diamond_id: tracrId.toUpperCase(),
          is_locked: true,
          has_inscription: true,
          grading: [
            {
              source: "GIA",
              report_number: "V2-LOCKED",
            },
          ],
          extraField: "schema-v2-scalar",
          extraObject: { permitted: "yes" },
          absentValue: null,
        },
      },
    ],
  };
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function errorCode(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    return (error as { code?: string }).code ?? "";
  }
  throw new Error("Expected a rejected provider call");
}

test("guards against accepting malformed Tracr IDs or preserving case and surrounding whitespace", () => {
  expect(tracr.normalizeTracrId(`  ${VALID_ID.toUpperCase()}  `)).toBe(
    VALID_ID,
  );

  for (const value of [
    undefined,
    null,
    "",
    "a".repeat(19),
    "a".repeat(99),
    "a".repeat(20) + "-",
    "a".repeat(20) + "_",
    "a".repeat(20) + " b",
    42,
    {},
  ]) {
    expect(() => tracr.normalizeTracrId(value)).toThrow();
  }
});

test("guards against losing complete V1 provenance fields or retaining unbounded unsupported payload data", () => {
  const diamond = tracr.normalizeTracrDiamond(completeV1Record());

  expect(diamond).toMatchObject({
    tracrId: VALID_ID,
    parentId: "PARENT-001",
    lifecycleState: "POLISHED",
    currentStage: "RETAIL_READY",
    assuranceLevel: "ASSURED",
    unlockStatus: "UNLOCKED",
    provenance: {
      name: "Northern Lights Mine",
      type: "MINE",
      mine: "Northern Lights",
      country: "Botswana",
    },
    rough: { carat: 1.82, recoveredAt: "2024-01-02" },
    polished: { shape: "ROUND", carat: 1.02, colour: "G", clarity: "VS1" },
    grading: { laboratory: "GIA", certificateNumber: "1234567890" },
    objectiveVerification: { status: "VERIFIED", method: "PHYSICAL_MATCH" },
    assets: [
      {
        hash: "certificate-pdf",
        type: "CERTIFICATE",
        name: "Grading certificate",
      },
    ],
    history: [
      { occurredAt: "2024-01-02T00:00:00.000Z", stage: "MINED" },
      { occurredAt: "2024-03-02T00:00:00.000Z", stage: "POLISHED" },
    ],
    details: {
      provenanceNarrative: "Documented from extraction to polishing.",
      responsibleJewelleryCouncil: {
        member: true,
        certificate: "RJC-001",
      },
    },
  });
  expect(diamond.details).not.toHaveProperty("ignoredArray");
  expect(JSON.stringify(diamond)).not.toContain("null");
});

test("guards against inventing unavailable values when sparse locked V2 records are normalized", () => {
  const diamond = tracr.normalizeTracrDiamond(sparseLockedV2Record());

  expect(diamond).toMatchObject({
    tracrId: SECOND_VALID_ID,
    unlockStatus: "locked",
    grading: [{ source: "GIA", report_number: "V2-LOCKED" }],
    details: {
      extraField: "schema-v2-scalar",
      extraObject: { permitted: "yes" },
    },
  });
  expect(diamond.polished).toBeUndefined();
  expect(diamond.objectiveVerification).toBeUndefined();
  expect(JSON.stringify(diamond)).not.toContain("null");
});

test("guards against V2 empty or mismatched search results and normalizes restricted history as records", async () => {
  let searchPayload: unknown = { total: 0, results: [] };
  const provider = tracr.createTracrXpsProvider({
    clientId: "client",
    clientSecret: SECRET,
    authUrl: "https://auth.tracr.test/oauth/token",
    baseUrl: "https://xps.tracr.test/v2",
    fileUrlHosts: ["files.tracr.test"],
    fetchImpl: async (input) => {
      const url = String(input);
      if (url.includes("/oauth/token")) {
        return jsonResponse({ access_token: TOKEN, expires_in: 3_600 });
      }
      if (url.includes("/history")) {
        return jsonResponse({
          diamond_id: SECOND_VALID_ID,
          is_locked: true,
          has_inscription: false,
          grading: [{ source: "GIA", report_number: "LOCKED-HISTORY" }],
        });
      }
      return jsonResponse(searchPayload);
    },
  });

  await expect(provider.getDiamond(SECOND_VALID_ID)).rejects.toMatchObject({
    code: "not-found",
  });
  searchPayload = {
    results: [
      {
        kind: "locked",
        identity_type: "diamond_id",
        diamond: {
          diamond_id: "x".repeat(20),
          is_locked: true,
          grading: [],
        },
      },
      sparseLockedV2Record().results[0],
    ],
  };
  await expect(provider.getDiamond(SECOND_VALID_ID)).resolves.toMatchObject({
    diamond: { tracrId: SECOND_VALID_ID },
  });
  await expect(provider.getHistory(SECOND_VALID_ID)).resolves.toEqual([
    expect.objectContaining({
      tracrId: SECOND_VALID_ID,
      unlockStatus: "locked",
      grading: [{ source: "GIA", report_number: "LOCKED-HISTORY" }],
    }),
  ]);
});

test("guards against V1 responses that omit or contradict the requested diamond identity", async () => {
  let payload: unknown = { lifecycle_state: "polished" };
  const provider = tracr.createTracrXpsProvider({
    clientId: "client",
    clientSecret: SECRET,
    authUrl: "https://auth.tracr.test/oauth/token",
    baseUrl: "https://xps.tracr.test/v1",
    fileUrlHosts: ["files.tracr.test"],
    fetchImpl: async (input) =>
      String(input).includes("/oauth/token")
        ? jsonResponse({ access_token: TOKEN, expires_in: 3_600 })
        : jsonResponse(payload),
  });

  await expect(provider.getDiamond(VALID_ID)).rejects.toMatchObject({
    code: "invalid-response",
  });
  payload = completeV1Record(SECOND_VALID_ID);
  await expect(provider.getDiamond(VALID_ID)).rejects.toMatchObject({
    code: "invalid-response",
  });
});

test("guards against demo records changing over time or masquerading as live and against synthetic non-schema data", async () => {
  const now = () => new Date("2026-08-13T12:00:00.000Z");
  const first = tracr.createDemoTracrProvider({ now });
  const second = tracr.createDemoTracrProvider({ now });

  const firstResult = await first.getDiamond(VALID_ID);
  const secondResult = await second.getDiamond(VALID_ID);

  expect(firstResult).toEqual(secondResult);
  expect(firstResult).toMatchObject({
    mode: "demo",
    fetchedAt: "2026-08-13T12:00:00.000Z",
    diamond: { tracrId: VALID_ID },
  });
  expect(firstResult.diamond).toEqual(
    tracr.normalizeTracrDiamond(firstResult.diamond),
  );
  expect(JSON.stringify(firstResult)).not.toMatch(
    /owner|customer|legal.?ownership|token|secret/i,
  );
  await expect(first.getDiamond("f".repeat(20))).rejects.toMatchObject({
    code: "not-found",
  });
});

test("guards against accidentally enabling a live provider with incomplete or malformed server configuration", () => {
  const validConfiguration = {
    clientId: "tracr-client-id",
    clientSecret: SECRET,
    authUrl: "https://auth.tracr.test/oauth/token",
    baseUrl: "https://xps.tracr.test/v1",
  };

  for (const configuration of [
    { ...validConfiguration, clientId: "" },
    { ...validConfiguration, clientSecret: "" },
    { ...validConfiguration, authUrl: "not-a-url" },
    { ...validConfiguration, baseUrl: "not-a-url" },
    { ...validConfiguration, authUrl: "http://auth.tracr.test/oauth/token" },
    { ...validConfiguration, baseUrl: "http://xps.tracr.test/v1" },
  ]) {
    expect(() => tracr.createTracrXpsProvider(configuration)).toThrow();
  }
});

test("guards against incorrect OAuth shape, repeated token fetches, and bearer credentials leaking to unauthenticated requests", async () => {
  const requests: Array<{ url: string; init: RequestInit }> = [];
  let clock = Date.parse("2026-08-13T12:00:00.000Z");
  let tokenRequests = 0;
  const fetchImpl: typeof fetch = async (input, init = {}) => {
    const url = String(input);
    requests.push({ url, init });
    if (url === "https://auth.tracr.test/oauth/token") {
      tokenRequests += 1;
      return jsonResponse({
        access_token: TOKEN,
        token_type: "Bearer",
        expires_in: 120,
      });
    }
    expect(init.headers).toMatchObject({ authorization: `Bearer ${TOKEN}` });
    return jsonResponse(completeV1Record());
  };
  const provider = tracr.createTracrXpsProvider({
    clientId: "tracr-client-id",
    clientSecret: SECRET,
    authUrl: "https://auth.tracr.test/oauth/token",
    baseUrl: "https://xps.tracr.test/v1",
    fetchImpl,
    now: () => clock,
  });

  await provider.getDiamond(VALID_ID);
  await provider.getDiamond(VALID_ID);
  expect(tokenRequests).toBe(1);
  expect(requests[0]).toMatchObject({
    url: "https://auth.tracr.test/oauth/token",
    init: {
      method: "POST",
      headers: { "content-type": "application/json" },
    },
  });
  expect(JSON.parse(String(requests[0].init.body))).toEqual({
    client_id: "tracr-client-id",
    client_secret: "tracr-client-secret-must-never-leak",
    audience: "https://search.tracr.network/v1",
    grant_type: "client_credentials",
  });

  clock += 91_000;
  await provider.getDiamond(VALID_ID);
  expect(tokenRequests).toBe(2);
});

test("guards against using wrong XPS routes, following provider file URLs, or omitting normalized identifiers", async () => {
  const requests: Array<{ url: string; init: RequestInit }> = [];
  const fetchImpl: typeof fetch = async (input, init = {}) => {
    const url = String(input);
    requests.push({ url, init });
    if (url.includes("/oauth/token")) {
      return jsonResponse({ access_token: TOKEN, expires_in: 3_600 });
    }
    if (url.endsWith(`/diamonds/${VALID_ID}`))
      return jsonResponse(completeV1Record());
    if (url.endsWith(`/diamonds/${VALID_ID}/history`)) return jsonResponse([]);
    if (url.endsWith(`/diamonds/${VALID_ID}/files/certificate-pdf`)) {
      return new Response(null, {
        status: 302,
        headers: {
          location: "https://files.tracr.test/signed/certificate-pdf",
        },
      });
    }
    throw new Error(`Unexpected URL ${url}`);
  };
  const provider = tracr.createTracrXpsProvider({
    clientId: "client",
    clientSecret: SECRET,
    authUrl: "https://auth.tracr.test/oauth/token",
    baseUrl: "https://xps.tracr.test/v1/",
    fetchImpl,
    fileUrlHosts: ["files.tracr.test"],
  });

  await expect(
    provider.getDiamond(` ${VALID_ID.toUpperCase()} `),
  ).resolves.toMatchObject({
    diamond: { tracrId: VALID_ID },
    mode: "live",
  });
  await expect(provider.getHistory(VALID_ID)).resolves.toEqual([]);
  await expect(provider.getFile(VALID_ID, "certificate-pdf")).resolves.toBe(
    "https://files.tracr.test/signed/certificate-pdf",
  );

  expect(requests.slice(1)).toEqual([
    expect.objectContaining({
      url: `https://xps.tracr.test/v1/diamonds/${VALID_ID}`,
      init: expect.objectContaining({
        headers: { authorization: `Bearer ${TOKEN}` },
      }),
    }),
    expect.objectContaining({
      url: `https://xps.tracr.test/v1/diamonds/${VALID_ID}/history`,
      init: expect.objectContaining({
        headers: { authorization: `Bearer ${TOKEN}` },
      }),
    }),
    expect.objectContaining({
      url: `https://xps.tracr.test/v1/diamonds/${VALID_ID}/files/certificate-pdf`,
      init: expect.objectContaining({
        headers: { authorization: `Bearer ${TOKEN}` },
        redirect: "manual",
      }),
    }),
  ]);
});

test("guards against unapproved file redirect hosts and supports the official V2 search route", async () => {
  const requests: string[] = [];
  const provider = tracr.createTracrXpsProvider({
    clientId: "client",
    clientSecret: SECRET,
    authUrl: "https://auth.tracr.test/oauth/token",
    baseUrl: "https://xps.tracr.test/v2",
    fileUrlHosts: ["files.tracr.test"],
    fetchImpl: async (input) => {
      const url = String(input);
      requests.push(url);
      if (url.includes("/oauth/token")) {
        return jsonResponse({ access_token: TOKEN, expires_in: 3_600 });
      }
      if (url.includes("/diamonds/?search=")) {
        return jsonResponse(sparseLockedV2Record());
      }
      return new Response(null, {
        status: 302,
        headers: { location: "https://attacker.example/file" },
      });
    },
  });

  await expect(provider.getDiamond(SECOND_VALID_ID)).resolves.toMatchObject({
    diamond: { tracrId: SECOND_VALID_ID, unlockStatus: "locked" },
  });
  expect(requests).toContain(
    `https://xps.tracr.test/v2/diamonds/?search=${SECOND_VALID_ID}`,
  );
  await expect(
    provider.getFile(SECOND_VALID_ID, "certificate-pdf"),
  ).rejects.toMatchObject({
    code: "invalid-response",
  });
});

test("guards against duplicate concurrent OAuth client-credential requests", async () => {
  let tokenRequests = 0;
  let releaseToken!: () => void;
  const tokenGate = new Promise<void>((resolve) => {
    releaseToken = resolve;
  });
  const provider = tracr.createTracrXpsProvider({
    clientId: "client",
    clientSecret: SECRET,
    authUrl: "https://auth.tracr.test/oauth/token",
    baseUrl: "https://xps.tracr.test/v1",
    fileUrlHosts: ["files.tracr.test"],
    fetchImpl: async (input) => {
      if (String(input).includes("/oauth/token")) {
        tokenRequests += 1;
        await tokenGate;
        return jsonResponse({ access_token: TOKEN, expires_in: 3_600 });
      }
      return jsonResponse(completeV1Record());
    },
  });
  const first = provider.getDiamond(VALID_ID);
  const second = provider.getDiamond(VALID_ID);
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(tokenRequests).toBe(1);
  releaseToken();
  await Promise.all([first, second]);
  expect(tokenRequests).toBe(1);
});

test("guards against treating non-JSON, oversized, or malformed upstream response bodies as trustworthy Tracr data", async () => {
  const makeProvider = (response: Response, maxResponseBytes = 1_024) =>
    tracr.createTracrXpsProvider({
      clientId: "client",
      clientSecret: SECRET,
      authUrl: "https://auth.tracr.test/oauth/token",
      baseUrl: "https://xps.tracr.test/v1",
      maxResponseBytes,
      fetchImpl: async (input) =>
        String(input).includes("/oauth/token")
          ? jsonResponse({ access_token: TOKEN, expires_in: 3_600 })
          : response,
    });

  await expect(
    makeProvider(
      new Response("<html>provider error</html>", {
        headers: { "content-type": "text/html" },
      }),
    ).getDiamond(VALID_ID),
  ).rejects.toMatchObject({ code: "invalid-response" });
  await expect(
    makeProvider(
      new Response("x".repeat(256), {
        headers: { "content-type": "application/json" },
      }),
      32,
    ).getDiamond(VALID_ID),
  ).rejects.toMatchObject({ code: "response-too-large" });
  await expect(
    makeProvider(
      new Response("{ not JSON", {
        headers: { "content-type": "application/json" },
      }),
    ).getDiamond(VALID_ID),
  ).rejects.toMatchObject({ code: "invalid-response" });
});

test("guards against exposing raw provider failures and maps every documented upstream status to a stable public code", async () => {
  const cases: Array<[number, string]> = [
    [401, "unauthorized"],
    [403, "unauthorized"],
    [404, "not-found"],
    [409, "ambiguous"],
    [422, "invalid-response"],
    [429, "rate-limited"],
    [500, "upstream-unavailable"],
    [503, "upstream-unavailable"],
  ];

  for (const [status, code] of cases) {
    const provider = tracr.createTracrXpsProvider({
      clientId: "client",
      clientSecret: SECRET,
      authUrl: "https://auth.tracr.test/oauth/token",
      baseUrl: "https://xps.tracr.test/v1",
      fetchImpl: async (input) =>
        String(input).includes("/oauth/token")
          ? jsonResponse({ access_token: TOKEN, expires_in: 3_600 })
          : jsonResponse(
              { message: `provider says ${SECRET} and ${TOKEN}` },
              { status },
            ),
    });
    const failure = provider.getDiamond(VALID_ID);
    await expect(failure).rejects.toMatchObject({ code });
    await failure.catch((error) => {
      expect(messageOf(error)).not.toContain(SECRET);
      expect(messageOf(error)).not.toContain(TOKEN);
      expect(messageOf(error)).not.toContain("provider says");
    });
  }
});

test("guards against upstream calls that hang beyond the configured timeout", async () => {
  const fetchImpl: typeof fetch = (input, init = {}) => {
    if (String(input).includes("/oauth/token")) {
      return Promise.resolve(
        jsonResponse({ access_token: TOKEN, expires_in: 3_600 }),
      );
    }
    return new Promise((_, reject) => {
      const signal = init.signal;
      signal?.addEventListener("abort", () => reject(signal.reason));
    });
  };
  const provider = tracr.createTracrXpsProvider({
    clientId: "client",
    clientSecret: SECRET,
    authUrl: "https://auth.tracr.test/oauth/token",
    baseUrl: "https://xps.tracr.test/v1",
    fetchImpl,
    requestTimeoutMs: 10,
  });

  expect(await errorCode(provider.getDiamond(VALID_ID))).toBe("timeout");
});

test("guards against JSON response bodies that stall after headers arrive", async () => {
  const stalledBody = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('{"diamond_id":"'));
    },
  });
  const provider = tracr.createTracrXpsProvider({
    clientId: "client",
    clientSecret: SECRET,
    authUrl: "https://auth.tracr.test/oauth/token",
    baseUrl: "https://xps.tracr.test/v1",
    requestTimeoutMs: 10,
    fetchImpl: async (input) =>
      String(input).includes("/oauth/token")
        ? jsonResponse({ access_token: TOKEN, expires_in: 3_600 })
        : new Response(stalledBody, {
            headers: { "content-type": "application/json" },
          }),
  });

  const result = await Promise.race([
    errorCode(provider.getDiamond(VALID_ID)),
    new Promise<string>((resolve) =>
      setTimeout(() => resolve("did-not-timeout"), 100),
    ),
  ]);
  expect(result).toBe("timeout");
});
