import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { renderAccountPage } from "./account-page.mjs";

const ADAPTER_TAG =
  '<script src="/local-commerce/local-commerce.js" data-local-commerce="true"></script>';
const ACCOUNT_TAG =
  '<script src="/local-account/local-account.js" data-local-account="true"></script>';
const ACCOUNT_NAV =
  '<a href="/account" class="navbar2_link account-nav-link w-inline-block" data-local-account-nav="true" aria-label="Login"><svg aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1"><circle cx="12" cy="8" r="4"></circle><path d="M4 21a8 8 0 0 1 16 0"></path></svg><span data-account-nav-label>Login</span></a>';
const RAW_TEXT_ELEMENTS = new Set(["script", "style", "textarea", "title"]);

export async function installLocalCommerce({
  siteRoot,
  routes,
  clientSourcePath,
  accountClientSourcePath,
}) {
  const resolvedSiteRoot = path.resolve(siteRoot);
  const clientTarget = resolveContained(
    resolvedSiteRoot,
    "local-commerce/local-commerce.js",
  );
  const clientSource = await readFile(clientSourcePath, "utf8");

  await mkdir(path.dirname(clientTarget), { recursive: true });
  await writeFile(clientTarget, clientSource);

  if (accountClientSourcePath) {
    const accountClientSource = await readFile(accountClientSourcePath, "utf8");
    const accountClientTarget = resolveContained(
      resolvedSiteRoot,
      "local-account/local-account.js",
    );
    await mkdir(path.dirname(accountClientTarget), { recursive: true });
    await writeFile(accountClientTarget, accountClientSource);
  }

  const shellRoute = routes.find(
    (route) =>
      route?.route === "/request-for-quotation" ||
      route === "/request-for-quotation",
  );
  let accountGenerated = false;
  if (shellRoute && accountClientSourcePath) {
    const shellHtml = await readFile(
      resolveContained(resolvedSiteRoot, routeHtmlPath(shellRoute)),
      "utf8",
    );
    try {
      const accountHtml = renderAccountPage({ shellHtml });
      const accountTarget = resolveContained(
        resolvedSiteRoot,
        "account/index.html",
      );
      await mkdir(path.dirname(accountTarget), { recursive: true });
      await writeFile(accountTarget, accountHtml);
      accountGenerated = true;
    } catch (error) {
      if (!/Account shell boundaries not found/.test(String(error)))
        throw error;
    }
  }

  const installedRoutes = accountGenerated
    ? [
        ...routes.filter((route) => route?.route !== "/account"),
        { route: "/account", html: "account/index.html" },
      ]
    : routes;
  for (const route of installedRoutes) {
    const htmlPath = routeHtmlPath(route);
    const target = resolveContained(resolvedSiteRoot, htmlPath);
    const html = await readFile(target, "utf8");
    const installed = installIntoHtml(html, {
      removeObsoleteQuotation: isQuotationRoute(route, htmlPath),
      installAccount: Boolean(accountClientSourcePath),
    });
    if (installed !== html) await writeFile(target, installed);
  }
  return { accountGenerated };
}

function isQuotationRoute(route, htmlPath) {
  if (route && typeof route === "object") {
    return route.route === "/request-for-quotation";
  }
  return (
    route === "/request-for-quotation" ||
    htmlPath === "request-for-quotation/index.html"
  );
}

function routeHtmlPath(route) {
  if (route && typeof route === "object" && typeof route.html === "string") {
    return route.html;
  }
  if (typeof route !== "string") {
    throw new TypeError(
      "Local commerce routes must be route names or HTML entries",
    );
  }
  if (route.endsWith(".html")) return route;
  if (route === "/") return "index.html";
  return `${route.replace(/^\/+|\/+$/g, "")}/index.html`;
}

function resolveContained(root, relativePath) {
  const target = path.resolve(root, relativePath);
  const relative = path.relative(root, target);
  if (
    relative === ".." ||
    relative.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relative)
  ) {
    throw new Error(
      `Local commerce path escapes the site root: ${relativePath}`,
    );
  }
  return target;
}

