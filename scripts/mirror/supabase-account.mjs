const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_RESPONSE_BYTES = 256 * 1024;

export function createSupabaseAccountAdapters({
  url,
  publishableKey,
  fetchImpl = fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  maxResponseBytes = DEFAULT_RESPONSE_BYTES,
}) {
  const baseUrl = requireHttpsUrl(url);
  requireValue(publishableKey);

  async function request(path, { accessToken, headers, ...init } = {}) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(new URL(path, baseUrl).href, {
        ...init,
        headers: {
          apikey: publishableKey,
          ...(accessToken ? { authorization: `Bearer ${accessToken}` } : {}),
          ...headers,
        },
        signal: controller.signal,
      });
      const body = await readJson(
        response,
        maxResponseBytes,
        controller.signal,
      );
      if (!response.ok) throw accountError(mapStatus(response.status));
      return body;
    } catch (error) {
      if (controller.signal.aborted) throw accountError("service-unavailable");
      if (error?.code) throw error;
      throw accountError("service-unavailable");
    } finally {
      clearTimeout(timeout);
    }
  }

  const auth = {
    mode: "live",
    async requestMagicLink(email, redirectTo) {
      await request(
        `auth/v1/otp?redirect_to=${encodeURIComponent(redirectTo)}`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            email,
            create_user: true,
            data: {},
          }),
        },
      );
      return { mode: "live" };
    },
    async verifyMagicLink(tokenHash, type) {
      const result = await request("auth/v1/verify", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token_hash: tokenHash, type }),
      });
      return normalizeSession(result);
    },
    async getUser(accessToken) {
      const result = await request("auth/v1/user", {
        method: "GET",
        accessToken,
      });
      return normalizeUser(result);
    },
    async refresh(refreshToken) {
      const result = await request("auth/v1/token?grant_type=refresh_token", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ refresh_token: refreshToken }),
      });
      return normalizeSession(result);
    },
    async signOut(accessToken) {
      await request("auth/v1/logout?scope=local", {
        method: "POST",
        accessToken,
        headers: { "content-type": "application/json" },
        body: "{}",
      });
    },
  };

  const repository = {
    async list(userId, accessToken) {
      const result = await request(
        `rest/v1/saved_diamonds?select=*&user_id=eq.${encodeURIComponent(userId)}&order=created_at.desc`,
        { method: "GET", accessToken },
      );
      if (!Array.isArray(result)) throw accountError("service-unavailable");
      return result.map(normalizeRow);
    },
    async upsert(userId, tracrId, snapshot, accessToken) {
      const result = await request(
        "rest/v1/saved_diamonds?on_conflict=user_id,tracr_id",
        {
          method: "POST",
          accessToken,
          headers: {
            "content-type": "application/json",
            prefer: "resolution=ignore-duplicates,return=representation",
          },
          body: JSON.stringify({
            user_id: userId,
            tracr_id: tracrId,
            snapshot: snapshot.diamond,
            snapshot_status:
              snapshot.diamond.unlockStatus === "locked"
                ? "restricted"
                : "fresh",
            snapshot_fetched_at: snapshot.fetchedAt,
          }),
        },
      );
      if (Array.isArray(result) && result[0]) return normalizeRow(result[0]);
      const rows = await this.list(userId, accessToken);
      const existing = rows.find((row) => row.tracrId === tracrId);
      if (!existing) throw accountError("service-unavailable");
      return existing;
    },
    async remove(userId, tracrId, accessToken) {
      const result = await request(
        `rest/v1/saved_diamonds?user_id=eq.${encodeURIComponent(userId)}&tracr_id=eq.${encodeURIComponent(tracrId)}&select=id`,
        {
          method: "DELETE",
          accessToken,
          headers: { prefer: "return=representation" },
        },
      );
      return Array.isArray(result) && result.length > 0;
    },
  };

  return { auth, repository };
}

function normalizeSession(value) {
  const object = plainObject(value);
  if (
    !object ||
    typeof object.access_token !== "string" ||
    typeof object.refresh_token !== "string"
  ) {
    throw accountError("invalid-link");
  }
  return {
    accessToken: object.access_token,
    refreshToken: object.refresh_token,
    expiresIn: Number(object.expires_in) || 3_600,
    user: normalizeUser(object.user),
  };
}

function normalizeUser(value) {
  const object = plainObject(value);
  if (!object || typeof object.id !== "string") {
    throw accountError("unauthenticated");
  }
  return {
    id: object.id,
    ...(typeof object.email === "string" ? { email: object.email } : {}),
  };
}

function normalizeRow(value) {
  const row = plainObject(value);
  if (!row || typeof row.tracr_id !== "string") {
    throw accountError("service-unavailable");
  }
  return {
    id: row.id,
    userId: row.user_id,
    tracrId: row.tracr_id,
    snapshot: row.snapshot,
    snapshotStatus: row.snapshot_status,
    snapshotFetchedAt: row.snapshot_fetched_at,
    createdAt: row.created_at,
  };
}

async function readJson(response, maximumBytes, signal) {
  if (response.status === 204) return {};
  const contentType = response.headers.get("content-type") ?? "";
  if (!/^application\/json(?:\s*;|$)/i.test(contentType)) {
    cancelBody(response);
    throw accountError("service-unavailable");
  }
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maximumBytes) {
    cancelBody(response);
    throw accountError("service-unavailable");
  }
  if (!response.body) throw accountError("service-unavailable");
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const result = await readChunk(reader, signal);
      if (result.done) break;
      size += result.value.byteLength;
      if (size > maximumBytes) throw accountError("service-unavailable");
      chunks.push(Buffer.from(result.value));
    }
  } finally {
    reader.releaseLock();
  }
  try {
    return JSON.parse(Buffer.concat(chunks, size).toString("utf8"));
  } catch {
    throw accountError("service-unavailable");
  }
}

function readChunk(reader, signal) {
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
    reader.read().then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
}

function mapStatus(status) {
  if (status === 401 || status === 403) return "unauthenticated";
  if (status === 429) return "rate-limit-exceeded";
  if (status >= 400 && status < 500) return "invalid-request";
  return "service-unavailable";
}

function requireHttpsUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error("Invalid Supabase URL");
  }
  if (url.protocol !== "https:") throw new Error("Invalid Supabase URL");
  return new URL(url.href.endsWith("/") ? url.href : `${url.href}/`);
}

function requireValue(value) {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error("Missing Supabase configuration");
  }
}

function plainObject(value) {
  return value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.getPrototypeOf(value) === Object.prototype
    ? value
    : undefined;
}

function accountError(code) {
  return Object.assign(new Error(`Account request failed: ${code}`), { code });
}

function cancelBody(response) {
  try {
    void response.body?.cancel().catch(() => undefined);
  } catch {
    // The response may already be consumed.
  }
}
