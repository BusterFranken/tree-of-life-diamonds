import Image from "next/image";
import Link from "next/link";
import type { Product } from "@/data/products";

export function ProductCard({
  product,
  compact = false,
}: {
  product: Product;
  compact?: boolean;
}) {
  return (
    <Link
      className={compact ? "product-card compact" : "product-card"}
      href={`/product/${product.slug}`}
    >
      <div className="product-image">
        <Image
          src={product.image}
          alt={product.name}
          fill
          sizes="(max-width: 480px) 78vw, (max-width: 900px) 45vw, 24vw"
        />
      </div>
      <h3>
        {product.kind === "diamond" && compact ? product.slug : product.name}
      </h3>
      {product.kind === "diamond" && (
        <p>
          Colour: {product.color} | Carat: {product.carat} | Clarity:{" "}
          {product.clarity}
        </p>
      )}
      <strong>{product.priceLabel}</strong>
    </Link>
  );
}
