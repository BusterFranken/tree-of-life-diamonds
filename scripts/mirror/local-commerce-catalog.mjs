import { readFile } from "node:fs/promises";

export const CART_STORAGE_KEY = "tree-of-life-cart-v1";
export const MAX_CART_QUANTITY = 20;

const RING_SIZES = Array.from({ length: 12 }, (_, index) => String(index + 47));

export function buildLocalCommerceCatalog({
  sourceCatalog,
  productHtmlBySlug,
  assetsBySourceUrl,
}) {
  const sourceProducts = sourceProductsFromCatalog(sourceCatalog);
  if (!isPlainObject(productHtmlBySlug)) {
    throw new Error(
      "Local commerce product HTML must be an object keyed by slug",
    );
  }
  if (!(assetsBySourceUrl instanceof Map)) {
    throw new Error("Local commerce assets must be keyed by exact source URL");
  }

  const products = [];
  for (const sourceProduct of sourceProducts) {
    const html = productHtmlBySlug[sourceProduct.slug];
    if (typeof html !== "string") continue;
    products.push(buildProduct(sourceProduct, html, assetsBySourceUrl));
  }
  validateCatalog({ version: 1, products });
  return { version: 1, products };
}

export async function loadLocalCommerceCatalog({ filePath }) {
  if (typeof filePath !== "string" || filePath.length === 0) {
    throw new Error("Local commerce catalogue file path is required");
  }
  let parsed;
  try {
    parsed = JSON.parse(await readFile(filePath, "utf8"));
  } catch (error) {
    throw new Error(
      `Could not load local commerce catalogue: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  validateCatalog(parsed);
  return parsed;
}

export function normalizeCartLine(value, productsBySlug) {
  if (!isPlainObject(value) || !(productsBySlug instanceof Map))
    return undefined;
  const { slug, quantity, size } = value;
  if (typeof slug !== "string" || !Number.isInteger(quantity)) return undefined;
  if (quantity < 1 || quantity > MAX_CART_QUANTITY) return undefined;
  const product = productsBySlug.get(slug);
  if (!product) return undefined;

  if (product.kind === "ring") {
    if (typeof size !== "string" || !product.sizes.includes(size))
      return undefined;
    return { slug, quantity, size };
  }
  if (size !== undefined) return undefined;
  return { slug, quantity };
}

export function resolveCartLines(catalog, values) {
  validateCatalog(catalog);
  if (!Array.isArray(values)) {
    throw new Error("Cart values must be an array");
  }
  const productsBySlug = new Map(
    catalog.products.map((product) => [product.slug, product]),
  );
  const merged = new Map();
  for (const value of values) {
    const normalized = normalizeCartLine(value, productsBySlug);
    if (!normalized) continue;
    const key = `${normalized.slug}:${normalized.size ?? "default"}`;
    const current = merged.get(key);
    merged.set(key, {
      ...normalized,
      quantity: Math.min(
        MAX_CART_QUANTITY,
        (current?.quantity ?? 0) + normalized.quantity,
      ),
    });
  }

  const lines = [...merged.values()].map((line) => {
    const product = productsBySlug.get(line.slug);
    return {
      slug: product.slug,
      ...(line.size ? { size: line.size } : {}),
      quantity: line.quantity,
      unitPriceCents: product.priceCents,
    };
  });
  return {
    lines,
    count: lines.reduce((sum, line) => sum + line.quantity, 0),
    totalCents: lines.reduce(
      (sum, line) => sum + line.quantity * line.unitPriceCents,
      0,
    ),
  };
}

export function formatEuro(cents) {
  if (!Number.isSafeInteger(cents)) {
    throw new Error("Euro cents must be a safe integer");
  }
  const sign = cents < 0 ? "-" : "";
  const absolute = Math.abs(cents);
  const euros = Math.floor(absolute / 100).toLocaleString("nl-NL");
  return `${sign}€ ${euros},${String(absolute % 100).padStart(2, "0")}`;
}

function sourceProductsFromCatalog(sourceCatalog) {
  if (!isPlainObject(sourceCatalog)) {
    throw new Error("Local commerce source catalogue must be an object");
  }
  const products = [];
  for (const [kind, collection] of [
    ["diamond", sourceCatalog.diamonds],
    ["ring", sourceCatalog.rings],
  ]) {
    if (!Array.isArray(collection)) {
      throw new Error(`Local commerce source catalogue is missing ${kind}s`);
    }
    for (const item of collection) {
      if (
        !isPlainObject(item) ||
        typeof item.slug !== "string" ||
        !Array.isArray(item.text) ||
        typeof item.imageUrl !== "string"
      ) {
        throw new Error(`Invalid ${kind} source catalogue record`);
      }
      const values = item.text.filter((value) => typeof value === "string");
      const priceLabel = [...values]
        .reverse()
        .find((value) => value.includes("€"));
      const name =
        kind === "diamond" ? values.slice(0, 4).join(" ") : values[0];
      if (!name || !priceLabel) {
        throw new Error(`Missing ${kind} name or price for ${item.slug}`);
      }
      products.push({
        kind,
        slug: item.slug,
        name,
        priceLabel,
        imageUrl: item.imageUrl,
      });
    }
  }
  if (
    new Set(products.map((product) => product.slug)).size !== products.length
  ) {
    throw new Error("Local commerce source catalogue has duplicate slugs");
  }
  return products;
}

function buildProduct(sourceProduct, html, assetsBySourceUrl) {
  const form = currentProductForm(html, sourceProduct.slug);
  const productId = exactQuotedAttribute(
    form.openingTag,
    "data-commerce-product-id",
    sourceProduct.slug,
  );
  const skuId = exactQuotedAttribute(
    form.openingTag,
    "data-commerce-sku-id",
    sourceProduct.slug,
  );
  if (!productId || !skuId) {
    throw new Error(
      `Missing current product or SKU ID for ${sourceProduct.slug}`,
    );
  }
  const productMarkup = currentProductMarkup(html, form, sourceProduct.slug);
  const nameText = uniqueElementTextByClasses(
    productMarkup,
    sourceProduct.kind === "diamond"
      ? ["title-wrapper"]
      : ["title-wrapper-ring"],
    sourceProduct.slug,
    "name",
  );
  if (occurrences(nameText, sourceProduct.name) !== 1) {
    throw new Error(`Missing current product name for ${sourceProduct.slug}`);
  }
  const priceText = uniqueElementTextByClasses(
    productMarkup,
    ["price-text", "product-page"],
    sourceProduct.slug,
    "price",
  );
  if (occurrences(priceText, sourceProduct.priceLabel) !== 1) {
    throw new Error(`Missing current product price for ${sourceProduct.slug}`);
  }

  const asset = assetsBySourceUrl.get(sourceProduct.imageUrl);
  if (!isPlainObject(asset) || typeof asset.localPath !== "string") {
    throw new Error(
      `Missing exact source asset mapping for ${sourceProduct.slug}`,
    );
  }
  const sizes =
    sourceProduct.kind === "ring"
      ? ringSizes(form.contents, sourceProduct.slug)
      : [];
  return {
    slug: sourceProduct.slug,
    productId,
    skuId,
    kind: sourceProduct.kind,
    name: sourceProduct.name,
    priceLabel: sourceProduct.priceLabel,
    priceCents: euroCents(sourceProduct.priceLabel),
    imagePath: `/${asset.localPath.replace(/^\/+/, "")}`,
    sizes,
  };
}

function currentProductForm(html, slug) {
  const candidates = [];
  for (const form of openingTags(html, "form")) {
    const nodeType = exactQuotedAttribute(form.tag, "data-node-type", slug);
    if (nodeType !== "commerce-add-to-cart-form") continue;
    const closingTagOffset = matchingClosingTag(html, form, "form");
    const contents = html.slice(form.end, closingTagOffset);
    const addDiamond = openingTags(contents).filter((tag) => {
      const id = exactQuotedAttribute(tag.tag, "id", slug);
      return id === "add-diamond";
    });
    if (addDiamond.length === 1) {
      candidates.push({
        openingTag: form.tag,
        contents,
        start: form.start,
        end: closingTagOffset,
      });
    }
  }
  if (candidates.length !== 1) {
    throw new Error(
      `Expected exactly one current add-to-cart form for ${slug}`,
    );
  }
  const form = candidates[0];
  // Required attributes are parsed once here so duplicate exact names cannot be
  // ignored while the product record is constructed.
  exactQuotedAttribute(form.openingTag, "data-commerce-product-id", slug);
  exactQuotedAttribute(form.openingTag, "data-commerce-sku-id", slug);
  return form;
}

function currentProductMarkup(html, form, slug) {
  const containers = openingTags(html, "div")
    .filter((tag) => {
      const classes = exactQuotedAttribute(tag.tag, "class", slug)?.split(
        /\s+/,
      );
      return (
        classes?.includes("product-layout") && classes.includes("product-item")
      );
    })
    .map((tag) => ({ ...tag, close: matchingClosingTag(html, tag, "div") }))
    .filter((tag) => tag.end <= form.start && tag.close >= form.end);
  if (containers.length !== 1) {
    throw new Error(`Expected one bounded current product markup for ${slug}`);
  }
  const container = containers[0];
  const boundaries = openingTags(html, "div").filter((tag) =>
    exactQuotedAttribute(tag.tag, "class", slug)
      ?.split(/\s+/)
      .includes("collection-list-wrapper-2"),
  );
  if (boundaries.length !== 1 || boundaries[0].start <= form.end) {
    throw new Error(`Expected one bounded current product markup for ${slug}`);
  }
  return html.slice(container.end, form.start);
}

function ringSizes(form, slug) {
  const selects = [
    ...form.matchAll(
      /<select\b[^>]*\bdata-node-type\s*=\s*(["'])commerce-add-to-cart-option-select\1[^>]*>([\s\S]*?)<\/select\s*>/gi,
    ),
  ];
  if (selects.length !== 1) {
    throw new Error(`Expected exactly one ring option list for ${slug}`);
  }
  const sizes = [
    ...selects[0][2].matchAll(/<option\b[^>]*>([\s\S]*?)<\/option\s*>/gi),
  ]
    .map((match) => decodeHtml(stripTags(match[1])).trim())
    .filter(Boolean)
    .filter((value) => value !== "Select Size" && value !== "Select Ring");
  if (
    sizes.length !== RING_SIZES.length ||
    sizes.some((size, index) => size !== RING_SIZES[index])
  ) {
    throw new Error(`Unexpected ring sizes for ${slug}`);
  }
  return sizes;
}

function euroCents(label) {
  const digits = label.replace(/\D/g, "");
  const cents = Number(digits);
  if (!digits || !Number.isSafeInteger(cents)) {
    throw new Error(`Invalid euro price ${label}`);
  }
  return cents;
}

function validateCatalog(catalog) {
  if (
    !isPlainObject(catalog) ||
    catalog.version !== 1 ||
    !Array.isArray(catalog.products)
  ) {
    throw new Error("Invalid local commerce catalogue structure");
  }
  const slugs = new Set();
  for (const product of catalog.products) {
    if (
      !isPlainObject(product) ||
      typeof product.slug !== "string" ||
      slugs.has(product.slug) ||
      !["diamond", "ring"].includes(product.kind) ||
      typeof product.productId !== "string" ||
      typeof product.skuId !== "string" ||
      typeof product.name !== "string" ||
      typeof product.priceLabel !== "string" ||
      !Number.isSafeInteger(product.priceCents) ||
      product.priceCents < 0 ||
      typeof product.imagePath !== "string" ||
      !Array.isArray(product.sizes)
    ) {
      throw new Error("Invalid local commerce catalogue product");
    }
    if (
      (product.kind === "diamond" && product.sizes.length !== 0) ||
      (product.kind === "ring" &&
        (product.sizes.length !== RING_SIZES.length ||
          product.sizes.some((size, index) => size !== RING_SIZES[index])))
    ) {
      throw new Error("Invalid local commerce catalogue product sizes");
    }
    slugs.add(product.slug);
  }
}

function exactQuotedAttribute(tag, name, slug) {
  const attributes = openingTagAttributes(tag).filter(
    (attribute) => attribute.name.toLowerCase() === name.toLowerCase(),
  );
  if (attributes.length > 1) {
    throw new Error(`Duplicate ${name} attribute for ${slug}`);
  }
  if (attributes.length === 0 || attributes[0].value === undefined)
    return undefined;
  if (!attributes[0].quoted) {
    throw new Error(`Expected quoted ${name} attribute for ${slug}`);
  }
  return attributes[0].value;
}

function openingTags(html, tagName) {
  const tags = [];
  const rawTextRanges = rawTextRangesFor(html);
  const expression = /<([A-Za-z][A-Za-z0-9:-]*)\b[^>]*>/g;
  for (const match of html.matchAll(expression)) {
    if (inRawTextRange(match.index, rawTextRanges)) continue;
    if (!tagName || match[1].toLowerCase() === tagName.toLowerCase()) {
      tags.push({
        tag: match[0],
        start: match.index,
        end: match.index + match[0].length,
      });
    }
  }
  return tags;
}

function matchingClosingTag(html, openingTag, tagName) {
  const rawTextRanges = rawTextRangesFor(html);
  const expression = new RegExp(`<\\/?${tagName}\\b[^>]*>`, "gi");
  expression.lastIndex = openingTag.end;
  let depth = 1;
  let match;
  while ((match = expression.exec(html))) {
    if (inRawTextRange(match.index, rawTextRanges)) continue;
    if (/^<\//.test(match[0])) depth -= 1;
    else if (!/\/>$/.test(match[0])) depth += 1;
    if (depth === 0) return match.index;
  }
  throw new Error(`Unclosed ${tagName} element`);
}

function rawTextRangesFor(html) {
  return [
    ...html.matchAll(
      /<(script|style|textarea|title)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,
    ),
  ].map((match) => ({
    start: match.index,
    end: match.index + match[0].length,
  }));
}

function inRawTextRange(offset, ranges) {
  return ranges.some((range) => offset >= range.start && offset < range.end);
}

function openingTagAttributes(tag) {
  const body = tag.replace(/^<[^\s/>]+|\/?\s*>$/g, "");
  const attributes = [];
  const expression =
    /(?:^|\s)([^\s=/>]+)(?:\s*=\s*(?:(["'])(.*?)\2|([^\s>]+)))?/g;
  for (const match of body.matchAll(expression)) {
    attributes.push({
      name: match[1],
      value: match[3] ?? match[4],
      quoted: Boolean(match[2]),
    });
  }
  return attributes;
}

function uniqueElementTextByClasses(markup, requiredClasses, slug, label) {
  const matches = openingTags(markup, "div").filter((tag) => {
    const classes = exactQuotedAttribute(tag.tag, "class", slug)?.split(/\s+/);
    return requiredClasses.every((className) => classes?.includes(className));
  });
  if (matches.length !== 1) {
    throw new Error(
      `Expected exactly one current product ${label} for ${slug}`,
    );
  }
  const element = matches[0];
  return decodeHtml(
    stripTags(
      markup.slice(element.end, matchingClosingTag(markup, element, "div")),
    ),
  );
}

function occurrences(haystack, needle) {
  const normalizedHaystack = normalizeText(haystack);
  const normalizedNeedle = normalizeText(needle);
  if (!normalizedNeedle) return 0;
  let count = 0;
  let offset = 0;
  while (
    (offset = normalizedHaystack.indexOf(normalizedNeedle, offset)) !== -1
  ) {
    count += 1;
    offset += normalizedNeedle.length;
  }
  return count;
}

function stripTags(value) {
  return value.replace(/<[^>]+>/g, " ");
}

function decodeHtml(value) {
  return value
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&#x27;/gi, "'");
}

function normalizeText(value) {
  return value.replace(/\s+/g, " ").trim();
}

function isPlainObject(value) {
  return (
    value !== null &&
    typeof value === "object" &&
    Object.getPrototypeOf(value) === Object.prototype
  );
}
