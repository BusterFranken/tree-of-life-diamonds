import { expect, test } from "@playwright/test";
import { type Server } from "node:http";
import { createConnection } from "node:net";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

type User = { id: string; email: string };
type Session = {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  user: User;
};
type Diamond = {
  tracrId: string;
  unlockStatus?: string;
  provenance?: Record<string, unknown>;
};
type Snapshot = { diamond: Diamond; fetchedAt: string; mode: "demo" | "live" };
type SavedDiamond = {
  id: string;
  userId: string;
  tracrId: string;
  snapshot: Diamond;
  mode: "demo" | "live";
  snapshotStatus: "fresh" | "stale" | "restricted";
  snapshotFetchedAt: string;
  createdAt: string;
};

type Auth = {
  mode?: "demo" | "live";
  requestMagicLink: (email: string, redirectTo: string) => Promise<unknown>;
  verifyMagicLink: (tokenHash: string, type: string) => Promise<Session>;
  getUser: (accessToken: string) => Promise<User>;
  refresh: (refreshToken: string) => Promise<Session>;
  signOut: (accessToken: string) => Promise<void>;
};
type Repository = {
  list: (userId: string) => Promise<SavedDiamond[]>;
  upsert: (
    userId: string,
    tracrId: string,
    snapshot: Snapshot,
  ) => Promise<SavedDiamond>;
  remove: (userId: string, tracrId: string) => Promise<boolean>;
};
type TracrProvider = {
  getDiamond: (tracrId: string) => Promise<Snapshot>;
  getHistory: (tracrId: string) => Promise<Array<Record<string, unknown>>>;
  getFile: (tracrId: string, fileHash: string) => Promise<string>;
};
type RateLimiter = (scope: "address" | "user", key: string) => boolean;
type AccountModule = {
  createAccountRateLimiter: (options?: {
    limits?: { address: number; user: number };
    windowMs?: number;
    now?: () => number;
  }) => RateLimiter;
  createAccountHandler: (options: {
    auth: Auth;
    repository: Repository;
    tracrProvider: TracrProvider;
    origin: string;
    rateLimiter?: RateLimiter;
    now?: () => Date | number | string;
  }) => (request: unknown, response: unknown) => Promise<void>;
};
type SupabaseModule = {
  createSupabaseAccountAdapters: (options: {
    url: string;
    publishableKey: string;
    secretKey: string;
    fetchImpl?: typeof fetch;
  }) => { auth: Auth; repository: Repository };
};
type ServerModule = {
  createMirrorServer: (options?: {
    root?: string;
    accountHandler?: (request: unknown, response: unknown) => Promise<void>;
  }) => Promise<Server>;
  createCliAccountHandler: (options: {
    environment: Record<string, string | undefined>;
    origin: string;
    fetchImpl?: typeof fetch;
  }) => unknown;
  createClientAddressResolver: (
    environment: Record<string, string | undefined>,
  ) => (request: {
    socket: { remoteAddress?: string };
    headers: Record<string, string | undefined>;
  }) => string;
};

const mirrorRoot = path.resolve("mirror/site");
const VALID_ID = "ab12cd34ef56gh78ij90";
const SECOND_ID = "z9y8x7w6v5u4t3s2r1q0";
const ACCOUNT_ORIGIN = "https://diamonds.example.test";
const UPSTREAM_SECRET = "tracr-oauth-secret-never-public";
const SUPABASE_SECRET = "supabase-service-role-never-public";

let account: AccountModule;
let serverModule: ServerModule;

test.beforeAll(async () => {
  account = (await import(
    pathToFileURL(path.resolve("scripts/mirror/account.mjs")).href
  )) as AccountModule;
  serverModule = (await import(
    pathToFileURL(path.resolve("scripts/mirror/serve.mjs")).href
  )) as ServerModule;
});

function accountError(code: string, message = code): Error & { code: string } {
  return Object.assign(new Error(message), { code });
}

function cookie(name: string, value: string): string {
  return `${name}=${value}`;
}

function cookiesFrom(response: Response): string {
  const header = response.headers.get("set-cookie") ?? "";
  return header
    .split(/,(?=\s*[^;=]+=[^;]+)/)
    .map((part) => part.trim().split(";", 1)[0])
    .join("; ");
}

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
    throw new Error("Account test server did not expose a TCP port");
  }
  return `http://127.0.0.1:${address.port}`;
}

async function close(server: Server): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
}

