import Image from "next/image";
import { notFound } from "next/navigation";
import { ProductAccordions } from "@/components/accordion";
import { ProductCard } from "@/components/product-card";
import { ProductGallery } from "@/components/product-gallery";
import { ProductPurchase } from "@/components/product-purchase";
import { productBySlug, products } from "@/data/products";

export function generateStaticParams() {
  return products.map(({ slug }) => ({ slug }));
}
export default async function ProductPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const product = productBySlug(slug);
  if (!product) notFound();
  const sourceRelatedSlugs = [
    "soltair-met-halo-2-x-8-pl-16-st-1-12-ct",
    "soltair-met-band-rail-2-x-4-1-2-ct",
    "soltair-met-band-4-poots-zett-2-x-9-st-0-72-ct",
    "soltair-met-glad-bold",
  ];
  const related = sourceRelatedSlugs
    .map((relatedSlug) => productBySlug(relatedSlug))
    .filter((item): item is NonNullable<typeof item> => Boolean(item));
  return (
    <main
      className={`product-page ${product.kind === "diamond" ? "diamond-product" : "ring-product"}`}
    >
      <section className="product-main">
        <ProductGallery product={product} />
        <div className="product-info">
          <span>
            TREE OF LIFE {product.kind === "ring" ? "RINGS" : "DIAMONDS"}
          </span>
          <h1>{product.name}</h1>
          {product.kind === "diamond" && (
            <p>
              Colour: {product.color} | Carat: {product.carat} | Clarity:{" "}
              {product.clarity} | Cut: {product.cut}
            </p>
          )}
          <strong>{product.priceLabel}</strong>
          <ProductPurchase product={product} />
          {product.kind === "diamond" && (
            <a
              className="gia-link"
              href={product.reportUrl}
              target="_blank"
              rel="noreferrer"
            >
              GIA REPORT
            </a>
          )}
          <ProductAccordions />
        </div>
      </section>
      {product.kind === "ring" && (
        <section className="product-description">
          <div>
            <h2>Description</h2>
            <p>{product.description}</p>
          </div>
          {product.image && (
            <div className="description-image">
              <Image src={product.image} alt={product.name} fill sizes="50vw" />
            </div>
          )}
        </section>
      )}
      <section className="related-products" id="related-products">
        <h2>Related products</h2>
        <div className="related-grid">
          {related.map((item) => (
            <ProductCard key={item.slug} product={item} />
          ))}
        </div>
      </section>
    </main>
  );
}
