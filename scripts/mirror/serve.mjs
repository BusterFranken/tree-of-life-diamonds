import { createServer } from "node:http";
import { isIP } from "node:net";
import { readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { loadLocalCommerceCatalog } from "./local-commerce-catalog.mjs";
import { createQuotationHandler, createResendSender } from "./quotation.mjs";
import { createAccountHandler, createAccountRateLimiter } from "./account.mjs";
import { createDemoAccountAdapters } from "./demo-account.mjs";
import { createSupabaseAccountAdapters } from "./supabase-account.mjs";
import { createDemoTracrProvider, createTracrXpsProvider } from "./tracr.mjs";

const DEFAULT_HOST = "127.0.0.1";
const DEFAULT_PORT = 4173;
const DEFAULT_ROOT = path.resolve("mirror/site");
const CANONICAL_REDIRECTS = new Map([
  ["/checkout", "/request-for-quotation"],
  ["/checkout/", "/request-for-quotation"],
  ["/checkout/index.html", "/request-for-quotation"],
  ["/request-for-quotation", "/request-for-quotation"],
  ["/request-for-quotation/", "/request-for-quotation"],
  ["/request-for-quotation/index.html", "/request-for-quotation"],
]);

const MIME_TYPES = new Map([
  [".avif", "image/avif"],
  [".css", "text/css; charset=utf-8"],
  [".gif", "image/gif"],
  [".htm", "text/html; charset=utf-8"],
  [".html", "text/html; charset=utf-8"],
  [".ico", "image/x-icon"],
  [".jpeg", "image/jpeg"],
  [".jpg", "image/jpeg"],
  [".js", "text/javascript; charset=utf-8"],
  [".json", "application/json; charset=utf-8"],
  [".mjs", "text/javascript; charset=utf-8"],
  [".mp4", "video/mp4"],
  [".otf", "font/otf"],
  [".pdf", "application/pdf"],
  [".png", "image/png"],
  [".svg", "image/svg+xml"],
  [".ttf", "font/ttf"],
  [".txt", "text/plain; charset=utf-8"],
  [".webm", "video/webm"],
  [".webp", "image/webp"],
  [".woff", "font/woff"],
  [".woff2", "font/woff2"],
  [".xml", "application/xml; charset=utf-8"],
]);

function isContained(root, candidate) {
  const relative = path.relative(root, candidate);
  return (
    relative === "" ||
    (!relative.startsWith(`..${path.sep}`) &&
      relative !== ".." &&
      !path.isAbsolute(relative))
  );
}

function normalizeRequestPath(requestUrl) {
  const queryIndex = requestUrl.indexOf("?");
  const rawPath =
    queryIndex === -1 ? requestUrl : requestUrl.slice(0, queryIndex);
  if (!rawPath.startsWith("/") || rawPath.startsWith("//")) {
    return null;
  }

  let decoded = rawPath;
  for (let depth = 0; depth < 10; depth += 1) {
    let next;
    try {
      next = decodeURIComponent(decoded);
    } catch {
      return null;
    }
    if (next === decoded) {
      break;
    }
    decoded = next;
    if (depth === 9) {
      return null;
    }
  }

  if (
    decoded.includes("\0") ||
    decoded.includes("\\") ||
    decoded.startsWith("//") ||
    decoded.split("/").some((segment) => segment === "." || segment === "..")
  ) {
    return null;
  }

  return decoded.replace(/\/{2,}/g, "/");
}

function canonicalRedirectFor(requestPath) {
  if (requestPath === null || requestPath === "/request-for-quotation") {
    return undefined;
  }
  const semanticPath = requestPath.replace(/[A-Z]/g, (letter) =>
    letter.toLowerCase(),
  );
  return CANONICAL_REDIRECTS.get(semanticPath);
}

async function resolveFile(root, requestPath) {
  if (requestPath === null) {
    return null;
  }

  let candidate = path.resolve(root, requestPath.slice(1));
  if (!isContained(root, candidate)) {
    return null;
  }

  let candidateStats;
  try {
    candidateStats = await stat(candidate);
  } catch (error) {
    if (error?.code === "ENOENT" || error?.code === "ENOTDIR") {
      return null;
    }
    throw error;
  }

  if (candidateStats.isDirectory()) {
    candidate = path.join(candidate, "index.html");
  } else if (!candidateStats.isFile()) {
    return null;
  }

  let resolved;
  try {
    resolved = await realpath(candidate);
    candidateStats = await stat(resolved);
  } catch (error) {
    if (error?.code === "ENOENT" || error?.code === "ENOTDIR") {
      return null;
    }
    throw error;
  }

  if (!isContained(root, resolved) || !candidateStats.isFile()) {
    return null;
  }

  return { path: resolved, size: candidateStats.size };
}

function sendPlain(response, statusCode, body) {
  const bytes = Buffer.from(body);
  response.statusCode = statusCode;
  response.setHeader("content-type", "text/plain; charset=utf-8");
  response.setHeader("content-length", String(bytes.byteLength));
  response.setHeader("x-content-type-options", "nosniff");
  response.end(bytes);
}

export async function createMirrorServer({
  root = DEFAULT_ROOT,
  quotationHandler,
  accountHandler,
} = {}) {
  const resolvedRoot = await realpath(path.resolve(root));
  const rootStats = await stat(resolvedRoot);
  if (!rootStats.isDirectory()) {
    throw new Error(`Mirror root is not a directory: ${resolvedRoot}`);
  }

  return createServer(async (request, response) => {
    try {
      const requestPath = normalizeRequestPath(request.url ?? "/");
      const canonicalLocation = canonicalRedirectFor(requestPath);
      if (
        canonicalLocation &&
        (request.method === "GET" || request.method === "HEAD")
      ) {
        response.statusCode = 302;
        response.setHeader("location", canonicalLocation);
        response.setHeader("content-length", "0");
        response.setHeader("x-content-type-options", "nosniff");
        response.end();
        return;
      }

      if (requestPath === "/api/quotation") {
        if (request.method !== "POST") {
          response.setHeader("allow", "POST");
          sendJsonAndCloseRequest(request, response, 405, {
            ok: false,
            code: "method-not-allowed",
          });
          return;
        }
        if (quotationHandler) {
          await quotationHandler(request, response);
        } else {
          sendJsonAndCloseRequest(request, response, 503, {
            ok: false,
            code: "service-unavailable",
          });
        }
        return;
      }

      if (requestPath?.startsWith("/api/account/")) {
        const rawPath = (request.url ?? "/").split("?", 1)[0];
        if (rawPath !== requestPath) {
          sendJsonAndCloseRequest(request, response, 404, {
            ok: false,
            code: "not-found",
          });
          return;
        }
        if (accountHandler) {
          await accountHandler(request, response, requestPath);
        } else {
          sendJsonAndCloseRequest(request, response, 503, {
            ok: false,
            code: "service-unavailable",
          });
        }
        return;
      }

      if (requestPath?.toLowerCase().startsWith("/api/account/")) {
        sendJsonAndCloseRequest(request, response, 404, {
          ok: false,
          code: "not-found",
        });
        return;
      }

      if (request.method !== "GET" && request.method !== "HEAD") {
        response.setHeader("allow", "GET, HEAD");
        sendPlain(response, 405, "Method not allowed\n");
        return;
      }

      const file = await resolveFile(resolvedRoot, requestPath);
      if (!file) {
        sendPlain(response, 404, "Not found\n");
        return;
      }

      response.statusCode = 200;
      response.setHeader(
        "content-type",
        MIME_TYPES.get(path.extname(file.path).toLowerCase()) ??
          "application/octet-stream",
      );
      response.setHeader("content-length", String(file.size));
      response.setHeader("x-content-type-options", "nosniff");
      if (request.method === "HEAD") {
        response.end();
        return;
      }

      response.end(await readFile(file.path));
    } catch (error) {
      console.error("Mirror request failed", error);
      if (!response.headersSent) {
        sendPlain(response, 500, "Internal server error\n");
      } else {
        response.destroy();
      }
    }
  });
}

function sendJson(response, statusCode, body) {
  const bytes = Buffer.from(JSON.stringify(body));
  response.statusCode = statusCode;
  response.setHeader("content-type", "application/json; charset=utf-8");
  response.setHeader("content-length", String(bytes.byteLength));
  response.setHeader("cache-control", "no-store");
  response.setHeader("x-content-type-options", "nosniff");
  response.end(bytes);
}

function sendJsonAndCloseRequest(request, response, statusCode, body) {
  response.setHeader("connection", "close");
  response.once("finish", () => {
    if (!request.destroyed) request.destroy();
  });
  sendJson(response, statusCode, body);
}

function parseCliOptions(argv) {
  const options = {
    host: process.env.MIRROR_HOST ?? DEFAULT_HOST,
    port: Number(process.env.MIRROR_PORT ?? DEFAULT_PORT),
    root: path.resolve(process.env.MIRROR_ROOT ?? DEFAULT_ROOT),
  };

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (
      argument === "--host" ||
      argument === "--port" ||
      argument === "--root"
    ) {
      const value = argv[index + 1];
      if (!value) {
        throw new Error(`Missing value for ${argument}`);
      }
      index += 1;
      if (argument === "--host") options.host = value;
      if (argument === "--port") options.port = Number(value);
      if (argument === "--root") options.root = path.resolve(value);
      continue;
    }
    throw new Error(`Unknown argument: ${argument}`);
  }

  if (
    !Number.isInteger(options.port) ||
    options.port < 0 ||
    options.port > 65_535
  ) {
    throw new Error(`Invalid port: ${options.port}`);
  }

  return options;
}