function createDoubles() {
  const firstUser = {
    id: "11111111-1111-4111-a111-111111111111",
    email: "ada@example.test",
  };
  const secondUser = {
    id: "22222222-2222-4222-a222-222222222222",
    email: "bea@example.test",
  };
  const sessions = new Map<string, User>([
    ["access-ada", firstUser],
    ["access-bea", secondUser],
  ]);
  const rowsByUser = new Map<string, SavedDiamond[]>();
  const calls = {
    magic: [] as Array<{ email: string; redirectTo: string }>,
    verify: [] as Array<{ tokenHash: string; type: string }>,
    getUser: [] as string[],
    refresh: [] as string[],
    signOut: [] as string[],
    lookup: [] as string[],
    history: [] as string[],
    file: [] as Array<{ tracrId: string; hash: string }>,
    upsert: [] as Array<{ userId: string; tracrId: string }>,
    remove: [] as Array<{ userId: string; tracrId: string }>,
    rates: [] as Array<{ scope: "address" | "user"; key: string }>,
  };
  let lookupFailure: Error | undefined;
  const snapshot = (tracrId: string): Snapshot => ({
    diamond: {
      tracrId,
      unlockStatus: "unlocked",
      provenance: { name: "Northern Lights Mine", country: "Botswana" },
    },
    fetchedAt: "2026-08-13T12:00:00.000Z",
    mode: "demo",
  });
  const auth: Auth = {
    mode: "demo",
    async requestMagicLink(email, redirectTo) {
      calls.magic.push({ email, redirectTo });
      return { mode: "demo" };
    },
    async verifyMagicLink(tokenHash, type) {
      calls.verify.push({ tokenHash, type });
      if (tokenHash !== "known-token" || type !== "email") {
        throw accountError(
          "invalid-link",
          `${UPSTREAM_SECRET}: invalid magic link`,
        );
      }
      return {
        accessToken: "access-ada",
        refreshToken: "refresh-ada",
        expiresIn: 3600,
        user: firstUser,
      };
    },
    async getUser(accessToken) {
      calls.getUser.push(accessToken);
      const user = sessions.get(accessToken);
      if (!user)
        throw accountError("unauthenticated", `${UPSTREAM_SECRET}: no session`);
      return user;
    },
    async refresh(refreshToken) {
      calls.refresh.push(refreshToken);
      if (refreshToken !== "refresh-ada") throw accountError("unauthenticated");
      return {
        accessToken: "access-ada-refreshed",
        refreshToken: "refresh-ada-next",
        expiresIn: 3600,
        user: firstUser,
      };
    },
    async signOut(accessToken) {
      calls.signOut.push(accessToken);
      sessions.delete(accessToken);
    },
  };
  const repository: Repository = {
    async list(userId) {
      return structuredClone(rowsByUser.get(userId) ?? []);
    },
    async upsert(userId, tracrId, nextSnapshot) {
      calls.upsert.push({ userId, tracrId });
      const rows = rowsByUser.get(userId) ?? [];
      const existing = rows.find((row) => row.tracrId === tracrId);
      if (existing) return structuredClone(existing);
      const row: SavedDiamond = {
        id: `${userId}:${tracrId}`,
        userId,
        tracrId,
        snapshot: structuredClone(nextSnapshot.diamond),
        mode: nextSnapshot.mode,
        snapshotStatus: "fresh",
        snapshotFetchedAt: nextSnapshot.fetchedAt,
        createdAt: "2026-08-13T12:00:00.000Z",
      };
      rows.push(row);
      rowsByUser.set(userId, rows);
      return structuredClone(row);
    },
    async remove(userId, tracrId) {
      calls.remove.push({ userId, tracrId });
      const rows = rowsByUser.get(userId) ?? [];
      const remaining = rows.filter((row) => row.tracrId !== tracrId);
      rowsByUser.set(userId, remaining);
      return remaining.length !== rows.length;
    },
  };
  const tracrProvider: TracrProvider = {
    async getDiamond(tracrId) {
      calls.lookup.push(tracrId);
      if (lookupFailure) throw lookupFailure;
      if (tracrId === "f".repeat(20)) throw accountError("not-found");
      return snapshot(tracrId);
    },
    async getHistory(tracrId) {
      calls.history.push(tracrId);
      return [{ occurredAt: "2025-03-04T00:00:00.000Z", stage: "POLISHED" }];
    },
    async getFile(tracrId, hash) {
      calls.file.push({ tracrId, hash });
      if (hash === "missing")
        throw accountError("file-unavailable", UPSTREAM_SECRET);
      return `https://files.tracr.example.test/signed/${hash}`;
    },
  };
  const rateLimiter: RateLimiter = (scope, key) => {
    calls.rates.push({ scope, key });
    return !(scope === "user" && key === secondUser.id);
  };
  return {
    auth,
    repository,
    tracrProvider,
    rateLimiter,
    calls,
    rowsByUser,
    users: { firstUser, secondUser },
    failLookup(error: Error) {
      lookupFailure = error;
    },
  };
}

