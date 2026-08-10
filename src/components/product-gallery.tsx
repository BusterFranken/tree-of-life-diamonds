"use client";

import Image from "next/image";
import { useState } from "react";
import type { Product } from "@/data/products";

export function ProductGallery({ product }: { product: Product }) {
  const images = [product.image, product.secondaryImage].filter(
    Boolean,
  ) as string[];
  const [index, setIndex] = useState(0);
  const select = (next: number) =>
    setIndex((next + images.length) % images.length);
  return (
    <div className="product-gallery" aria-label="Product image gallery">
      <div className="product-main-image">
        <Image
          key={images[index]}
          src={images[index]}
          alt={`${product.name}, view ${index + 1}`}
          fill
          priority
          sizes="(max-width: 768px) 100vw, 48vw"
        />
        {images.length > 1 && (
          <>
            <button
              className="gallery-arrow previous"
              aria-label="Previous product image"
              onClick={() => select(index - 1)}
            >
              ‹
            </button>
            <button
              className="gallery-arrow next"
              aria-label="Next product image"
              onClick={() => select(index + 1)}
            >
              ›
            </button>
          </>
        )}
      </div>
      {images.length > 1 && (
        <div className="thumbnails">
          {images.map((image, imageIndex) => (
            <button
              key={image}
              className={imageIndex === index ? "active" : ""}
              aria-label={`View product image ${imageIndex + 1}`}
              aria-pressed={imageIndex === index}
              onClick={() => setIndex(imageIndex)}
            >
              <Image src={image} alt="" width={62} height={62} />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
