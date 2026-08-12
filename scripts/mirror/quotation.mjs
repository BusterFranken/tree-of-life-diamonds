import { randomUUID } from "node:crypto";

import { formatEuro, resolveCartLines } from "./local-commerce-catalog.mjs";

const MAX_BODY_BYTES = 32 * 1024;
const MAX_PROVIDER_RESPONSE_BYTES = 32 * 1024;
const FIELD_LIMITS = {
  firstName: 120,
  email: 254,
  phone: 50,
  residence: 120,
  message: 5_000,
};

export function createRateLimiter({
  limit = 5,
  windowMs = 600_000,
  now = Date.now,
} = {}) {
  const attemptsByAddress = new Map();

  return (address) => {
    const currentTime = now();
    const attempts = (attemptsByAddress.get(address) ?? []).filter(
      (attemptedAt) => currentTime - attemptedAt < windowMs,
    );
    if (attempts.length >= limit) {
      attemptsByAddress.set(address, attempts);
      return false;
    }
    attempts.push(currentTime);
    attemptsByAddress.set(address, attempts);
    return true;
  };
}

export function buildQuotationEmail({
  requestId,
  submittedAt,
  customer,
  resolvedCart,
}) {
  const subject = `Quotation request ${requestId}`;
  const lineText = resolvedCart.lines.map((line) => {
    const size = line.size ? `, size ${line.size}` : "";
    return `- ${line.name}${size}: ${line.quantity} × ${formatEuro(line.unitPriceCents)} = ${formatEuro(line.quantity * line.unitPriceCents)}`;
  });
  const lineHtml = resolvedCart.lines
    .map((line) => {
      const size = line.size ? `, size ${escapeHtml(line.size)}` : "";
      return `<li>${escapeHtml(line.name)}${size}: ${line.quantity} × ${escapeHtml(formatEuro(line.unitPriceCents))} = ${escapeHtml(formatEuro(line.quantity * line.unitPriceCents))}</li>`;
    })
    .join("");
  const estimatedTotal = formatEuro(resolvedCart.totalCents);
  const followUp =
    "A Tree of Life diamond expert should contact this customer to discuss the quotation request.";

  return {
    requestId,
    replyTo: customer.email,
    subject,
    text: [
      `Quotation request ${requestId}`,
      `Submitted at: ${submittedAt}`,
      "",
      `First name: ${customer.firstName}`,
      `Email: ${customer.email}`,
      `Phone: ${customer.phone}`,
      `Residence: ${customer.residence}`,
      `Message: ${customer.message}`,
      "",
      "Selected products:",
      ...lineText,
      `Estimated total: ${estimatedTotal}`,
      "",
      followUp,
    ].join("\n"),
    html: [
      `<h1>Quotation request ${escapeHtml(requestId)}</h1>`,
      `<p><strong>Submitted at:</strong> ${escapeHtml(submittedAt)}</p>`,
      "<h2>Customer</h2>",
      "<dl>",
      `<dt>First name</dt><dd>${escapeHtml(customer.firstName)}</dd>`,
      `<dt>Email</dt><dd>${escapeHtml(customer.email)}</dd>`,
      `<dt>Phone</dt><dd>${escapeHtml(customer.phone)}</dd>`,
      `<dt>Residence</dt><dd>${escapeHtml(customer.residence)}</dd>`,
      `<dt>Message</dt><dd>${escapeHtml(customer.message)}</dd>`,
      "</dl>",
      "<h2>Selected products</h2>",
      `<ul>${lineHtml}</ul>`,
      `<p><strong>Estimated total: ${escapeHtml(estimatedTotal)}</strong></p>`,
      `<p>${escapeHtml(followUp)}</p>`,
    ].join(""),
  };
}

export function createResendSender({
  apiKey,
  from,
  to,
  fetchImpl = fetch,
  timeoutMs = 10_000,
}) {
  return async ({ requestId, subject, html, text, replyTo }) => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          authorization: `Bearer ${apiKey}`,
          "content-type": "application/json",
          "user-agent": "TreeOfLifeLocalQuotation/1.0",
          "idempotency-key": requestId,
        },
        body: JSON.stringify({
          from,
          to: [to],
          subject,
          html,
          text,
          replyTo,
        }),
        signal: controller.signal,
      });
      if (!response.ok) {
        cancelResponseBody(response);
        throw new Error("Quotation delivery failed");
      }

      const result = await readBoundedJsonResponse(response, controller.signal);
      if (
        !isPlainObject(result) ||
        typeof result.id !== "string" ||
        result.id.trim().length === 0
      ) {
        throw new Error("Quotation delivery failed");
      }
      return { id: result.id };
    } catch {
      throw new Error("Quotation delivery failed");
    } finally {
      clearTimeout(timeout);
    }
  };
}