async function startAccountServer(doubles = createDoubles()) {
  const server = await serverModule.createMirrorServer({
    root: mirrorRoot,
    accountHandler: account.createAccountHandler({
      ...doubles,
      origin: ACCOUNT_ORIGIN,
      now: () => "2026-08-13T12:00:00.000Z",
    }),
  });
  return { server, origin: await listen(server), doubles };
}

async function api(
  origin: string,
  pathname: string,
  options: {
    method?: string;
    body?: unknown;
    cookie?: string;
    headers?: Record<string, string>;
  } = {},
): Promise<Response> {
  const method = options.method ?? "GET";
  const mutationWithoutBody =
    options.body === undefined && (method === "POST" || method === "DELETE");
  const body =
    options.body === undefined
      ? mutationWithoutBody
        ? "{}"
        : undefined
      : JSON.stringify(options.body);
  return fetch(`${origin}${pathname}`, {
    method,
    headers: {
      origin: ACCOUNT_ORIGIN,
      ...(body ? { "content-type": "application/json" } : {}),
      ...(options.cookie ? { cookie: options.cookie } : {}),
      ...options.headers,
    },
    body,
    redirect: "manual",
  });
}

async function chunkedRequestThatNeverEnds(
  origin: string,
  method: string,
  pathname: string,
  headers: Record<string, string>,
): Promise<{ status: number; body: unknown; closedByServer: boolean }> {
  const target = new URL(pathname, origin);
  return new Promise((resolve, reject) => {
    let received = "";
    let settled = false;
    const socket = createConnection({
      host: target.hostname,
      port: Number(target.port),
    });
    const finish = (closedByServer: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      socket.destroy();
      const [head, payload] = received.split("\r\n\r\n", 2);
      const status = Number(head?.match(/^HTTP\/1\.1 (\d{3})/)?.[1]);
      if (!status || !payload) {
        reject(new Error("Account API did not close its rejected unread body"));
        return;
      }
      resolve({ status, body: JSON.parse(payload), closedByServer });
    };
    const timeout = setTimeout(() => finish(false), 400);
    socket.setEncoding("utf8");
    socket.on("connect", () => {
      socket.write(
        [
          `${method} ${pathname} HTTP/1.1`,
          `Host: ${target.host}`,
          "Transfer-Encoding: chunked",
          "Connection: keep-alive",
          ...Object.entries(headers).map(
            ([name, value]) => `${name}: ${value}`,
          ),
          "",
          "1",
          "{",
          "",
        ].join("\r\n"),
      );
    });
    socket.on("data", (chunk: string) => {
      received += chunk;
    });
    socket.on("close", () => finish(true));
    socket.on("error", reject);
  });
}

test("guards magic-link delivery against open redirects, invalid email input, and address-limit bypass", async () => {
  const running = await startAccountServer();
  try {
    const valid = await api(running.origin, "/api/account/magic-link", {
      method: "POST",
      body: { email: " Ada@Example.Test " },
    });
    expect(valid.status).toBe(202);
    expect(await valid.json()).toEqual({ ok: true, mode: "demo" });
    expect(running.doubles.calls.magic).toEqual([
      {
        email: "ada@example.test",
        redirectTo: `${ACCOUNT_ORIGIN}/api/account/callback`,
      },
    ]);

    for (const email of ["", "not-an-email"]) {
      const rejected = await api(running.origin, "/api/account/magic-link", {
        method: "POST",
        body: { email, redirectTo: "https://attacker.example/steal" },
      });
      expect(rejected.status).toBe(400);
      expect(await rejected.json()).toEqual({
        ok: false,
        code: "invalid-email",
      });
    }
    expect(running.doubles.calls.magic).toHaveLength(1);
    expect(running.doubles.calls.rates).toContainEqual({
      scope: "address",
      key: "127.0.0.1",
    });
  } finally {
    await close(running.server);
  }
});

