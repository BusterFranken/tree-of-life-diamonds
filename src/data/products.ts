import catalog from "./catalog.json";

export type ProductKind = "diamond" | "ring";

export type Product = {
  slug: string;
  kind: ProductKind;
  name: string;
  priceLabel: string;
  priceCents: number;
  image: string;
  secondaryImage?: string;
  color?: string;
  carat?: string;
  clarity?: string;
  cut?: string;
  reportUrl?: string;
  description?: string;
};

const ringImages = [
  [
    "68d294584826f5f0c6925320_r1.1-solitair-slank-0-p-1600.jpg",
    "68d2945bc43e7ed4e41555d4_r1.1-solitair-slank-1-p-1600.jpg",
  ],
  [
    "68d297427196b29d65baf682_r4.1-0-p-1600.jpg",
    "68d29745df6457e9391b94a6_r4.1-1-p-1600.jpg",
  ],
  [
    "68d296e0f8269616d0aa3078_r3.1-3-steens-peer-0-p-1600.jpg",
    "68d296e322f5548881e15678_r3.1-3-steens-peer-1-p-1600.jpg",
  ],
  [
    "68d25f59dfc98902635577e8_r-10.1-0-p-1600.jpg",
    "68d25f5e23b02165634d1a4c_r-10.1-1-p-1600.jpg",
  ],
  [
    "68d298132d1b3ead78370cda_r6.1-0-p-1600.jpg",
    "68d298169bca53360307a87b_r6.1-1-p-1600.jpg",
  ],
  [
    "68d298745cc734c7d41ee7c2_r7.1-0-p-1600.jpg",
    "68d29876b58c85e9d66a2364_r7.1-1-p-1600.jpg",
  ],
  [
    "68d297a4c195a041baad30a0_new-r-5.1-1--0-p-1600.jpg",
    "68d297aaab5a007022cd9a74_new-r-5.1-1--1-p-1600.jpg",
  ],
  [
    "68d298d88a10f417b56da1af_r8.1-0-p-1600.jpg",
    "68d298da68c71287dfa0f39d_r8.1-1-p-1600.jpg",
  ],
  [
    "68d25f3eb7cd9129597427cf_new-r9.1-0.jpg",
    "68d25f43f3f353baa01a2eb2_new-r9.1-1.jpg",
  ],
  [
    "68d296851b1801f234637c4b_r2.1-3-steens-rond-0-p-1600.jpg",
    "68d296884df15de92b0ba7a5_r2.1-3-steens-rond-1-p-1600.jpg",
  ],
];

const priceToCents = (label: string) => Number(label.replace(/\D/g, ""));

export const diamonds: Product[] = catalog.diamonds.map((item) => ({
  slug: item.slug,
  kind: "diamond",
  name: `${item.text[0]} Carat Round Diamond`,
  priceLabel: item.text[10],
  priceCents: priceToCents(item.text[10]),
  image: "/assets/67921d382d4baab5694651f3_diamond-placeholderV2-p-1600.png",
  color: item.text[5],
  carat: item.text[7],
  clarity: item.text[9],
  cut: item.slug === "K75100010" ? "VG" : "EX",
  reportUrl: "https://www.gia.edu/report-check-landing",
}));

export const rings: Product[] = catalog.rings.map((item, index) => ({
  slug: item.slug,
  kind: "ring",
  name: item.text[0],
  priceLabel: item.text[1],
  priceCents: priceToCents(item.text[1]),
  image: `/assets/${ringImages[index][0]}`,
  secondaryImage: `/assets/${ringImages[index][1]}`,
  description:
    "Prijzen/ ringmonturen in geel en witgoud 18 kt. met diverse bijstenen op basis van Zuiverheid VS1 Kleur: E",
}));

export const products = [...diamonds, ...rings];

export const productBySlug = (slug: string) =>
  products.find((product) => product.slug === slug);

export const formatEuro = (cents: number) =>
  new Intl.NumberFormat("nl-NL", { style: "currency", currency: "EUR" }).format(
    cents / 100,
  );
