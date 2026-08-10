import { PNG } from "pngjs";
import { describe, expect, it } from "vitest";
import { contentPages } from "../data/pages";
import { products } from "../data/products";
import { comparePngBuffers } from "./diff";
import { maskForCase } from "./exceptions";
import { buildVisualManifest } from "./manifest";

describe("visual contracts", () => {
  it("enumerates each source route at every pinned viewport", () => {
    const cases = buildVisualManifest();
    const expectedRoutes = [
      "/",
      "/about",
      "/diamonds-do-good",
      "/terms-and-conditions",
      ...contentPages.map((page) => `/${page.slug}`),
      "/diamonds",
      "/rings",
      "/contact",
      "/checkout",
      "/request-for-quotation",
      ...products.map((product) => `/product/${product.slug}`),
    ];

    for (const route of expectedRoutes) {
      for (const viewport of ["desktop", "tablet", "mobile"] as const) {
        expect(cases).toContainEqual({
          id: expect.any(String),
          route,
          viewport,
          state: "rest",
        });
      }
    }
    expect(
      new Set(
        cases.map((item) => `${item.route}:${item.viewport}:${item.state}`),
      ).size,
    ).toBe(cases.length);
  });

  it("includes every approved interaction case", () => {
    expect(buildVisualManifest()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          route: "/",
          viewport: "desktop",
          state: "menu-open",
        }),
        expect.objectContaining({
          route: "/",
          viewport: "mobile",
          state: "menu-open",
        }),
        expect.objectContaining({
          route: "/",
          viewport: "desktop",
          state: "cart-empty",
        }),
        expect.objectContaining({
          route: "/",
          viewport: "mobile",
          state: "cart-empty",
        }),
        expect.objectContaining({
          route: "/product/solitair-glad-fijn",
          viewport: "desktop",
          state: "cart-product",
        }),
        expect.objectContaining({
          route: "/diamonds",
          viewport: "mobile",
          state: "filter-open",
        }),
        expect.objectContaining({
          route: "/product/solitair-glad-fijn",
          viewport: "desktop",
          state: "gallery-next",
        }),
        expect.objectContaining({
          route: "/product/solitair-glad-fijn",
          viewport: "desktop",
          state: "accordion-open",
        }),
        expect.objectContaining({
          route: "/",
          viewport: "desktop",
          state: "invalid-form",
        }),
        expect.objectContaining({
          route: "/contact",
          viewport: "desktop",
          state: "invalid-form",
        }),
        expect.objectContaining({
          route: "/checkout",
          viewport: "desktop",
          state: "invalid-form",
        }),
        expect.objectContaining({
          route: "/request-for-quotation",
          viewport: "desktop",
          state: "invalid-form",
        }),
      ]),
    );
  });

  it("has no masks before a clear source defect is approved", () => {
    for (const visualCase of buildVisualManifest()) {
      expect(maskForCase(visualCase)).toEqual([]);
    }
  });

  it("keeps an unapproved source mismatch visible", () => {
    const masks = maskForCase(buildVisualManifest()[0]);
    const result = comparePngBuffers(
      whitePng(),
      pixelAt(whitePng(), 0, 0, [0, 0, 0, 255]),
      masks,
    );

    expect(masks).toEqual([]);
    expect(result).toMatchObject({
      mismatchPixels: 1,
      maskedPixels: 0,
      passed: false,
    });
  });

  it("reports a one-pixel unmasked mismatch with a zero threshold", () => {
    const result = comparePngBuffers(
      whitePng(),
      pixelAt(whitePng(), 0, 0, [0, 0, 0, 255]),
      [],
    );

    expect(result.mismatchPixels).toBe(1);
    expect(result.passed).toBe(false);
    expect(PNG.sync.read(result.diff)).toMatchObject({ width: 1, height: 1 });
  });

  it("masks only the registered defect rectangle", () => {
    const result = comparePngBuffers(
      whitePng(4, 1),
      pixelAt(whitePng(4, 1), 1, 0, [0, 0, 0, 255]),
      [{ x: 1, y: 0, width: 1, height: 1 }],
    );

    expect(result).toMatchObject({
      mismatchPixels: 0,
      passed: true,
      maskedPixels: 1,
    });
  });

  it("does not mask a pixel next to a registered defect rectangle", () => {
    const result = comparePngBuffers(
      whitePng(4, 1),
      pixelAt(
        pixelAt(whitePng(4, 1), 1, 0, [0, 0, 0, 255]),
        2,
        0,
        [0, 0, 0, 255],
      ),
      [{ x: 1, y: 0, width: 1, height: 1 }],
    );

    expect(result).toMatchObject({
      mismatchPixels: 1,
      passed: false,
      maskedPixels: 1,
    });
  });

  it("rejects images with unequal dimensions", () => {
    expect(() => comparePngBuffers(whitePng(1, 1), whitePng(2, 1), [])).toThrow(
      "identical dimensions",
    );
  });
});

function whitePng(width = 1, height = 1) {
  const png = new PNG({ width, height });
  png.data.fill(255);
  return PNG.sync.write(png);
}

function pixelAt(
  input: Buffer,
  x: number,
  y: number,
  color: [number, number, number, number],
) {
  const png = PNG.sync.read(input);
  png.data.set(color, (y * png.width + x) * 4);
  return PNG.sync.write(png);
}
