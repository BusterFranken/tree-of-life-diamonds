import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const ADAPTER_TAG =
  '<script src="/local-commerce/local-commerce.js" data-local-commerce="true"></script>';
const RAW_TEXT_ELEMENTS = new Set(["script", "style", "textarea", "title"]);

export async function installLocalCommerce({
  siteRoot,
  routes,
  clientSourcePath,
}) {
  const resolvedSiteRoot = path.resolve(siteRoot);
  const clientTarget = resolveContained(
    resolvedSiteRoot,
    "local-commerce/local-commerce.js",
  );
  const clientSource = await readFile(clientSourcePath, "utf8");

  await mkdir(path.dirname(clientTarget), { recursive: true });
  await writeFile(clientTarget, clientSource);

  for (const route of routes) {
    const htmlPath = routeHtmlPath(route);
    const target = resolveContained(resolvedSiteRoot, htmlPath);
    const html = await readFile(target, "utf8");
    const installed = installIntoHtml(html);
    if (installed !== html) await writeFile(target, installed);
  }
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

function installIntoHtml(html) {
  const adapterSpans = scanMarkup(html)
    .filter(
      (token) =>
        token.name === "script" &&
        hasExactTrueAttribute(token.tag, "data-local-commerce"),
    )
    .map((token) => ({ start: token.start, end: token.elementEnd }));

  let cleaned = html;
  for (const span of adapterSpans.reverse()) {
    cleaned = `${cleaned.slice(0, span.start)}${cleaned.slice(span.end)}`;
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
    return `${cleaned.slice(0, insertionPoint)}<head>${ADAPTER_TAG}</head>${cleaned.slice(insertionPoint)}`;
  }
  return `${cleaned.slice(0, head.end)}${ADAPTER_TAG}${cleaned.slice(head.end)}`;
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