export function createQuotationHandler({
  catalog,
  sendEmail,
  rateLimiter = createRateLimiter(),
  now = Date.now,
  createRequestId = randomUUID,
}) {
  const productsBySlug = new Map(
    catalog.products.map((product) => [product.slug, product]),
  );

  return async (request, response) => {
    if (request.method !== "POST") {
      response.setHeader("allow", "POST");
      sendJsonAndCloseRequest(request, response, 405, {
        ok: false,
        code: "method-not-allowed",
      });
      return;
    }

    const expectedOrigin = requestOrigin(request);
    if (!expectedOrigin || request.headers.origin !== expectedOrigin) {
      sendJsonAndCloseRequest(request, response, 403, {
        ok: false,
        code: "invalid-origin",
      });
      return;
    }

    const contentType = request.headers["content-type"];
    if (
      typeof contentType !== "string" ||
      contentType.split(";", 1)[0].trim().toLowerCase() !== "application/json"
    ) {
      sendJsonAndCloseRequest(request, response, 415, {
        ok: false,
        code: "unsupported-media-type",
      });
      return;
    }

    const address = request.socket.remoteAddress ?? "unknown";
    if (!rateLimiter(address)) {
      sendJsonAndCloseRequest(request, response, 429, {
        ok: false,
        code: "rate-limit-exceeded",
      });
      return;
    }

    const bodyResult = await readBoundedBody(request);
    if (bodyResult.tooLarge) {
      sendJsonAndCloseRequest(request, response, 413, {
        ok: false,
        code: "payload-too-large",
      });
      return;
    }

    let input;
    try {
      input = JSON.parse(bodyResult.text);
    } catch {
      sendJson(response, 400, { ok: false, code: "invalid-json" });
      return;
    }
    const validated = validateQuotation(input, catalog);
    if (!validated) {
      sendJson(response, 400, { ok: false, code: "invalid-request" });
      return;
    }

    if (typeof sendEmail !== "function") {
      sendJson(response, 503, {
        ok: false,
        code: "service-unavailable",
      });
      return;
    }

    const requestId = createRequestId();
    const submittedAt = new Date(now()).toISOString();
    const resolvedCart = {
      ...validated.resolvedCart,
      lines: validated.resolvedCart.lines.map((line) => ({
        ...line,
        name: productsBySlug.get(line.slug).name,
      })),
    };
    const delivery = buildQuotationEmail({
      requestId,
      submittedAt,
      customer: validated.customer,
      resolvedCart,
    });

    try {
      await sendEmail(delivery);
    } catch {
      sendJson(response, 502, { ok: false, code: "delivery-failed" });
      return;
    }
    sendJson(response, 202, { ok: true, requestId });
  };
}

function requestOrigin(request) {
  const host = request.headers.host;
  if (typeof host !== "string" || host.length === 0) return undefined;
  return `${request.socket.encrypted ? "https" : "http"}://${host}`;
}

function readBoundedBody(request) {
  const declaredLength = Number(request.headers["content-length"]);
  if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) {
    request.resume();
    return Promise.resolve({ tooLarge: true, text: "" });
  }

  return new Promise((resolve, reject) => {
    const chunks = [];
    let byteLength = 0;
    let settled = false;

    request.on("data", (chunk) => {
      if (settled) return;
      byteLength += chunk.byteLength;
      if (byteLength > MAX_BODY_BYTES) {
        settled = true;
        chunks.length = 0;
        request.resume();
        resolve({ tooLarge: true, text: "" });
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", () => {
      if (!settled) {
        settled = true;
        resolve({
          tooLarge: false,
          text: Buffer.concat(chunks, byteLength).toString("utf8"),
        });
      }
    });
    request.on("error", (error) => {
      if (!settled) {
        settled = true;
        reject(error);
      }
    });
  });
}

