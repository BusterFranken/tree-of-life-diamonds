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
  const productId = quotedAttribute(
    form.openingTag,
    "data-commerce-product-id",
  );
  const skuId = quotedAttribute(form.openingTag, "data-commerce-sku-id");
  if (!productId || !skuId) {
    throw new Error(
      `Missing current product or SKU ID for ${sourceProduct.slug}`,
    );
  }
  const pageContent = html.slice(
    0,
    html.indexOf('<div class="collection-list-wrapper-2'),
  );
  const pageText = decodeHtml(stripTags(pageContent));
  if (!normalizedIncludes(pageText, sourceProduct.name)) {
    throw new Error(`Missing current product name for ${sourceProduct.slug}`);
  }
  if (!normalizedIncludes(pageText, sourceProduct.priceLabel)) {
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
  const addButtons = [
    ...html.matchAll(/<[^>]+\bid\s*=\s*(["'])add-diamond\1[^>]*>/gi),
  ];
  if (addButtons.length !== 1) {
    throw new Error(
      `Expected exactly one current add-to-cart button for ${slug}`,
    );
  }
  const buttonOffset = addButtons[0].index;
  const beforeButton = html.slice(0, buttonOffset);
  const formOffset = beforeButton.lastIndexOf("<form");
  if (formOffset < 0)
    throw new Error(`Missing current add-to-cart form for ${slug}`);
  const openingTagEnd = html.indexOf(">", formOffset);
  const openingTag = html.slice(formOffset, openingTagEnd + 1);
  if (
    !/\bdata-node-type\s*=\s*(["'])commerce-add-to-cart-form\1/i.test(
      openingTag,
    )
  ) {
    throw new Error(
      `Current add-to-cart button is outside a commerce form for ${slug}`,
    );
  }
  const closingTagOffset = html.indexOf("</form", buttonOffset);
  if (closingTagOffset < 0)
    throw new Error(`Unclosed current add-to-cart form for ${slug}`);
  return {
    openingTag,
    contents: html.slice(openingTagEnd + 1, closingTagOffset),
  };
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

function quotedAttribute(tag, name) {
  return tag.match(
    new RegExp(`\\b${name}\\s*=\\s*(["'])([^"']+)\\1`, "i"),
  )?.[2];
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

function normalizedIncludes(haystack, needle) {
  const normalize = (value) => value.replace(/\s+/g, " ").trim();
  return normalize(haystack).includes(normalize(needle));
}

function isPlainObject(value) {
  return (
    value !== null &&
    typeof value === "object" &&
    Object.getPrototypeOf(value) === Object.prototype
  );
}
