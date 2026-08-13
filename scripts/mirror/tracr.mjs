import { DEMO_TRACR_RECORDS } from "./demo-tracr-records.mjs";

const TRACR_ID_PATTERN = /^[a-z\d]{20,98}$/;
const FILE_HASH_PATTERN = /^[a-zA-Z\d._-]{1,256}$/;
const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_MAX_RESPONSE_BYTES = 512 * 1024;
const TOKEN_REFRESH_SKEW_MS = 30_000;
const MAX_DETAIL_DEPTH = 5;
const MAX_DETAIL_KEYS = 100;
const MAX_DETAIL_ARRAY = 20;

const KNOWN_KEYS = new Set([
  "diamond_id",
  "diamondId",
  "tracr_id",
  "tracrId",
  "id",
  "diamond_parent_id",
  "diamondParentId",
  "parentId",
  "lifecycle_state",
  "lifecycleState",
  "state",
  "current_stage",
  "currentStage",
  "stage",
  "assurance_level",
  "assuranceLevel",
  "assurance",
  "unlock_status",
  "unlockStatus",
  "access",
  "provenance",
  "origin",
  "rough",
  "polished",
  "grading",
  "objective_verification",
  "objectiveVerification",
  "polished_objective_verification",
  "polished_objective_verification_results",
  "rough_objective_verification",
  "rough_objective_verification_results",
  "assets",
  "history",
  "is_locked",
  "has_inscription",
]);

export class TracrProviderError extends Error {
  constructor(code) {
    super(`Tracr request failed: ${code}`);
    this.name = "TracrProviderError";
    this.code = code;
  }
}

export function normalizeTracrId(value) {
  if (typeof value !== "string") throw new TracrProviderError("invalid-id");
  const normalized = value.trim().toLowerCase();
  if (!TRACR_ID_PATTERN.test(normalized)) {
    throw new TracrProviderError("invalid-id");
  }
  return normalized;
}

export function normalizeTracrDiamond(payload) {
  const envelope = plainObject(payload);
  const result = Array.isArray(envelope?.results)
    ? envelope.results[0]
    : undefined;
  const resultEnvelope = plainObject(result);
  const source =
    plainObject(resultEnvelope?.diamond) ??
    plainObject(envelope?.diamond) ??
    envelope;
  if (!source) throw new TracrProviderError("invalid-response");

  let tracrId;
  try {
    tracrId = normalizeTracrId(
      firstDefined(
        source.tracrId,
        source.tracr_id,
        source.diamondId,
        source.diamond_id,
        source.id,
      ),
    );
  } catch {
    throw new TracrProviderError("invalid-response");
  }
  const normalized = { tracrId };
  add(
    normalized,
    "parentId",
    cleanValue(
      firstDefined(
        source.parentId,
        source.diamondParentId,
        source.diamond_parent_id,
      ),
    ),
  );
  add(
    normalized,
    "lifecycleState",
    cleanScalar(
      firstDefined(source.lifecycleState, source.lifecycle_state, source.state),
    ),
  );
  add(
    normalized,
    "currentStage",
    cleanScalar(
      firstDefined(source.currentStage, source.current_stage, source.stage),
    ),
  );
  add(
    normalized,
    "assuranceLevel",
    cleanScalar(
      firstDefined(
        source.assuranceLevel,
        source.assurance_level,
        source.assurance,
      ),
    ),
  );

  const provenance = cleanValue(firstDefined(source.provenance, source.origin));
  add(normalized, "provenance", provenance);
  add(normalized, "rough", cleanValue(source.rough));
  add(normalized, "polished", cleanValue(source.polished));
  add(
    normalized,
    "grading",
    cleanValue(firstDefined(source.grading, extractGrading(source))),
  );
  add(
    normalized,
    "assets",
    cleanValue(firstDefined(source.assets, extractAssets(source))),
  );
  add(normalized, "history", cleanValue(source.history));

  const unlockStatus = firstDefined(
    source.unlockStatus,
    source.unlock_status,
    plainObject(source.access)?.status,
    plainObject(source.polished)?.unlocked_status,
    plainObject(source.provenance)?.is_locked === true ? "locked" : undefined,
    source.is_locked === true || resultEnvelope?.kind === "locked"
      ? "locked"
      : undefined,
  );
  add(normalized, "unlockStatus", cleanScalar(unlockStatus));

  const objectiveVerification = firstDefined(
    source.objectiveVerification,
    source.objective_verification,
    objectiveVerificationFrom(source),
  );
  add(normalized, "objectiveVerification", cleanValue(objectiveVerification));

  const details = {};
  add(details, "kind", cleanScalar(resultEnvelope?.kind));
  add(details, "identityType", cleanScalar(resultEnvelope?.identity_type));
  add(details, "hasInscription", cleanValue(source.has_inscription));
  for (const [key, value] of Object.entries(source).slice(0, MAX_DETAIL_KEYS)) {
    if (KNOWN_KEYS.has(key)) continue;
    const cleaned = cleanValue(value);
    if (cleaned !== undefined) details[key] = cleaned;
  }
  if (Object.keys(details).length > 0) normalized.details = details;
  return normalized;
}