test("guards callback token parsing and server session cookies against token exposure", async () => {
  const running = await startAccountServer();
  try {
    const callback = await api(
      running.origin,
      "/api/account/callback?token_hash=known-token&type=email&next=https://attacker.example",
    );
    const setCookie = callback.headers.get("set-cookie") ?? "";
    expect(callback.status).toBe(302);
    expect(callback.headers.get("location")).toBe("/account");
    expect(setCookie).toMatch(
      /account_access=access-ada;[^\n]*HttpOnly;[^\n]*Secure;[^\n]*SameSite=Lax;[^\n]*Path=\//i,
    );
    expect(setCookie).toMatch(
      /account_refresh=refresh-ada;[^\n]*HttpOnly;[^\n]*Secure;[^\n]*SameSite=Lax;[^\n]*Path=\//i,
    );
    expect(await callback.text()).not.toContain("access-ada");
    expect(running.doubles.calls.verify).toEqual([
      { tokenHash: "known-token", type: "email" },
    ]);

    for (const invalidPath of [
      "/api/account/callback?token_hash=known-token&type=recovery",
      "/api/account/callback?token_hash=known-token&type=email%20",
      "/api/account/callback?token_hash=&type=email",
      "/api/account/callback?token_hash=known-token&type=email&type=recovery",
    ]) {
      const invalid = await api(running.origin, invalidPath);
      expect(invalid.status).toBe(302);
      expect(invalid.headers.get("location")).toBe(
        "/account?error=invalid-link",
      );
      expect(invalid.headers.get("set-cookie") ?? "").not.toContain(
        "access-ada",
      );
    }
  } finally {
    await close(running.server);
  }
});

test("guards session refresh and logout against accepting bearer input or leaving credentials usable", async () => {
  const running = await startAccountServer();
  try {
    const refreshed = await api(running.origin, "/api/account/refresh", {
      method: "POST",
      body: { refreshToken: "attacker-submitted" },
      cookie: cookie("account_refresh", "refresh-ada"),
    });
    expect(refreshed.status).toBe(200);
    expect(await refreshed.json()).toEqual({
      ok: true,
      authenticated: true,
      mode: "demo",
    });
    expect(running.doubles.calls.refresh).toEqual(["refresh-ada"]);
    expect(cookiesFrom(refreshed)).toContain(
      "account_access=access-ada-refreshed",
    );

    const session = await api(running.origin, "/api/account/session", {
      cookie: cookie("account_access", "access-ada"),
    });
    expect(session.status).toBe(200);
    expect(await session.json()).toEqual({
      ok: true,
      authenticated: true,
      user: running.doubles.users.firstUser,
      mode: "demo",
    });

    const logout = await api(running.origin, "/api/account/logout", {
      method: "POST",
      cookie: cookie("account_access", "access-ada"),
    });
    expect(logout.status).toBe(200);
    expect(await logout.json()).toEqual({ ok: true });
    expect(logout.headers.get("set-cookie")).toMatch(
      /account_access=;[^\n]*Max-Age=0/i,
    );
    expect(running.doubles.calls.signOut).toEqual(["access-ada"]);

    const expired = await api(running.origin, "/api/account/session", {
      cookie: cookie("account_access", "access-ada"),
    });
    expect(expired.status).toBe(401);
    expect(await expired.json()).toEqual({
      ok: false,
      code: "unauthenticated",
    });
  } finally {
    await close(running.server);
  }
});

test("guards saved-diamond authority so submitted user IDs cannot read or write another customer’s collection", async () => {
  const running = await startAccountServer();
  try {
    const add = await api(running.origin, "/api/account/diamonds", {
      method: "POST",
      cookie: cookie("account_access", "access-ada"),
      body: {
        tracrId: ` ${VALID_ID.toUpperCase()} `,
        user_id: running.doubles.users.secondUser.id,
      },
    });
    expect(add.status).toBe(201);
    expect(await add.json()).toMatchObject({
      ok: true,
      diamond: {
        tracrId: VALID_ID,
        mode: "demo",
        userId: running.doubles.users.firstUser.id,
      },
    });
    expect(running.doubles.calls.upsert).toEqual([
      { userId: running.doubles.users.firstUser.id, tracrId: VALID_ID },
    ]);

    const otherUser = await api(running.origin, "/api/account/diamonds", {
      cookie: cookie("account_access", "access-bea"),
    });
    expect(otherUser.status).toBe(200);
    expect(await otherUser.json()).toEqual({
      ok: true,
      diamonds: [],
      mode: "demo",
    });

    const deleteOther = await api(
      running.origin,
      `/api/account/diamonds/${VALID_ID}`,
      {
        method: "DELETE",
        cookie: cookie("account_access", "access-bea"),
      },
    );
    expect(deleteOther.status).toBe(404);
    expect(await deleteOther.json()).toEqual({ ok: false, code: "not-found" });
    expect(running.doubles.calls.remove).toEqual([
      { userId: running.doubles.users.secondUser.id, tracrId: VALID_ID },
    ]);
  } finally {
    await close(running.server);
  }
});