export function createCliQuotationHandler({
  catalog,
  environment = process.env,
  fetchImpl = fetch,
}) {
  const apiKey = environment.RESEND_API_KEY;
  const from = environment.QUOTATION_FROM_EMAIL;
  const to = environment.QUOTATION_TO_EMAIL ?? "vuurvogel33@gmail.com";
  const sendEmail =
    apiKey && from
      ? createResendSender({ apiKey, from, to, fetchImpl })
      : undefined;
  return createQuotationHandler({ catalog, sendEmail });
}

export function createCliAccountHandler({
  environment = process.env,
  fetchImpl = fetch,
  origin,
} = {}) {
  const mode = environment.ACCOUNT_MODE ?? "disabled";
  if (mode === "disabled") return undefined;
  const configuredOrigin = environment.ACCOUNT_PUBLIC_ORIGIN ?? origin;
  const clientAddress = createClientAddressResolver(environment);
  if (mode === "demo") {
    const adapters = createDemoAccountAdapters();
    return createAccountHandler({
      ...adapters,
      tracrProvider: createDemoTracrProvider(),
      origin: configuredOrigin,
      rateLimiter: createAccountRateLimiter(),
      clientAddress,
    });
  }
  if (mode !== "live") throw new Error("Invalid ACCOUNT_MODE");
  if (!environment.ACCOUNT_PUBLIC_ORIGIN) {
    throw new Error("Missing ACCOUNT_PUBLIC_ORIGIN");
  }
  const publicOrigin = new URL(environment.ACCOUNT_PUBLIC_ORIGIN);
  if (
    publicOrigin.protocol !== "https:" ||
    publicOrigin.origin !== publicOrigin.href.replace(/\/$/, "")
  ) {
    throw new Error("Invalid ACCOUNT_PUBLIC_ORIGIN");
  }
  const adapters = createSupabaseAccountAdapters({
    url: environment.SUPABASE_URL,
    publishableKey: environment.SUPABASE_PUBLISHABLE_KEY,
    fetchImpl,
  });
  const fileUrlHosts = (environment.TRACR_FILE_URL_HOSTS ?? "")
    .split(",")
    .map((host) => host.trim())
    .filter(Boolean);
  const tracrProvider = createTracrXpsProvider({
    clientId: environment.TRACR_CLIENT_ID,
    clientSecret: environment.TRACR_CLIENT_SECRET,
    authUrl: environment.TRACR_AUTH_URL ?? "https://auth.tracr.com/oauth/token",
    baseUrl: environment.TRACR_XPS_BASE_URL,
    fileUrlHosts,
    fetchImpl,
  });
  return createAccountHandler({
    ...adapters,
    tracrProvider,
    origin: publicOrigin.origin,
    rateLimiter: createAccountRateLimiter(),
    clientAddress,
  });
}