function installIntoHtml(
  html,
  { removeObsoleteQuotation = false, installAccount = false } = {},
) {
  let cleaned = html;
  if (removeObsoleteQuotation) {
    const obsoleteSpans = scanMarkup(cleaned)
      .filter((token) => isObsoleteQuotationScript(token, cleaned))
      .map((token) => ({ start: token.start, end: token.elementEnd }));
    for (const span of obsoleteSpans.reverse()) {
      cleaned = `${cleaned.slice(0, span.start)}${cleaned.slice(span.end)}`;
    }
  }

  const adapterSpans = scanMarkup(cleaned)
    .filter(
      (token) =>
        token.name === "script" &&
        hasExactTrueAttribute(token.tag, "data-local-commerce"),
    )
    .map((token) => ({ start: token.start, end: token.elementEnd }));

  for (const span of adapterSpans.reverse()) {
    cleaned = `${cleaned.slice(0, span.start)}${cleaned.slice(span.end)}`;
  }

  const accountSpans = [];
  for (const token of scanMarkup(cleaned)) {
    if (token.closing) continue;
    assertUnambiguousMarker(token.tag, "data-local-account");
    assertUnambiguousMarker(token.tag, "data-local-account-nav");
    if (
      token.name === "script" &&
      hasExactTrueAttribute(token.tag, "data-local-account")
    ) {
      accountSpans.push({ start: token.start, end: token.elementEnd });
    } else if (
      token.name === "a" &&
      hasExactTrueAttribute(token.tag, "data-local-account-nav")
    ) {
      accountSpans.push({
        start: token.start,
        end: findMatchingElementEnd(cleaned, token),
      });
    }
  }
  for (const span of accountSpans.sort((a, b) => b.start - a.start)) {
    cleaned = `${cleaned.slice(0, span.start)}${cleaned.slice(span.end)}`;
  }

  const tokens = scanMarkup(cleaned);
  const cartOpener = tokens.find(
    (token) =>
      token.name === "a" &&
      !token.closing &&
      hasUniqueAttributeValue(token.tag, "id", "open-cart") &&
      hasUniqueAttributeValue(
        token.tag,
        "data-node-type",
        "commerce-cart-open-link",
      ),
  );
  const cartWrapper = cartOpener
    ? tokens
        .filter(
          (token) =>
            token.name === "div" &&
            !token.closing &&
            token.start < cartOpener.start &&
            hasUniqueAttributeValue(
              token.tag,
              "data-node-type",
              "commerce-cart-wrapper",
            ) &&
            findMatchingElementEnd(cleaned, token) >= cartOpener.end,
        )
        .at(-1)
    : null;
  if (cartWrapper && installAccount) {
    cleaned = `${cleaned.slice(0, cartWrapper.start)}${ACCOUNT_NAV}${cleaned.slice(cartWrapper.start)}`;
  } else if (installAccount) {
    const bodyClose = tokens.find(
      (token) => token.name === "body" && token.closing,
    );
    if (bodyClose) {
      cleaned = `${cleaned.slice(0, bodyClose.start)}${ACCOUNT_NAV}${cleaned.slice(bodyClose.start)}`;
    }
  }

  const head = scanMarkup(cleaned).find(
    (token) => token.name === "head" && !token.closing,
  );
  if (!head) {
    const tokens = scanMarkup(cleaned);
    const htmlElement = tokens.find(
      (token) => token.name === "html" && !token.closing,
    );
    const insertionPoint =
      htmlElement?.end ??
      cleaned.match(/^\s*<!doctype\b[^>]*>/i)?.[0].length ??
      0;
    return `${cleaned.slice(0, insertionPoint)}<head>${ADAPTER_TAG}${installAccount ? ACCOUNT_TAG : ""}</head>${cleaned.slice(insertionPoint)}`;
  }
  return `${cleaned.slice(0, head.end)}${ADAPTER_TAG}${installAccount ? ACCOUNT_TAG : ""}${cleaned.slice(head.end)}`;
}