test("guards adding diamonds against malformed IDs, lookup-after-save, and duplicate snapshots", async () => {
  const running = await startAccountServer();
  try {
    const invalid = await api(running.origin, "/api/account/diamonds", {
      method: "POST",
      cookie: cookie("account_access", "access-ada"),
      body: { tracrId: "not a tracr id" },
    });
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toEqual({
      ok: false,
      code: "invalid-tracr-id",
    });
    expect(running.doubles.calls.lookup).toEqual([]);
    expect(running.doubles.calls.upsert).toEqual([]);

    const first = await api(running.origin, "/api/account/diamonds", {
      method: "POST",
      cookie: cookie("account_access", "access-ada"),
      body: { tracrId: VALID_ID },
    });
    expect(first.status).toBe(201);
    expect(running.doubles.calls.lookup).toEqual([VALID_ID]);
    expect(running.doubles.calls.upsert).toEqual([
      { userId: running.doubles.users.firstUser.id, tracrId: VALID_ID },
    ]);

    const duplicate = await api(running.origin, "/api/account/diamonds", {
      method: "POST",
      cookie: cookie("account_access", "access-ada"),
      body: { tracrId: VALID_ID },
    });
    expect(duplicate.status).toBe(200);
    expect(await duplicate.json()).toMatchObject({
      ok: true,
      duplicate: true,
      diamond: { tracrId: VALID_ID },
    });
    expect(running.doubles.calls.lookup).toEqual([VALID_ID]);
    expect(running.doubles.calls.upsert).toHaveLength(1);
  } finally {
    await close(running.server);
  }
});

test("guards a saved snapshot from a failed upstream lookup and redacts provider secrets", async () => {
  const running = await startAccountServer();
  try {
    const saved: SavedDiamond = {
      id: "saved-1",
      userId: running.doubles.users.firstUser.id,
      tracrId: VALID_ID,
      snapshot: { tracrId: VALID_ID, provenance: { name: "Previously saved" } },
      mode: "demo",
      snapshotStatus: "stale",
      snapshotFetchedAt: "2026-08-10T12:00:00.000Z",
      createdAt: "2026-08-10T12:00:00.000Z",
    };
    running.doubles.rowsByUser.set(running.doubles.users.firstUser.id, [saved]);
    running.doubles.failLookup(
      accountError("unavailable", `${UPSTREAM_SECRET}: provider stack trace`),
    );
    const failed = await api(running.origin, "/api/account/diamonds", {
      method: "POST",
      cookie: cookie("account_access", "access-ada"),
      body: { tracrId: SECOND_ID },
    });
    expect(failed.status).toBe(503);
    const rendered = await failed.text();
    expect(JSON.parse(rendered)).toEqual({
      ok: false,
      code: "service-unavailable",
    });
    expect(rendered).not.toContain(UPSTREAM_SECRET);
    expect(
      running.doubles.rowsByUser.get(running.doubles.users.firstUser.id),
    ).toEqual([saved]);

    const collection = await api(running.origin, "/api/account/diamonds", {
      cookie: cookie("account_access", "access-ada"),
    });
    expect(await collection.json()).toEqual({
      ok: true,
      diamonds: [saved],
      mode: "demo",
    });
  } finally {
    await close(running.server);
  }
});

