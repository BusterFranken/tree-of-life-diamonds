import { normalizeTracrId } from "./tracr.mjs";

const MAX_BODY_BYTES = 32 * 1024;
const EMAIL =
  /^[^\s@\x00-\x1f\x7f]+@[^\s@\x00-\x1f\x7f]+\.[^\s@\x00-\x1f\x7f]+$/;
const ACCESS_COOKIE = "account_access";
const REFRESH_COOKIE = "account_refresh";

export function createAccountRateLimiter({
  limits = { address: 5, user: 10 },
  windowMs = 10 * 60 * 1_000,
  now = Date.now,
} = {}) {
  const attempts = new Map();
  return (scope, key) => {
    const limit = limits[scope];
    if (!Number.isInteger(limit) || limit < 1) return false;
    const current = now();
    const mapKey = `${scope}:${key}`;
    const recent = (attempts.get(mapKey) ?? []).filter(
      (value) => current - value < windowMs,
    );
    if (recent.length >= limit) {
      attempts.set(mapKey, recent);
      return false;
    }
    recent.push(current);
    attempts.set(mapKey, recent);
    return true;
  };
}

export function createAccountHandler({
  auth,
  repository,
  tracrProvider,
  origin,
  rateLimiter = () => true,
  clientAddress = (request) => request.socket.remoteAddress || "unknown",
}) {
  const expectedOrigin = new URL(origin).origin;
  return async (request, response, requestPath) => {
    const url = new URL(request.url ?? requestPath, expectedOrigin);
    const path = requestPath ?? url.pathname;
    if (path === "/api/account/callback") {
      if (!allow(request, response, ["GET"])) return;
      const tokenHash = url.searchParams.get("token_hash");
      const type = url.searchParams.get("type");
      if (
        !tokenHash ||
        url.searchParams.getAll("token_hash").length !== 1 ||
        type !== "email" ||
        url.searchParams.getAll("type").length !== 1
      )
        return redirect(response, "/account?error=invalid-link");
      try {
        const session = await auth.verifyMagicLink(tokenHash, type);
        setSessionCookies(response, session, expectedOrigin);
        response.statusCode = 302;
        response.setHeader("location", "/account");
        response.setHeader("content-length", "0");
        response.end();
      } catch (error) {
        redirect(
          response,
          `/account?error=${encodeURIComponent(publicCode(error))}`,
        );
      }
      return;
    }

    if (path === "/api/account/magic-link") {
      if (
        !allow(request, response, ["POST"]) ||
        !securePost(request, response, expectedOrigin)
      )
        return;
      const emailCandidate = await bodyJson(request, response);
      if (!emailCandidate) return;
      const email =
        typeof emailCandidate.email === "string"
          ? emailCandidate.email.trim().toLowerCase()
          : "";
      if (!rateLimiter("address", clientAddress(request)))
        return closeJson(request, response, 429, fail("rate-limit-exceeded"));
      if (!EMAIL.test(email) || email.length > 254)
        return json(response, 400, fail("invalid-email"));
      try {
        const result = await auth.requestMagicLink(
          email,
          `${expectedOrigin}/api/account/callback`,
        );
        json(response, 202, {
          ok: true,
          mode: result?.mode ?? auth.mode,
          ...(result?.mode === "demo" && result.tokenHash
            ? {
                demoCallback: `/api/account/callback?token_hash=${encodeURIComponent(result.tokenHash)}&type=email`,
              }
            : {}),
        });
      } catch (error) {
        json(response, statusFor(error), fail(publicCode(error)));
      }
      return;
    }

    if (path === "/api/account/refresh") {
      if (
        !allow(request, response, ["POST"]) ||
        !securePost(request, response, expectedOrigin)
      )
        return;
      const refreshToken = cookies(request)[REFRESH_COOKIE];
      if (!refreshToken)
        return closeJson(request, response, 401, fail("unauthenticated"));
      try {
        const session = await auth.refresh(refreshToken);
        setSessionCookies(response, session, expectedOrigin);
        closeJson(request, response, 200, {
          ok: true,
          authenticated: true,
          mode: auth.mode,
        });
      } catch {
        clearSessionCookies(response, expectedOrigin);
        closeJson(request, response, 401, fail("unauthenticated"));
      }
      return;
    }

    if (path === "/api/account/logout") {
      if (
        !allow(request, response, ["POST"]) ||
        !securePost(request, response, expectedOrigin)
      )
        return;
      const accessToken = cookies(request)[ACCESS_COOKIE];
      try {
        if (accessToken) await auth.signOut(accessToken);
      } catch {
        /* local session is still cleared */
      }
      clearSessionCookies(response, expectedOrigin);
      closeJson(request, response, 200, { ok: true });
      return;
    }

    if (path === "/api/account/session") {
      if (!allow(request, response, ["GET"])) return;
    } else if (path === "/api/account/diamonds") {
      if (!allow(request, response, ["GET", "POST"])) return;
    } else if (
      /^\/api\/account\/diamonds\/[a-z\d]{20,98}\/history$/.test(path)
    ) {
      if (!allow(request, response, ["GET"])) return;
    } else if (
      /^\/api\/account\/diamonds\/[a-z\d]{20,98}\/files\/[^/]+$/.test(path)
    ) {
      if (!allow(request, response, ["GET"])) return;
    } else if (/^\/api\/account\/diamonds\/[a-z\d]{20,98}$/.test(path)) {
      if (!allow(request, response, ["DELETE"])) return;
    } else {
      json(response, 404, fail("not-found"));
      return;
    }

    if (
      path === "/api/account/diamonds" &&
      request.method === "POST" &&
      !securePost(request, response, expectedOrigin)
    )
      return;
    if (
      /^\/api\/account\/diamonds\/[a-z\d]{20,98}$/.test(path) &&
      request.method === "DELETE" &&
      !securePost(request, response, expectedOrigin)
    )
      return;

    const session = await requireSession(request, response, auth);
    if (!session) return;

    if (path === "/api/account/session") {
      json(response, 200, {
        ok: true,
        authenticated: true,
        user: session.user,
        mode: auth.mode,
      });
      return;
    }

    if (path === "/api/account/diamonds") {
      if (request.method === "GET") {
        const rows = await repository.list(
          session.user.id,
          session.accessToken,
        );
        json(response, 200, { ok: true, diamonds: rows, mode: auth.mode });
        return;
      }
      if (!rateLimiter("user", session.user.id))
        return closeJson(request, response, 429, fail("rate-limit-exceeded"));
      if (!rateLimiter("address", clientAddress(request)))
        return closeJson(request, response, 429, fail("rate-limit-exceeded"));
      const body = await bodyJson(request, response);
      if (!body) return;
      let tracrId;
      try {
        tracrId = normalizeTracrId(body.tracrId);
      } catch {
        return json(response, 400, fail("invalid-tracr-id"));
      }
      try {
        const existing = (
          await repository.list(session.user.id, session.accessToken)
        ).find((row) => row.tracrId === tracrId);
        if (existing) {
          return json(response, 200, {
            ok: true,
            duplicate: true,
            diamond: existing,
            mode: existing.mode ?? auth.mode,
          });
        }
        const snapshot = await tracrProvider.getDiamond(tracrId);
        const row = await repository.upsert(
          session.user.id,
          tracrId,
          snapshot,
          session.accessToken,
        );
        json(response, 201, { ok: true, diamond: row, mode: snapshot.mode });
      } catch (error) {
        json(response, statusFor(error), fail(publicCode(error)));
      }
      return;
    }

    const fileMatch = path.match(
      /^\/api\/account\/diamonds\/([a-z\d]{20,98})\/files\/([^/]+)$/,
    );
    if (fileMatch) {
      if (!allow(request, response, ["GET"])) return;
      try {
        enforceTracrLimits(
          rateLimiter,
          clientAddress,
          request,
          session.user.id,
        );
        await assertSaved(repository, session, fileMatch[1]);
        const location = await tracrProvider.getFile(
          fileMatch[1],
          decodeURIComponent(fileMatch[2]),
        );
        response.statusCode = 302;
        response.setHeader("location", location);
        response.setHeader("content-length", "0");
        response.end();
      } catch (error) {
        json(response, statusFor(error), fail(publicCode(error)));
      }
      return;
    }
    const historyMatch = path.match(
      /^\/api\/account\/diamonds\/([a-z\d]{20,98})\/history$/,
    );
    if (historyMatch) {
      if (!allow(request, response, ["GET"])) return;
      try {
        enforceTracrLimits(
          rateLimiter,
          clientAddress,
          request,
          session.user.id,
        );
        await assertSaved(repository, session, historyMatch[1]);
        json(response, 200, {
          ok: true,
          history: await tracrProvider.getHistory(historyMatch[1]),
          mode: auth.mode,
        });
      } catch (error) {
        json(response, statusFor(error), fail(publicCode(error)));
      }
      return;
    }
    const diamondMatch = path.match(
      /^\/api\/account\/diamonds\/([a-z\d]{20,98})$/,
    );
    if (diamondMatch) {
      const removed = await repository.remove(
        session.user.id,
        diamondMatch[1],
        session.accessToken,
      );
      closeJson(
        request,
        response,
        removed ? 200 : 404,
        removed ? { ok: true } : fail("not-found"),
      );
      return;
    }
    json(response, 404, fail("not-found"));
  };
}