function assertUnambiguousMarker(tag, expectedName) {
  const attributes = parseOpeningTagAttributes(tag);
  if (!attributes) return;
  const matches = attributes.filter(
    (attribute) => attribute.name.toLowerCase() === expectedName.toLowerCase(),
  );
  if (matches.length > 1) {
    throw new Error(`Ambiguous ${expectedName} marker`);
  }
}

function hasUniqueAttributeValue(tag, expectedName, expectedValue) {
  const attributes = parseOpeningTagAttributes(tag);
  if (!attributes) return false;
  const matches = attributes.filter(
    (attribute) => attribute.name.toLowerCase() === expectedName.toLowerCase(),
  );
  return (
    matches.length === 1 &&
    matches[0].value?.toLowerCase() === expectedValue.toLowerCase()
  );
}

function findMatchingElementEnd(html, openingToken) {
  let depth = 0;
  for (const token of scanMarkup(html)) {
    if (token.start < openingToken.start || token.name !== openingToken.name) {
      continue;
    }
    if (!token.closing && !/\/\s*>$/.test(token.tag)) depth += 1;
    if (token.closing) depth -= 1;
    if (depth === 0) return token.end;
  }
  throw new Error(`Unclosed ${openingToken.name} account marker`);
}

function isObsoleteQuotationScript(token, html) {
  if (
    token.name !== "script" ||
    token.closing ||
    token.elementEnd <= token.end
  ) {
    return false;
  }
  const attributes = parseOpeningTagAttributes(token.tag);
  if (!attributes) return false;
  const attributeMap = new Map(
    attributes.map((attribute) => [
      attribute.name.toLowerCase(),
      attribute.value,
    ]),
  );
  if (attributeMap.has("src")) return false;
  const type = (attributeMap.get("type") ?? "text/javascript").toLowerCase();
  if (
    type !== "text/javascript" &&
    type !== "application/javascript" &&
    type !== "module"
  ) {
    return false;
  }
  const body = html.slice(token.end, token.elementEnd);
  return [
    "function renderCartItems()",
    "#quotation-form .selected-products-summary",
    "new MutationObserver",
  ].every((marker) => body.includes(marker));
}

function hasExactTrueAttribute(tag, expectedName) {
  const attributes = parseOpeningTagAttributes(tag);
  if (!attributes) return false;
  const matches = attributes.filter(
    (attribute) => attribute.name.toLowerCase() === expectedName.toLowerCase(),
  );
  return matches.length === 1 && matches[0].value?.toLowerCase() === "true";
}

function parseOpeningTagAttributes(tag) {
  let cursor = 1;
  while (cursor < tag.length && /\s/.test(tag[cursor])) cursor += 1;
  while (cursor < tag.length && !/[\s/>]/.test(tag[cursor])) cursor += 1;
  const attributes = [];

  while (cursor < tag.length) {
    while (cursor < tag.length && /\s/.test(tag[cursor])) cursor += 1;
    if (tag[cursor] === ">") return attributes;
    if (tag[cursor] === "/" && tag[cursor + 1] === ">") return attributes;

    const nameStart = cursor;
    while (cursor < tag.length && !/[\s=/>]/.test(tag[cursor])) cursor += 1;
    if (cursor === nameStart) return null;
    const name = tag.slice(nameStart, cursor);
    while (cursor < tag.length && /\s/.test(tag[cursor])) cursor += 1;

    let value = null;
    if (tag[cursor] === "=") {
      cursor += 1;
      while (cursor < tag.length && /\s/.test(tag[cursor])) cursor += 1;
      const quote = tag[cursor];
      if (quote === '"' || quote === "'") {
        cursor += 1;
        const valueStart = cursor;
        while (cursor < tag.length && tag[cursor] !== quote) cursor += 1;
        if (cursor >= tag.length) return null;
        value = tag.slice(valueStart, cursor);
        cursor += 1;
      } else {
        const valueStart = cursor;
        while (cursor < tag.length && !/[\s>]/.test(tag[cursor])) cursor += 1;
        if (cursor === valueStart) return null;
        value = tag.slice(valueStart, cursor);
      }
    }
    attributes.push({ name, value });
  }
  return null;
}