test("guards history, file and delete routes against unowned records and direct provider exposure", async () => {
  const running = await startAccountServer();
  try {
    await api(running.origin, "/api/account/diamonds", {
      method: "POST",
      cookie: cookie("account_access", "access-ada"),
      body: { tracrId: VALID_ID },
    });
    const history = await api(
      running.origin,
      `/api/account/diamonds/${VALID_ID}/history`,
      {
        cookie: cookie("account_access", "access-ada"),
      },
    );
    expect(history.status).toBe(200);
    expect(await history.json()).toEqual({
      ok: true,
      history: [{ occurredAt: "2025-03-04T00:00:00.000Z", stage: "POLISHED" }],
      mode: "demo",
    });

    const file = await api(
      running.origin,
      `/api/account/diamonds/${VALID_ID}/files/certificate-pdf`,
      {
        cookie: cookie("account_access", "access-ada"),
      },
    );
    expect(file.status).toBe(302);
    expect(file.headers.get("location")).toBe(
      "https://files.tracr.example.test/signed/certificate-pdf",
    );
    expect(await file.text()).toBe("");

    const missing = await api(
      running.origin,
      `/api/account/diamonds/${VALID_ID}/files/missing`,
      {
        cookie: cookie("account_access", "access-ada"),
      },
    );
    expect(missing.status).toBe(404);
    const missingBody = await missing.text();
    expect(JSON.parse(missingBody)).toEqual({
      ok: false,
      code: "file-unavailable",
    });
    expect(missingBody.toLowerCase()).not.toContain("tracr");

    const removed = await api(
      running.origin,
      `/api/account/diamonds/${VALID_ID}`,
      {
        method: "DELETE",
        cookie: cookie("account_access", "access-ada"),
      },
    );
    expect(removed.status).toBe(200);
    expect(await removed.json()).toEqual({ ok: true });
    const historyAfterRemove = await api(
      running.origin,
      `/api/account/diamonds/${VALID_ID}/history`,
      {
        cookie: cookie("account_access", "access-ada"),
      },
    );
    expect(historyAfterRemove.status).toBe(404);
    expect(running.doubles.calls.history).toEqual([VALID_ID]);
  } finally {
    await close(running.server);
  }
});

test("guards every mutating account endpoint with same-origin JSON, method gates, body caps, and socket closure", async () => {
  const running = await startAccountServer();
  try {
    const cases = [
      { pathname: "/api/account/magic-link", method: "GET", allow: "POST" },
      { pathname: "/api/account/refresh", method: "PUT", allow: "POST" },
      { pathname: "/api/account/logout", method: "GET", allow: "POST" },
      {
        pathname: "/api/account/diamonds",
        method: "PATCH",
        allow: "GET, POST",
      },
      {
        pathname: `/api/account/diamonds/${VALID_ID}`,
        method: "POST",
        allow: "DELETE",
      },
    ];
    for (const requestCase of cases) {
      const response = await api(running.origin, requestCase.pathname, {
        method: requestCase.method,
      });
      expect(response.status).toBe(405);
      expect(response.headers.get("allow")).toBe(requestCase.allow);
      expect(await response.json()).toEqual({
        ok: false,
        code: "method-not-allowed",
      });
    }

    const missingOrigin = await fetch(
      `${running.origin}/api/account/magic-link`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: "ada@example.test" }),
      },
    );
    expect(missingOrigin.status).toBe(403);
    expect(await missingOrigin.json()).toEqual({
      ok: false,
      code: "invalid-origin",
    });

    const wrongType = await api(running.origin, "/api/account/magic-link", {
      method: "POST",
      headers: { "content-type": "text/plain" },
      body: { email: "ada@example.test" },
    });
    expect(wrongType.status).toBe(415);
    expect(await wrongType.json()).toEqual({
      ok: false,
      code: "invalid-content-type",
    });

    const oversized = await api(running.origin, "/api/account/magic-link", {
      method: "POST",
      body: { email: "ada@example.test", padding: "x".repeat(32 * 1024) },
    });
    expect(oversized.status).toBe(413);
    expect(await oversized.json()).toEqual({
      ok: false,
      code: "payload-too-large",
    });

    for (const nonObject of [null, [], "email", 42]) {
      const response = await api(running.origin, "/api/account/magic-link", {
        method: "POST",
        body: nonObject,
      });
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({
        ok: false,
        code: "invalid-json",
      });
    }

    for (const requestCase of [
      {
        method: "PUT",
        path: "/api/account/magic-link",
        headers: { Origin: ACCOUNT_ORIGIN, "Content-Type": "application/json" },
      },
      {
        method: "POST",
        path: "/api/account/magic-link",
        headers: {
          Origin: "https://attacker.example",
          "Content-Type": "application/json",
        },
      },
      {
        method: "POST",
        path: "/api/account/magic-link",
        headers: { Origin: ACCOUNT_ORIGIN, "Content-Type": "text/plain" },
      },
    ]) {
      const result = await chunkedRequestThatNeverEnds(
        running.origin,
        requestCase.method,
        requestCase.path,
        requestCase.headers,
      );
      expect(result.status).toBe(
        requestCase.method === "PUT"
          ? 405
          : requestCase.headers.Origin === ACCOUNT_ORIGIN
            ? 415
            : 403,
      );
      expect(result.closedByServer, requestCase.path).toBe(true);
    }
  } finally {
    await close(running.server);
  }
});

