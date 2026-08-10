"use client";

import Image from "next/image";
import { ContactForm } from "./contact-form";
import { useCart } from "./cart-context";

export function QuotationPage() {
  const { items } = useCart();
  return (
    <main className="quotation-page">
      <h1>
        Request for <em>quotation</em>
      </h1>
      <section>
        <div>
          <h2>Selected products</h2>
          {items.length ? (
            <div className="quote-items">
              {items.map((item) => (
                <article key={item.id}>
                  <Image
                    src={item.product.image}
                    alt=""
                    width={100}
                    height={100}
                  />
                  <div>
                    <strong>{item.product.name}</strong>
                    <span>
                      Quantity: {item.quantity}
                      {item.size ? ` · Size: ${item.size}` : ""}
                    </span>
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <p className="empty-message">No cart items found</p>
          )}
        </div>
        <ContactForm quote />
      </section>
      <div
        className="quotation-image"
        role="img"
        aria-label="Diamond held in tweezers"
      />
    </main>
  );
}