export function createDemoTracrProvider({ now = Date.now } = {}) {
  return {
    async getDiamond(value) {
      const tracrId = normalizeTracrId(value);
      const record = DEMO_TRACR_RECORDS[tracrId];
      if (!record) throw new TracrProviderError("not-found");
      return {
        diamond: normalizeTracrDiamond(structuredClone(record)),
        fetchedAt: toIsoString(now()),
        mode: "demo",
      };
    },
    async getHistory(value) {
      const result = await this.getDiamond(value);
      return result.diamond.history ?? [];
    },
    async getFile(value, fileHash) {
      const result = await this.getDiamond(value);
      validateFileHash(fileHash);
      const exists = (result.diamond.assets ?? []).some(
        (asset) => asset.hash === fileHash,
      );
      if (!exists) throw new TracrProviderError("not-found");
      return `/local-account/demo-files/${encodeURIComponent(fileHash)}`;
    },
  };
}

export function createTracrXpsProvider({
  clientId,
  clientSecret,
  authUrl,
  baseUrl,
  fetchImpl = fetch,
  now = Date.now,
  requestTimeoutMs = DEFAULT_TIMEOUT_MS,
  maxResponseBytes = DEFAULT_MAX_RESPONSE_BYTES,
  fileUrlHosts = [],
}) {
  requireSecret(clientId);
  requireSecret(clientSecret);
  const resolvedAuthUrl = requireHttpsUrl(authUrl);
  const resolvedBaseUrl = requireHttpsUrl(baseUrl);
  const approvedFileHosts = fileUrlHosts.map(normalizeHost);
  if (!Number.isFinite(requestTimeoutMs) || requestTimeoutMs <= 0) {
    throw new Error("Invalid Tracr request timeout");
  }
  if (!Number.isFinite(maxResponseBytes) || maxResponseBytes <= 0) {
    throw new Error("Invalid Tracr response limit");
  }

  let token;
  let tokenExpiresAt = 0;
  let pendingToken;

  async function accessToken() {
    const currentTime = toMilliseconds(now());
    if (token && currentTime < tokenExpiresAt - TOKEN_REFRESH_SKEW_MS) {
      return token;
    }
    if (!pendingToken) {
      pendingToken = (async () => {
        const result = await fetchJson(resolvedAuthUrl.href, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            client_id: clientId,
            client_secret: clientSecret,
            audience: "https://search.tracr.network/v1",
            grant_type: "client_credentials",
          }),
        });
        if (
          !plainObject(result) ||
          typeof result.access_token !== "string" ||
          result.access_token.length === 0
        ) {
          throw new TracrProviderError("unauthorized");
        }
        const expiresIn = Number(result.expires_in);
        token = result.access_token;
        tokenExpiresAt =
          currentTime +
          (Number.isFinite(expiresIn) ? expiresIn * 1_000 : 60_000);
        return token;
      })().finally(() => {
        pendingToken = undefined;
      });
    }
    return pendingToken;
  }

  async function authenticatedFetch(path, options = {}) {
    const bearer = await accessToken();
    return fetchWithTimeout(
      new URL(path, ensureTrailingSlash(resolvedBaseUrl)).href,
      {
        ...options,
        headers: {
          authorization: `Bearer ${bearer}`,
          ...(options.headers ?? {}),
        },
      },
    );
  }

  async function fetchWithTimeout(url, init) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), requestTimeoutMs);
    try {
      return await fetchImpl(url, { ...init, signal: controller.signal });
    } catch {
      if (controller.signal.aborted) throw new TracrProviderError("timeout");
      throw new TracrProviderError("upstream-unavailable");
    } finally {
      clearTimeout(timeout);
    }
  }

  async function fetchJson(url, init) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), requestTimeoutMs);
    try {
      const response = await fetchImpl(url, {
        ...init,
        signal: controller.signal,
      });
      if (!response.ok) throw statusError(response.status);
      const contentType = response.headers.get("content-type") ?? "";
      if (!/^application\/json(?:\s*;|$)/i.test(contentType)) {
        cancelBody(response);
        throw new TracrProviderError("invalid-response");
      }
      return await readBoundedJson(
        response,
        maxResponseBytes,
        controller.signal,
      );
    } catch (error) {
      if (controller.signal.aborted) throw new TracrProviderError("timeout");
      if (error instanceof TracrProviderError) throw error;
      throw new TracrProviderError("upstream-unavailable");
    } finally {
      clearTimeout(timeout);
    }
  }

  return {
    async getDiamond(value) {
      const tracrId = normalizeTracrId(value);
      const isV2 = /\/v2\/?$/i.test(resolvedBaseUrl.pathname);
      const diamondPath = isV2
        ? `diamonds/?search=${encodeURIComponent(tracrId)}`
        : `diamonds/${encodeURIComponent(tracrId)}`;
      const payload = await fetchJson(
        new URL(diamondPath, ensureTrailingSlash(resolvedBaseUrl)).href,
        {
          method: "GET",
          headers: { authorization: `Bearer ${await accessToken()}` },
        },
      );
      const selectedPayload = isV2
        ? selectV2SearchResult(payload, tracrId)
        : payload;
      const diamond = normalizeTracrDiamond(selectedPayload);
      if (diamond.tracrId !== tracrId) {
        throw new TracrProviderError("invalid-response");
      }
      return {
        diamond,
        fetchedAt: toIsoString(now()),
        mode: "live",
      };
    },
    async getHistory(value) {
      const tracrId = normalizeTracrId(value);
      const bearer = await accessToken();
      const payload = await fetchJson(
        new URL(
          `diamonds/${encodeURIComponent(tracrId)}/history`,
          ensureTrailingSlash(resolvedBaseUrl),
        ).href,
        {
          method: "GET",
          headers: { authorization: `Bearer ${bearer}` },
        },
      );
      const content = plainObject(payload)?.content ?? payload;
      if (Array.isArray(content)) return cleanValue(content) ?? [];
      if (!plainObject(content))
        throw new TracrProviderError("invalid-response");
      if (looksLikeDiamond(content)) {
        return [normalizeTracrDiamond(content)];
      }
      const values = Object.values(content).flatMap((value) =>
        Array.isArray(value) ? value : [value],
      );
      return values
        .filter(looksLikeDiamond)
        .map((value) => normalizeTracrDiamond(value));
    },
    async getFile(value, fileHash) {
      const tracrId = normalizeTracrId(value);
      validateFileHash(fileHash);
      const response = await authenticatedFetch(
        `diamonds/${encodeURIComponent(tracrId)}/files/${encodeURIComponent(fileHash)}`,
        { method: "GET", redirect: "manual" },
      );
      if (response.status !== 302) {
        cancelBody(response);
        throw statusError(response.status);
      }
      const location = response.headers.get("location");
      if (!location) throw new TracrProviderError("invalid-response");
      let resolved;
      try {
        resolved = new URL(location);
      } catch {
        throw new TracrProviderError("invalid-response");
      }
      if (
        resolved.protocol !== "https:" ||
        !approvedFileHosts.some(
          (host) =>
            resolved.hostname === host ||
            resolved.hostname.endsWith(`.${host}`),
        )
      ) {
        throw new TracrProviderError("invalid-response");
      }
      return resolved.href;
    },
  };
}

