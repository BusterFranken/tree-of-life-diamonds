import { expect, test } from "@playwright/test";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

type LocalCommerceCatalog = {
  products: Array<{
    slug: string;
    productId: string;
    skuId: string;
    kind: "diamond" | "ring";
    name: string;
    priceLabel: string;
    priceCents: number;
    imagePath: string;
    sizes: string[];
  }>;
};

type CatalogModule = {
  buildLocalCommerceCatalog: (input: {
    sourceCatalog: unknown;
    productHtmlBySlug: Record<string, string>;
    assetsBySourceUrl: Map<string, { localPath: string }>;
  }) => LocalCommerceCatalog;
  loadLocalCommerceCatalog: (input: {
    filePath: string;
  }) => Promise<LocalCommerceCatalog>;
  normalizeCartLine: (
    value: unknown,
    productsBySlug: Map<string, LocalCommerceCatalog["products"][number]>,
  ) => { slug: string; quantity: number; size?: string } | undefined;
  resolveCartLines: (
    catalog: LocalCommerceCatalog,
    values: unknown[],
  ) => {
    lines: Array<{
      slug: string;
      quantity: number;
      size?: string;
      unitPriceCents: number;
    }>;
    count: number;
    totalCents: number;
  };
  formatEuro: (cents: number) => string;
};

const moduleUrl = pathToFileURL(
  path.resolve("scripts/mirror/local-commerce-catalog.mjs"),
).href;
let commerce: CatalogModule;

test.beforeAll(async () => {
  commerce = (await import(moduleUrl)) as CatalogModule;
});

const diamondImage =
  "https://cdn.prod.website-files.com/site/diamond-current.png";
const ringImage = "https://cdn.prod.website-files.com/site/ring-current.jpg";
const sourceCatalog = {
  diamonds: [
    {
      slug: "K75400046",
      text: ["1.06", "Carat", "Round", "Diamond", "€ 8.415,00"],
      imageUrl: diamondImage,
    },
  ],
  rings: [
    {
      slug: "solitair-glad-fijn",
      text: ["Solitair glad / fijn", "€ 775,00"],
      imageUrl: ringImage,
    },
  ],
};

const diamondForm = `<form data-node-type="commerce-add-to-cart-form" data-commerce-sku-id="sku-diamond" data-commerce-product-id="product-diamond"><input id="add-diamond" type="submit"></form>`;
const ringForm = `<form data-node-type="commerce-add-to-cart-form" data-commerce-sku-id="sku-ring" data-commerce-product-id="product-ring"><select data-node-type="commerce-add-to-cart-option-select"><option value="">Select Size</option>${Array.from({ length: 12 }, (_, index) => `<option value="id-${index + 47}">${index + 47}</option>`).join("")}</select><input id="add-diamond" type="submit"></form>`;
const hiddenForm = `<form data-node-type="commerce-add-to-cart-form" data-commerce-sku-id="forged-sku" data-commerce-product-id="forged-product"><input type="submit"></form>`;

function buildCatalog() {
  return commerce.buildLocalCommerceCatalog({
    sourceCatalog,
    productHtmlBySlug: {
      K75400046: `<main><h1>1.06 Carat Round Diamond</h1><div class="price-text product-page">€ 8.415,00</div><img src="${diamondImage}">${diamondForm}${hiddenForm}</main>`,
      "solitair-glad-fijn": `<main><h1>Solitair glad / fijn</h1><div class="price-text product-page">€ 775,00</div><img src="${ringImage}">${ringForm}${hiddenForm}</main>`,
    },
    assetsBySourceUrl: new Map([
      [diamondImage, { localPath: "assets/diamond.png" }],
      [ringImage, { localPath: "assets/ring.jpg" }],
    ]),
  });
}

test("builds canonical products from the current form, ignoring hidden popup forms", () => {
  const catalog = buildCatalog();

  expect(catalog.products).toEqual([
    expect.objectContaining({
      slug: "K75400046",
      productId: "product-diamond",
      skuId: "sku-diamond",
      priceCents: 841_500,
      sizes: [],
    }),
    expect.objectContaining({
      slug: "solitair-glad-fijn",
      productId: "product-ring",
      skuId: "sku-ring",
      priceCents: 77_500,
      sizes: [
        "47",
        "48",
        "49",
        "50",
        "51",
        "52",
        "53",
        "54",
        "55",
        "56",
        "57",
        "58",
      ],
    }),
  ]);
});

test("resolves duplicate cart lines from canonical values and ignores forged browser fields", () => {
  const catalog = buildCatalog();

  expect(
    commerce.resolveCartLines(catalog, [
      { slug: "K75400046", quantity: 1, name: "FORGED", priceCents: 1 },
      { slug: "K75400046", quantity: 2 },
    ]),
  ).toMatchObject({
    lines: [{ slug: "K75400046", quantity: 3, unitPriceCents: 841_500 }],
    totalCents: 2_524_500,
  });
});

test("rejects unknown products, malformed quantities, and invalid ring sizes", () => {
  const catalog = buildCatalog();
  const productsBySlug = new Map(
    catalog.products.map((product) => [product.slug, product]),
  );

  expect(
    commerce.normalizeCartLine(
      { slug: "unknown", quantity: 1 },
      productsBySlug,
    ),
  ).toBeUndefined();
  expect(
    commerce.normalizeCartLine(
      { slug: "K75400046", quantity: "1" },
      productsBySlug,
    ),
  ).toBeUndefined();
  expect(
    commerce.normalizeCartLine(
      { slug: "K75400046", quantity: 0 },
      productsBySlug,
    ),
  ).toBeUndefined();
  expect(
    commerce.normalizeCartLine(
      { slug: "solitair-glad-fijn", quantity: 1 },
      productsBySlug,
    ),
  ).toBeUndefined();
  expect(
    commerce.normalizeCartLine(
      { slug: "solitair-glad-fijn", quantity: 1, size: "59" },
      productsBySlug,
    ),
  ).toBeUndefined();
});

test("keeps ring sizes separate, merges equal variants, and caps each variant at twenty", () => {
  const catalog = buildCatalog();

  expect(
    commerce.resolveCartLines(catalog, [
      { slug: "solitair-glad-fijn", quantity: 15, size: "47" },
      { slug: "solitair-glad-fijn", quantity: 10, size: "47" },
      { slug: "solitair-glad-fijn", quantity: 2, size: "48" },
    ]),
  ).toEqual({
    lines: [
      {
        slug: "solitair-glad-fijn",
        size: "47",
        quantity: 20,
        unitPriceCents: 77_500,
      },
      {
        slug: "solitair-glad-fijn",
        size: "48",
        quantity: 2,
        unitPriceCents: 77_500,
      },
    ],
    count: 22,
    totalCents: 1_705_000,
  });
});

test("formats euro cents and rejects a corrupt local catalogue", async () => {
  const folder = await mkdtemp(path.join(tmpdir(), "tree-of-life-catalog-"));
  const filePath = path.join(folder, "catalog.json");
  await writeFile(
    filePath,
    JSON.stringify({ version: 1, products: [{ slug: "bad" }] }),
  );

  expect(commerce.formatEuro(841_500)).toBe("€ 8.415,00");
  await expect(commerce.loadLocalCommerceCatalog({ filePath })).rejects.toThrow(
    /catalog/i,
  );
});
