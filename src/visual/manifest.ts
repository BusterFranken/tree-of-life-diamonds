import { contentPages } from "../data/pages";
import { products } from "../data/products";
import type { ViewportName, VisualCase, VisualState } from "./types";

const viewports: readonly ViewportName[] = ["desktop", "tablet", "mobile"];

const editorialRoutes = [
  "/",
  "/about",
  "/diamonds-do-good",
  "/terms-and-conditions",
  ...contentPages.map((page) => `/${page.slug}`),
];

const sourceRoutes = [
  ...editorialRoutes,
  "/diamonds",
  "/rings",
  "/contact",
  "/checkout",
  "/request-for-quotation",
  ...products.map((product) => `/product/${product.slug}`),
];

const interactionCases: readonly Omit<VisualCase, "id">[] = [
  { route: "/", viewport: "desktop", state: "menu-open" },
  { route: "/", viewport: "mobile", state: "menu-open" },
  { route: "/", viewport: "desktop", state: "cart-empty" },
  { route: "/", viewport: "mobile", state: "cart-empty" },
  {
    route: "/product/solitair-glad-fijn",
    viewport: "desktop",
    state: "cart-product",
  },
  { route: "/diamonds", viewport: "mobile", state: "filter-open" },
  {
    route: "/product/solitair-glad-fijn",
    viewport: "desktop",
    state: "gallery-next",
  },
  {
    route: "/product/solitair-glad-fijn",
    viewport: "desktop",
    state: "accordion-open",
  },
  { route: "/", viewport: "desktop", state: "invalid-form" },
  { route: "/contact", viewport: "desktop", state: "invalid-form" },
  { route: "/checkout", viewport: "desktop", state: "invalid-form" },
  {
    route: "/request-for-quotation",
    viewport: "desktop",
    state: "invalid-form",
  },
];

export function buildVisualManifest(): VisualCase[] {
  const restCases = uniqueRoutes(sourceRoutes).flatMap((route) =>
    viewports.map((viewport) => makeCase(route, viewport, "rest")),
  );
  return [...restCases, ...interactionCases.map(toCase)];
}

function uniqueRoutes(routes: readonly string[]) {
  return [...new Set(routes)];
}

function toCase({ route, viewport, state }: Omit<VisualCase, "id">) {
  return makeCase(route, viewport, state);
}

function makeCase(route: string, viewport: ViewportName, state: VisualState) {
  const routeId = route === "/" ? "home" : route.slice(1).replaceAll("/", "-");
  return { id: `${routeId}-${viewport}-${state}`, route, viewport, state };
}
