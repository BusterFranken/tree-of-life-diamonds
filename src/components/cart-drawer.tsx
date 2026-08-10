"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { formatEuro } from "@/data/products";
import { useCart } from "./cart-context";

export function CartDrawer() {
  const { items, isOpen, closeCart, removeItem, updateQuantity, subtotal } =
    useCart();
  const closeRef = useRef<HTMLButtonElement>(null);
  const drawerRef = useRef<HTMLElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    document.body.classList.toggle("drawer-open", isOpen);
    if (isOpen) {
      previousFocusRef.current =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
      closeRef.current?.focus();
    } else {
      previousFocusRef.current?.focus();
      previousFocusRef.current = null;
    }
    return () => document.body.classList.remove("drawer-open");
  }, [isOpen]);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isOpen) return;
      if (event.key === "Escape") closeCart();
      if (event.key !== "Tab") return;
      const focusable = [
        ...(drawerRef.current?.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ) ?? []),
      ].filter((element) => element.offsetParent !== null);
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    addEventListener("keydown", onKeyDown);
    return () => removeEventListener("keydown", onKeyDown);
  }, [closeCart, isOpen]);

  return (
    <div
      className={isOpen ? "cart-layer open" : "cart-layer"}
      aria-hidden={!isOpen}
    >
      <button
        className="cart-backdrop"
        onClick={closeCart}
        tabIndex={-1}
        aria-label="Close cart"
      />
      <aside
        ref={drawerRef}
        className="cart-drawer"
        data-visual="cart-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="cart-title"
      >
        <div className="cart-heading">
          <h2 id="cart-title">Your Cart</h2>
          <button
            ref={closeRef}
            className="icon-button"
            onClick={closeCart}
            aria-label="Close cart"
          >
            <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16">
              <polygon
                fill="#333333"
                points="6.23223305 8 0.616116524 13.6161165 2.38388348 15.3838835 8 9.76776695 13.6161165 15.3838835 15.3838835 13.6161165 9.76776695 8 15.3838835 2.38388348 13.6161165 0.616116524 8 6.23223305 2.38388348 0.616116524 0.616116524 2.38388348 6.23223305 8"
              />
            </svg>
          </button>
        </div>
        <div className="cart-content">
          {!items.length ? (
            <p className="cart-empty">No items found.</p>
          ) : (
            items.map((item) => (
              <article className="cart-line" key={item.id}>
                <Image src={item.product.image} alt="" width={92} height={92} />
                <div>
                  <Link
                    href={`/product/${item.product.slug}`}
                    onClick={closeCart}
                  >
                    {item.product.name}
                  </Link>
                  {item.size && <small>Size: {item.size}</small>}
                  <span>{formatEuro(item.product.priceCents)}</span>
                  <CartQuantity
                    key={`${item.id}:${item.quantity}`}
                    id={item.id}
                    name={item.product.name}
                    quantity={item.quantity}
                    updateQuantity={updateQuantity}
                  />
                  <button
                    className="text-button"
                    onClick={() => removeItem(item.id)}
                  >
                    Remove
                  </button>
                </div>
              </article>
            ))
          )}
        </div>
        {items.length > 0 && (
          <div className="cart-summary">
            <div>
              <span>Subtotal</span>
              <strong>{formatEuro(subtotal)}</strong>
            </div>
            <Link
              className="primary-button"
              href="/request-for-quotation"
              onClick={closeCart}
            >
              Request for quotation
            </Link>
          </div>
        )}
      </aside>
    </div>
  );
}

function CartQuantity({
  id,
  name,
  quantity,
  updateQuantity,
}: {
  id: string;
  name: string;
  quantity: number;
  updateQuantity: (id: string, quantity: number) => void;
}) {
  const [draft, setDraft] = useState(String(quantity));

  return (
    <label>
      Quantity
      <input
        aria-label={`Quantity for ${name}`}
        type="number"
        min="1"
        max="20"
        value={draft}
        onChange={(event) => {
          const next = event.target.value;
          setDraft(next);
          if (next === "") return;
          const numeric = Number(next);
          if (Number.isFinite(numeric)) updateQuantity(id, numeric);
        }}
        onBlur={() => setDraft(String(quantity))}
      />
    </label>
  );
}