async function readBoundedJson(response, maximumBytes, signal) {
  const declaredLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > maximumBytes) {
    cancelBody(response);
    throw new TracrProviderError("response-too-large");
  }
  if (!response.body) throw new TracrProviderError("invalid-response");
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await readChunk(reader, signal);
      if (done) break;
      size += value.byteLength;
      if (size > maximumBytes) {
        void reader.cancel().catch(() => undefined);
        throw new TracrProviderError("response-too-large");
      }
      chunks.push(Buffer.from(value));
    }
  } catch (error) {
    if (error instanceof TracrProviderError) throw error;
    throw new TracrProviderError("invalid-response");
  } finally {
    reader.releaseLock();
  }
  try {
    return JSON.parse(Buffer.concat(chunks, size).toString("utf8"));
  } catch {
    throw new TracrProviderError("invalid-response");
  }
}

function readChunk(reader, signal) {
  if (!signal) return reader.read();
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
    reader.read().then(
      (result) => {
        signal.removeEventListener("abort", onAbort);
        resolve(result);
      },
      (error) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
}

function objectiveVerificationFrom(source) {
  const result = {};
  if (typeof source.polished_objective_verification === "boolean") {
    result.polished = source.polished_objective_verification;
  }
  if (source.polished_objective_verification_results !== undefined) {
    result.polishedResults = cleanValue(
      source.polished_objective_verification_results,
    );
  }
  if (typeof source.rough_objective_verification === "boolean") {
    result.rough = source.rough_objective_verification;
  }
  if (source.rough_objective_verification_results !== undefined) {
    result.roughResults = cleanValue(
      source.rough_objective_verification_results,
    );
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

function extractGrading(source) {
  const certificates = plainObject(source.polished)?.grading_certificates;
  return Array.isArray(certificates) && certificates.length > 0
    ? { certificates }
    : undefined;
}

function extractAssets(source) {
  const groups = [
    plainObject(source.rough)?.images,
    plainObject(source.rough)?.videos,
    plainObject(source.polished)?.images,
    plainObject(source.polished)?.videos,
    plainObject(source.polished)?.grading_certificates,
    plainObject(source.polished)?.scan_reports,
  ];
  const assets = groups.flatMap((group) => (Array.isArray(group) ? group : []));
  return assets.length > 0 ? assets : undefined;
}

function selectV2SearchResult(payload, tracrId) {
  const results = plainObject(payload)?.results;
  if (!Array.isArray(results)) throw new TracrProviderError("invalid-response");
  const matches = results.filter((result) => {
    const item = plainObject(result);
    const diamond = plainObject(item?.diamond);
    if (item?.identity_type !== "diamond_id" || !diamond) return false;
    try {
      return normalizeTracrId(diamond.diamond_id) === tracrId;
    } catch {
      return false;
    }
  });
  if (matches.length === 0) throw new TracrProviderError("not-found");
  if (matches.length > 1) throw new TracrProviderError("ambiguous");
  return matches[0];
}

function looksLikeDiamond(value) {
  const object = plainObject(value);
  return Boolean(
    object &&
    firstDefined(
      object.diamond_id,
      object.tracr_id,
      object.tracrId,
      object.diamondId,
      object.id,
    ),
  );
}

function cleanValue(value, depth = 0) {
  if (value === null || value === undefined || depth > MAX_DETAIL_DEPTH) {
    return undefined;
  }
  if (typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number")
    return Number.isFinite(value) ? value : undefined;
  if (Array.isArray(value)) {
    if (value.length > MAX_DETAIL_ARRAY) return undefined;
    const values = value
      .map((item) => cleanValue(item, depth + 1))
      .filter((item) => item !== undefined);
    return values.length > 0 || value.length === 0 ? values : undefined;
  }
  const object = plainObject(value);
  if (!object) return undefined;
  const result = {};
  for (const [key, item] of Object.entries(object).slice(0, MAX_DETAIL_KEYS)) {
    const cleaned = cleanValue(item, depth + 1);
    if (cleaned !== undefined) result[key] = cleaned;
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

function cleanScalar(value) {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function firstDefined(...values) {
  return values.find((value) => value !== undefined && value !== null);
}

function plainObject(value) {
  return value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.getPrototypeOf(value) === Object.prototype
    ? value
    : undefined;
}

function add(target, key, value) {
  if (value !== undefined) target[key] = value;
}

function requireSecret(value) {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error("Missing Tracr configuration");
  }
}

function requireHttpsUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error("Invalid Tracr URL");
  }
  if (url.protocol !== "https:") throw new Error("Invalid Tracr URL");
  return url;
}

function normalizeHost(value) {
  if (typeof value !== "string" || value.length === 0) {
    throw new Error("Invalid Tracr file host");
  }
  let url;
  try {
    url = new URL(`https://${value}`);
  } catch {
    throw new Error("Invalid Tracr file host");
  }
  if (url.hostname !== value.toLowerCase() || url.pathname !== "/") {
    throw new Error("Invalid Tracr file host");
  }
  return url.hostname;
}

function ensureTrailingSlash(url) {
  return new URL(url.href.endsWith("/") ? url.href : `${url.href}/`);
}

function validateFileHash(value) {
  if (typeof value !== "string" || !FILE_HASH_PATTERN.test(value)) {
    throw new TracrProviderError("invalid-response");
  }
}

function statusError(status) {
  if (status === 401 || status === 403)
    return new TracrProviderError("unauthorized");
  if (status === 404 || status === 410)
    return new TracrProviderError("not-found");
  if (status === 409) return new TracrProviderError("ambiguous");
  if (status === 422) return new TracrProviderError("invalid-response");
  if (status === 429) return new TracrProviderError("rate-limited");
  return new TracrProviderError("upstream-unavailable");
}

function cancelBody(response) {
  try {
    void response.body?.cancel().catch(() => undefined);
  } catch {
    // The body may already be locked or canceled.
  }
}

function toMilliseconds(value) {
  const milliseconds =
    value instanceof Date
      ? value.getTime()
      : typeof value === "number"
        ? value
        : Date.parse(value);
  if (!Number.isFinite(milliseconds)) throw new Error("Invalid clock value");
  return milliseconds;
}

function toIsoString(value) {
  return new Date(toMilliseconds(value)).toISOString();
}