test("guards account route dispatch so encoded aliases never reach the account handler", async () => {
  const running = await startAccountServer();
  try {
    for (const pathname of [
      "/api/account//magic-link",
      "/api/account/%2fmagic-link",
      "/api/account/magic-link/",
      "/API/ACCOUNT/magic-link",
    ]) {
      const response = await api(running.origin, pathname, {
        method: "POST",
        body: { email: "ada@example.test" },
      });
      expect(response.status).toBe(404);
    }
    expect(running.doubles.calls.magic).toEqual([]);
  } finally {
    await close(running.server);
  }
});

test("guards per-user lookup limits and requires an authenticated session before any provider request", async () => {
  const running = await startAccountServer();
  try {
    const anonymous = await api(running.origin, "/api/account/diamonds", {
      method: "POST",
      body: { tracrId: VALID_ID },
    });
    expect(anonymous.status).toBe(401);
    expect(await anonymous.json()).toEqual({
      ok: false,
      code: "unauthenticated",
    });
    expect(running.doubles.calls.lookup).toEqual([]);

    const limited = await api(running.origin, "/api/account/diamonds", {
      method: "POST",
      cookie: cookie("account_access", "access-bea"),
      body: { tracrId: VALID_ID },
    });
    expect(limited.status).toBe(429);
    expect(await limited.json()).toEqual({
      ok: false,
      code: "rate-limit-exceeded",
    });
    expect(running.doubles.calls.lookup).toEqual([]);
    expect(running.doubles.calls.rates).toContainEqual({
      scope: "user",
      key: running.doubles.users.secondUser.id,
    });
  } finally {
    await close(running.server);
  }
});

test("guards the shipped limiter window and closes accepted bodyless mutation requests", async () => {
  let clock = 1000;
  const limiter = account.createAccountRateLimiter({
    limits: { address: 2, user: 1 },
    windowMs: 100,
    now: () => clock,
  });
  expect(limiter("address", "127.0.0.1")).toBe(true);
  expect(limiter("address", "127.0.0.1")).toBe(true);
  expect(limiter("address", "127.0.0.1")).toBe(false);
  expect(limiter("user", "user-1")).toBe(true);
  expect(limiter("user", "user-1")).toBe(false);
  clock += 101;
  expect(limiter("user", "user-1")).toBe(true);

  const running = await startAccountServer();
  try {
    for (const requestCase of [
      {
        path: `/api/account/diamonds/${VALID_ID}`,
        cookie: cookie("account_access", "access-ada"),
      },
      {
        path: "/api/account/refresh",
        cookie: cookie("account_refresh", "refresh-ada"),
      },
      {
        path: "/api/account/logout",
        cookie: cookie("account_access", "access-ada"),
      },
    ]) {
      const result = await chunkedRequestThatNeverEnds(
        running.origin,
        requestCase.path.includes("diamonds") ? "DELETE" : "POST",
        requestCase.path,
        {
          Origin: ACCOUNT_ORIGIN,
          "Content-Type": "application/json",
          Cookie: requestCase.cookie,
        },
      );
      expect(result.closedByServer, requestCase.path).toBe(true);
      expect([200, 404]).toContain(result.status);
    }
  } finally {
    await close(running.server);
  }
});