function scanMarkup(html) {
  const tokens = [];
  let cursor = 0;
  while (cursor < html.length) {
    const start = html.indexOf("<", cursor);
    if (start === -1) break;
    if (html.startsWith("<!--", start)) {
      const commentEnd = html.indexOf("-->", start + 4);
      cursor = commentEnd === -1 ? html.length : commentEnd + 3;
      continue;
    }

    const end = findTagEnd(html, start);
    if (end === -1) break;
    const tag = html.slice(start, end);
    const match = tag.match(/^<\s*(\/)?\s*([a-z][\w:-]*)\b/i);
    if (!match) {
      cursor = end;
      continue;
    }

    const closing = Boolean(match[1]);
    const name = match[2].toLowerCase();
    const token = { start, end, elementEnd: end, tag, name, closing };
    tokens.push(token);
    cursor = end;

    if (!closing && RAW_TEXT_ELEMENTS.has(name) && !/\/\s*>$/.test(tag)) {
      const closingStart = findRawTextClose(html, name, cursor);
      if (closingStart === -1) {
        token.elementEnd = html.length;
        break;
      }
      const closingEnd = findTagEnd(html, closingStart);
      token.elementEnd = closingEnd === -1 ? html.length : closingEnd;
      cursor = token.elementEnd;
    }
  }
  return tokens;
}

function findTagEnd(html, start) {
  let quote = null;
  for (let index = start + 1; index < html.length; index += 1) {
    const character = html[index];
    if (quote) {
      if (character === quote) quote = null;
      continue;
    }
    if (character === '"' || character === "'") {
      quote = character;
      continue;
    }
    if (character === ">") return index + 1;
  }
  return -1;
}

function findRawTextClose(html, name, fromIndex) {
  const lowerHtml = html.toLowerCase();
  const needle = `</${name}`;
  let cursor = fromIndex;
  while (cursor < html.length) {
    const index = lowerHtml.indexOf(needle, cursor);
    if (index === -1) return -1;
    const boundary = html[index + needle.length];
    if (boundary === ">" || /\s/.test(boundary ?? "")) return index;
    cursor = index + needle.length;
  }
  return -1;
}

function parseCliOptions(argv) {
  const options = {
    siteRoot: path.resolve("mirror/site"),
    manifestPath: path.resolve("mirror/manifest.json"),
    clientSourcePath: path.resolve("scripts/mirror/client/local-commerce.js"),
    accountClientSourcePath: path.resolve(
      "scripts/mirror/client/local-account.js",
    ),
  };
  const mappings = new Map([
    ["--root", "siteRoot"],
    ["--manifest", "manifestPath"],
    ["--client", "clientSourcePath"],
    ["--account-client", "accountClientSourcePath"],
  ]);
  for (let index = 0; index < argv.length; index += 1) {
    const option = mappings.get(argv[index]);
    if (!option) throw new Error(`Unknown argument: ${argv[index]}`);
    const value = argv[index + 1];
    if (!value) throw new Error(`Missing value for ${argv[index]}`);
    options[option] = path.resolve(value);
    index += 1;
  }
  return options;
}

async function runCli() {
  const { siteRoot, manifestPath, clientSourcePath, accountClientSourcePath } =
    parseCliOptions(process.argv.slice(2));
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  if (!Array.isArray(manifest.routes)) {
    throw new Error("Mirror manifest must contain a routes array");
  }
  await installLocalCommerce({
    siteRoot,
    routes: manifest.routes,
    clientSourcePath,
    accountClientSourcePath,
  });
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
