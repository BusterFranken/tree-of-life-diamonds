import { ProductCard } from "@/components/product-card";
import { rings } from "@/data/products";

export const metadata = { title: "Rings" };
export default function RingsPage() {
  return (
    <main className="collection-page">
      <div className="collection-copy">
        <h1>Rings</h1>
        <p>
          To ensure the integrity and ethical provenance of its diamonds, Tree
          of Life diamonds subjects its diamonds to rigorous certification
          processes from reputable third-party organizations such as the
          Gemological Institute of America (GIA) and Rapaport.
        </p>
      </div>
      <div className="product-grid ring-grid">
        {rings.map((product) => (
          <ProductCard key={product.slug} product={product} />
        ))}
      </div>
    </main>
  );
}
