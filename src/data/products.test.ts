import { describe, expect, it } from "vitest";
import { diamonds, productBySlug, products, rings } from "./products";

describe("product catalog", () => {
  it("contains every captured collection item with unique routes", () => {
    expect(diamonds).toHaveLength(100);
    expect(rings).toHaveLength(10);
    expect(new Set(products.map((product) => product.slug)).size).toBe(110);
  });

  it("normalizes European display prices for cart arithmetic", () => {
    const diamond = productBySlug("K75400046");
    const ring = productBySlug("solitair-glad-fijn");
    expect(diamond?.priceCents).toBe(841_500);
    expect(ring?.priceCents).toBe(77_500);
  });

  it("uses only local presentation assets", () => {
    for (const product of products) {
      expect(product.image).toMatch(/^\/assets\//);
      if (product.secondaryImage)
        expect(product.secondaryImage).toMatch(/^\/assets\//);
    }
  });
});