async function requireSession(request, response, auth) {
  const accessToken = cookies(request)[ACCESS_COOKIE];
  if (!accessToken) {
    closeJson(request, response, 401, fail("unauthenticated"));
    return;
  }
  try {
    return { accessToken, user: await auth.getUser(accessToken) };
  } catch {
    closeJson(request, response, 401, fail("unauthenticated"));
  }
}

async function assertSaved(repository, session, tracrId) {
  const rows = await repository.list(session.user.id, session.accessToken);
  if (!rows.some((row) => row.tracrId === tracrId))
    throw Object.assign(new Error(), { code: "not-found" });
}

function secureMutation(request, response, expectedOrigin) {
  if (request.headers.origin !== expectedOrigin) {
    closeJson(request, response, 403, fail("invalid-origin"));
    return false;
  }
  return true;
}

function securePost(request, response, expectedOrigin) {
  if (!secureMutation(request, response, expectedOrigin)) return false;
  const type = request.headers["content-type"]
    ?.split(";", 1)[0]
    .trim()
    .toLowerCase();
  if (type !== "application/json") {
    closeJson(request, response, 415, fail("invalid-content-type"));
    return false;
  }
  return true;
}

async function bodyJson(request, response) {
  const declared = Number(request.headers["content-length"]);
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
    closeJson(request, response, 413, fail("payload-too-large"));
    return;
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) {
      closeJson(request, response, 413, fail("payload-too-large"));
      return;
    }
    chunks.push(chunk);
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      json(response, 400, fail("invalid-json"));
      return;
    }
    return value;
  } catch {
    json(response, 400, fail("invalid-json"));
  }
}

