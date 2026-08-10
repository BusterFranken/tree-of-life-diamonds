export type ViewportName = "desktop" | "tablet" | "mobile";

export type VisualState =
  | "rest"
  | "menu-open"
  | "cart-empty"
  | "cart-product"
  | "filter-open"
  | "gallery-next"
  | "accordion-open"
  | "invalid-form";

export interface VisualCase {
  id: string;
  route: string;
  viewport: ViewportName;
  state: VisualState;
}

export interface VisualMask {
  x: number;
  y: number;
  width: number;
  height: number;
  reason: "broken-source-product-media" | "broken-source-certificate";
}

export interface VisualDiffResult {
  passed: boolean;
  mismatchPixels: number;
  maskedPixels: number;
  width: number;
  height: number;
  diff: Buffer;
}