function validateQuotation(input, catalog) {
  if (!isPlainObject(input) || !isPlainObject(input.customer)) return undefined;
  if (typeof input.website !== "string" || input.website.trim() !== "") {
    return undefined;
  }

  const customer = {};
  for (const [field, limit] of Object.entries(FIELD_LIMITS)) {
    const value = input.customer[field];
    if (field === "message" && value === undefined) {
      customer[field] = "";
      continue;
    }
    if (typeof value !== "string") return undefined;
    const trimmed = value.trim();
    if (field !== "message" && trimmed.length === 0) return undefined;
    if (trimmed.length > limit) return undefined;
    customer[field] = trimmed;
  }
  if (!isValidEmail(customer.email)) return undefined;
  if (!Array.isArray(input.lines) || input.lines.length === 0) return undefined;

  const quantitiesByVariant = new Map();
  for (const line of input.lines) {
    if (
      !isPlainObject(line) ||
      typeof line.slug !== "string" ||
      !Number.isInteger(line.quantity) ||
      line.quantity < 1 ||
      line.quantity > 20 ||
      (line.size !== undefined && typeof line.size !== "string")
    ) {
      return undefined;
    }
    const singlyResolved = resolveCartLines(catalog, [line]);
    if (singlyResolved.lines.length !== 1) return undefined;
    const resolvedLine = singlyResolved.lines[0];
    const variant = `${resolvedLine.slug}:${resolvedLine.size ?? "default"}`;
    const quantity =
      (quantitiesByVariant.get(variant) ?? 0) + resolvedLine.quantity;
    if (quantity > 20) return undefined;
    quantitiesByVariant.set(variant, quantity);
  }
  if (quantitiesByVariant.size > 20) return undefined;

  const resolvedCart = resolveCartLines(catalog, input.lines);
  if (resolvedCart.lines.length !== quantitiesByVariant.size) return undefined;
  return { customer, resolvedCart };
}

function isValidEmail(email) {
  if (
    email.length > FIELD_LIMITS.email ||
    /[\x00-\x20\x7f]/.test(email) ||
    !/^[\x21-\x7e]+$/.test(email)
  ) {
    return false;
  }
  const parts = email.split("@");
  if (parts.length !== 2) return false;
  const [local, domain] = parts;
  if (
    local.length < 1 ||
    local.length > 64 ||
    !/^[A-Za-z0-9!#$%&'*+/=?^_`{|}~.-]+$/.test(local) ||
    local.startsWith(".") ||
    local.endsWith(".") ||
    local.includes("..")
  ) {
    return false;
  }

  const labels = domain.split(".");
  return (
    domain.length <= 253 &&
    labels.length >= 2 &&
    labels.every(
      (label) =>
        label.length >= 1 &&
        label.length <= 63 &&
        /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/.test(label),
    ) &&
    /^[A-Za-z]{2,63}$/.test(labels.at(-1))
  );
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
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

function cancelResponseBody(response) {
  try {
    void response.body?.cancel().catch(() => undefined);
  } catch {
    // The transport can already have canceled or errored the body.
  }
}

async function readBoundedJsonResponse(response, signal) {
  const declaredLength = Number(response.headers.get("content-length"));
  if (
    Number.isFinite(declaredLength) &&
    declaredLength > MAX_PROVIDER_RESPONSE_BYTES
  ) {
    cancelResponseBody(response);
    throw new Error("Quotation delivery failed");
  }
  if (!response.body) throw new Error("Quotation delivery failed");

  const reader = response.body.getReader();
  const chunks = [];
  let byteLength = 0;
  try {
    while (true) {
      const { done, value } = await readChunk(reader, signal);
      if (done) break;
      byteLength += value.byteLength;
      if (byteLength > MAX_PROVIDER_RESPONSE_BYTES) {
        throw new Error("Quotation delivery failed");
      }
      chunks.push(Buffer.from(value));
    }
  } catch {
    cancelReader(reader);
    throw new Error("Quotation delivery failed");
  } finally {
    reader.releaseLock();
  }

  try {
    return JSON.parse(Buffer.concat(chunks, byteLength).toString("utf8"));
  } catch {
    throw new Error("Quotation delivery failed");
  }
}

function cancelReader(reader) {
  try {
    void reader.cancel().catch(() => undefined);
  } catch {
    // The transport can already have canceled or errored the reader.
  }
}

function readChunk(reader, signal) {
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

function isPlainObject(value) {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.getPrototypeOf(value) === Object.prototype
  );
}