test("guards Supabase adapters against browser-facing secret authorization and schema drift", async () => {
  const supabase = (await import(
    pathToFileURL(path.resolve("scripts/mirror/supabase-account.mjs")).href
  )) as SupabaseModule;
  const requests: Array<{ url: string; init: RequestInit }> = [];
  const adapters = supabase.createSupabaseAccountAdapters({
    url: "https://project.supabase.test",
    publishableKey: "publishable-test-key",
    secretKey: SUPABASE_SECRET,
    fetchImpl: async (input, init = {}) => {
      requests.push({ url: String(input), init });
      const url = String(input);
      if (url.includes("/auth/v1/otp?redirect_to="))
        return new Response("{}", {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      if (url.includes("/auth/v1/verify"))
        return new Response(
          JSON.stringify({
            access_token: "access",
            refresh_token: "refresh",
            expires_in: 3600,
            user: {
              id: "11111111-1111-4111-a111-111111111111",
              email: "ada@example.test",
            },
          }),
          { headers: { "content-type": "application/json" } },
        );
      if (url.includes("/rest/v1/saved_diamonds"))
        return new Response(JSON.stringify([]), {
          headers: { "content-type": "application/json" },
        });
      throw new Error(`Unexpected request ${url}`);
    },
  });
  await adapters.auth.requestMagicLink(
    "ada@example.test",
    `${ACCOUNT_ORIGIN}/api/account/callback`,
  );
  await adapters.auth.verifyMagicLink("hashed-token", "email");
  await adapters.repository.list("11111111-1111-4111-a111-111111111111");

  expect(requests.map((request) => request.url)).toEqual([
    `https://project.supabase.test/auth/v1/otp?redirect_to=${encodeURIComponent(`${ACCOUNT_ORIGIN}/api/account/callback`)}`,
    "https://project.supabase.test/auth/v1/verify",
    "https://project.supabase.test/rest/v1/saved_diamonds?select=*&user_id=eq.11111111-1111-4111-a111-111111111111&order=created_at.desc",
  ]);
  expect(JSON.parse(String(requests[0].init.body))).toEqual({
    email: "ada@example.test",
    create_user: true,
    data: {},
  });
  expect(JSON.parse(String(requests[1].init.body))).toEqual({
    token_hash: "hashed-token",
    type: "email",
  });
  for (const request of requests) {
    expect(JSON.stringify(request.init.headers)).not.toContain(SUPABASE_SECRET);
    expect(request.init.headers).toMatchObject({
      apikey: "publishable-test-key",
    });
  }
});

test("guards deterministic demo magic links and the live canonical-origin boundary", async () => {
  const demo = (await import(
    pathToFileURL(path.resolve("scripts/mirror/demo-account.mjs")).href
  )) as {
    createDemoAccountAdapters: () => {
      auth: Auth;
    };
  };
  const adapters = demo.createDemoAccountAdapters();
  const sent = (await adapters.auth.requestMagicLink(
    "ada@example.test",
    `${ACCOUNT_ORIGIN}/api/account/callback`,
  )) as { tokenHash: string };
  const session = await adapters.auth.verifyMagicLink(sent.tokenHash, "email");
  expect(session).toMatchObject({
    user: { email: "ada@example.test" },
  });
  await expect(
    adapters.auth.verifyMagicLink(sent.tokenHash, "email"),
  ).rejects.toMatchObject({ code: "invalid-link" });
  await adapters.auth.signOut(session.accessToken);
  await expect(
    adapters.auth.refresh(session.refreshToken),
  ).rejects.toMatchObject({
    code: "unauthenticated",
  });

  expect(() =>
    serverModule.createCliAccountHandler({
      origin: "http://127.0.0.1:4173",
      environment: { ACCOUNT_MODE: "live" },
    }),
  ).toThrow("Missing ACCOUNT_PUBLIC_ORIGIN");
  expect(() =>
    serverModule.createCliAccountHandler({
      origin: "http://127.0.0.1:4173",
      environment: {
        ACCOUNT_MODE: "live",
        ACCOUNT_PUBLIC_ORIGIN: "http://diamonds.example.test",
      },
    }),
  ).toThrow("Invalid ACCOUNT_PUBLIC_ORIGIN");

  const resolver = serverModule.createClientAddressResolver({
    ACCOUNT_TRUST_PROXY_ADDRESS: "127.0.0.1",
  });
  expect(
    resolver({
      socket: { remoteAddress: "127.0.0.1" },
      headers: { "x-forwarded-for": "203.0.113.9, 127.0.0.1" },
    }),
  ).toBe("127.0.0.1");
  expect(
    resolver({
      socket: { remoteAddress: "198.51.100.3" },
      headers: { "x-forwarded-for": "203.0.113.9" },
    }),
  ).toBe("198.51.100.3");
  expect(
    resolver({
      socket: { remoteAddress: "127.0.0.1" },
      headers: { "x-forwarded-for": "spoofed, deadbeef" },
    }),
  ).toBe("127.0.0.1");
});

test("guards the saved-diamonds migration with explicit per-operation owner policies", async () => {
  const sql = await readFile(
    path.resolve("supabase/migrations/202608130001_saved_diamonds.sql"),
    "utf8",
  );
  expect(sql).toMatch(/enable row level security/i);
  expect(sql).toMatch(/unique\s*\(user_id,\s*tracr_id\)/i);
  for (const operation of ["select", "insert", "update", "delete"]) {
    expect(sql).toMatch(new RegExp(`for\\s+${operation}`, "i"));
  }
  expect(sql.match(/auth\.uid\(\)\s*=\s*user_id/g)).toHaveLength(5);
  expect(sql).not.toMatch(/service_role|bypassrls/i);
});
