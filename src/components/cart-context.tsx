"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { productBySlug, type Product } from "@/data/products";

export type CartItem = {
  id: string;
  product: Product;
  quantity: number;
  size?: string;
};

type CartContextValue = {
  items: CartItem[];
  isOpen: boolean;
  count: number;
  subtotal: number;
  hydrated: boolean;
  addItem: (product: Product, quantity?: number, size?: string) => void;
  removeItem: (id: string) => void;
  updateQuantity: (id: string, quantity: number) => void;
  clear: () => void;
  openCart: () => void;
  closeCart: () => void;
};

const CartContext = createContext<CartContextValue | null>(null);
const storageKey = "tree-of-life-cart-v1";

export function CartProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<CartItem[]>([]);
  const [isOpen, setIsOpen] = useState(false);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      try {
        const stored = localStorage.getItem(storageKey);
        const parsed: unknown = stored ? JSON.parse(stored) : [];
        if (!Array.isArray(parsed)) throw new Error("Invalid cart state");
        const restored = new Map<string, CartItem>();
        for (const entry of parsed) {
          if (!entry || typeof entry !== "object") continue;
          const record = entry as Record<string, unknown>;
          const legacyProduct =
            record.product && typeof record.product === "object"
              ? (record.product as Record<string, unknown>)
              : undefined;
          const slug =
            typeof record.slug === "string"
              ? record.slug
              : typeof legacyProduct?.slug === "string"
                ? legacyProduct.slug
                : undefined;
          const product = slug ? productBySlug(slug) : undefined;
          const quantity = Number(record.quantity);
          const size =
            typeof record.size === "string" && record.size
              ? record.size
              : undefined;
          if (
            !product ||
            !Number.isInteger(quantity) ||
            quantity < 1 ||
            quantity > 20
          )
            continue;
          if (
            product.kind === "ring" &&
            (!size ||
              !/^\d+$/.test(size) ||
              Number(size) < 47 ||
              Number(size) > 58)
          )
            continue;
          const id = `${product.slug}:${size ?? "default"}`;
          const existing = restored.get(id);
          restored.set(id, {
            id,
            product,
            quantity: Math.min(20, (existing?.quantity ?? 0) + quantity),
            size,
          });
        }
        setItems([...restored.values()]);
      } catch {
        localStorage.removeItem(storageKey);
      } finally {
        setHydrated(true);
      }
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    if (hydrated) {
      localStorage.setItem(
        storageKey,
        JSON.stringify(
          items.map(({ product, quantity, size }) => ({
            slug: product.slug,
            quantity,
            size,
          })),
        ),
      );
    }
  }, [hydrated, items]);

  const addItem = useCallback(
    (product: Product, quantity = 1, size?: string) => {
      const id = `${product.slug}:${size ?? "default"}`;
      setItems((current) => {
        const existing = current.find((item) => item.id === id);
        if (existing)
          return current.map((item) =>
            item.id === id
              ? {
                  ...item,
                  quantity: Math.min(
                    20,
                    item.quantity + Math.max(1, Math.floor(quantity)),
                  ),
                }
              : item,
          );
        return [
          ...current,
          {
            id,
            product,
            quantity: Math.min(20, Math.max(1, Math.floor(quantity))),
            size,
          },
        ];
      });
      setIsOpen(true);
    },
    [],
  );

  const value = useMemo<CartContextValue>(
    () => ({
      items,
      isOpen,
      count: items.reduce((sum, item) => sum + item.quantity, 0),
      subtotal: items.reduce(
        (sum, item) => sum + item.product.priceCents * item.quantity,
        0,
      ),
      hydrated,
      addItem,
      removeItem: (id) =>
        setItems((current) => current.filter((item) => item.id !== id)),
      updateQuantity: (id, quantity) =>
        setItems((current) =>
          current.map((item) =>
            item.id === id
              ? {
                  ...item,
                  quantity: Math.min(20, Math.max(1, Math.floor(quantity))),
                }
              : item,
          ),
        ),
      clear: () => setItems([]),
      openCart: () => setIsOpen(true),
      closeCart: () => setIsOpen(false),
    }),
    [addItem, hydrated, isOpen, items],
  );

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function useCart() {
  const value = useContext(CartContext);
  if (!value) throw new Error("useCart must be used within CartProvider");
  return value;
}