function allow(request, response, methods) {
  if (methods.includes(request.method)) return true;
  response.setHeader("allow", methods.join(", "));
  closeJson(request, response, 405, fail("method-not-allowed"));
  return false;
}
function enforceTracrLimits(rateLimiter, clientAddress, request, userId) {
  if (
    !rateLimiter("user", userId) ||
    !rateLimiter("address", clientAddress(request))
  ) {
    throw Object.assign(new Error(), { code: "rate-limit-exceeded" });
  }
}
function cookies(request) {
  return Object.fromEntries(
    (request.headers.cookie ?? "")
      .split(";")
      .map((part) => part.trim().split("=", 2))
      .filter(([key, value]) => key && value)
      .map(([key, value]) => [key, decodeURIComponent(value)]),
  );
}
function setSessionCookies(response, session, origin) {
  const secure = new URL(origin).protocol === "https:" ? "; Secure" : "";
  response.setHeader("set-cookie", [
    `${ACCESS_COOKIE}=${encodeURIComponent(session.accessToken)}; HttpOnly${secure}; SameSite=Lax; Path=/; Max-Age=${session.expiresIn}`,
    `${REFRESH_COOKIE}=${encodeURIComponent(session.refreshToken)}; HttpOnly${secure}; SameSite=Lax; Path=/; Max-Age=2592000`,
  ]);
}
function clearSessionCookies(response, origin) {
  const secure = new URL(origin).protocol === "https:" ? "; Secure" : "";
  response.setHeader("set-cookie", [
    `${ACCESS_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`,
    `${REFRESH_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`,
  ]);
}
function publicCode(error) {
  const code =
    typeof error?.code === "string" ? error.code : "service-unavailable";
  if (code === "unavailable" || code === "upstream-unavailable")
    return "service-unavailable";
  return code;
}
function statusFor(error) {
  const code = publicCode(error);
  if (code === "not-found") return 404;
  if (code === "file-unavailable") return 404;
  if (code === "ambiguous") return 409;
  if (code === "rate-limited" || code === "rate-limit-exceeded") return 429;
  if (code === "unauthenticated" || code === "unauthorized") return 401;
  if (
    code === "invalid-id" ||
    code === "invalid-response" ||
    code === "invalid-link"
  )
    return 400;
  return 503;
}
function redirect(response, location) {
  response.statusCode = 302;
  response.setHeader("location", location);
  response.setHeader("content-length", "0");
  response.setHeader("cache-control", "no-store");
  response.end();
}
function fail(code) {
  return { ok: false, code };
}
function json(response, status, body) {
  const bytes = Buffer.from(JSON.stringify(body));
  response.statusCode = status;
  response.setHeader("content-type", "application/json; charset=utf-8");
  response.setHeader("content-length", String(bytes.length));
  response.setHeader("cache-control", "no-store");
  response.setHeader("x-content-type-options", "nosniff");
  response.end(bytes);
}
function closeJson(request, response, status, body) {
  const socket = request.socket;
  response.setHeader("connection", "close");
  response.shouldKeepAlive = false;
  response.once("finish", () => {
    if (!request.destroyed) request.destroy();
    if (!socket.destroyed) socket.destroy();
  });
  json(response, status, body);
}