export function createClientAddressResolver(environment = process.env) {
  const trustedProxy = environment.ACCOUNT_TRUST_PROXY_ADDRESS;
  if (!trustedProxy) {
    return (request) => request.socket.remoteAddress || "unknown";
  }
  return (request) => {
    const remoteAddress = request.socket.remoteAddress || "unknown";
    if (remoteAddress !== trustedProxy) return remoteAddress;
    const forwarded = request.headers["x-forwarded-for"];
    if (typeof forwarded !== "string") return remoteAddress;
    const addresses = forwarded
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean);
    const nearest = addresses.at(-1);
    return nearest && isIP(nearest) ? nearest : remoteAddress;
  };
}

async function runCli() {
  const options = parseCliOptions(process.argv.slice(2));
  const catalog = await loadLocalCommerceCatalog({
    filePath: path.join(options.root, "local-commerce/catalog.json"),
  });
  const quotationHandler = createCliQuotationHandler({ catalog });
  const origin = `http://${options.host}:${options.port}`;
  const accountHandler = createCliAccountHandler({ origin });
  const server = await createMirrorServer({
    root: options.root,
    quotationHandler,
    accountHandler,
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port, options.host, () => {
      server.off("error", reject);
      resolve();
    });
  });

  const address = server.address();
  const port =
    typeof address === "object" && address ? address.port : options.port;
  console.log(`Serving ${options.root} at http://${options.host}:${port}`);
}

const invokedPath = process.argv[1]
  ? pathToFileURL(path.resolve(process.argv[1])).href
  : null;
if (invokedPath === import.meta.url) {
  runCli().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
