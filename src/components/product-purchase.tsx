"use client";

import { useState } from "react";
import type { Product } from "@/data/products";
import { useCart } from "./cart-context";

export function ProductPurchase({ product }: { product: Product }) {
  const { addItem } = useCart();
  const [size, setSize] = useState("");
  const [quantity, setQuantity] = useState(1);
  const [error, setError] = useState("");
  const add = () => {
    if (product.kind === "ring" && !size) {
      setError("Please select a size.");
      return;
    }
    if (quantity < 1 || quantity > 20) {
      setError("Product is not available in this quantity.");
      return;
    }
    setError("");
    addItem(product, quantity, size || undefined);
  };
  return (
    <div className="purchase-controls">
      {product.kind === "ring" && (
        <label>
          SIZE
          <select
            value={size}
            onChange={(event) => setSize(event.target.value)}
            required
          >
            <option value="">Select Size</option>
            {Array.from({ length: 12 }, (_, i) => 47 + i).map((value) => (
              <option key={value}>{value}</option>
            ))}
          </select>
        </label>
      )}
      <label className="quantity-label">
        <span className="sr-only">Quantity</span>
        <input
          type="number"
          min="1"
          max="20"
          value={quantity}
          onChange={(event) => setQuantity(Number(event.target.value))}
        />
      </label>
      {product.kind === "diamond" && (
        <a className="dark-button" href="#related-products">
          Find your ring
        </a>
      )}
      <button className="secondary-button" onClick={add}>
        Add to Cart
      </button>
      <p className="form-error" role="alert">
        {error}
      </p>
    </div>
  );
}
