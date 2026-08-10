"use client";

import { useMemo, useState } from "react";
import { diamonds } from "@/data/products";
import { ProductCard } from "./product-card";

export function DiamondCollection() {
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [sort, setSort] = useState("featured");
  const [colors, setColors] = useState<string[]>([]);
  const [clarities, setClarities] = useState<string[]>([]);
  const [minCarat, setMinCarat] = useState("");
  const [maxCarat, setMaxCarat] = useState("");
  const [minPrice, setMinPrice] = useState("");
  const [maxPrice, setMaxPrice] = useState("");
  const filtered = useMemo(() => {
    const list = diamonds.filter(
      (diamond) =>
        (!colors.length || colors.includes(diamond.color ?? "")) &&
        (!clarities.length || clarities.includes(diamond.clarity ?? "")) &&
        (!minCarat || Number(diamond.carat) >= Number(minCarat)) &&
        (!maxCarat || Number(diamond.carat) <= Number(maxCarat)) &&
        (!minPrice || diamond.priceCents >= Number(minPrice) * 100) &&
        (!maxPrice || diamond.priceCents <= Number(maxPrice) * 100),
    );
    return [...list].sort((a, b) =>
      sort === "price-asc"
        ? a.priceCents - b.priceCents
        : sort === "price-desc"
          ? b.priceCents - a.priceCents
          : 0,
    );
  }, [clarities, colors, maxCarat, maxPrice, minCarat, minPrice, sort]);
  const toggle = (
    value: string,
    list: string[],
    setter: (next: string[]) => void,
  ) =>
    setter(
      list.includes(value)
        ? list.filter((item) => item !== value)
        : [...list, value],
    );
  const reset = () => {
    setSort("featured");
    setColors([]);
    setClarities([]);
    setMinCarat("");
    setMaxCarat("");
    setMinPrice("");
    setMaxPrice("");
  };

  return (
    <>
      <button
        className="mobile-filter-toggle"
        type="button"
        aria-expanded={filtersOpen}
        aria-controls="diamond-filters"
        onClick={() => setFiltersOpen((open) => !open)}
      >
        SORT &amp; FILTER <span aria-hidden>{filtersOpen ? "−" : "+"}</span>
      </button>
      <div
        id="diamond-filters"
        className={filtersOpen ? "filter-bar mobile-open" : "filter-bar"}
      >
        <label>
          SORT BY
          <select
            value={sort}
            onChange={(event) => setSort(event.target.value)}
          >
            <option value="featured">Featured</option>
            <option value="price-asc">Price low to high</option>
            <option value="price-desc">Price high to low</option>
          </select>
        </label>
        <details>
          <summary>DIAMOND SHAPE</summary>
          <span>Round</span>
        </details>
        <details>
          <summary>CARAT</summary>
          <div className="range-fields">
            <input
              aria-label="Minimum carat"
              inputMode="decimal"
              placeholder="From"
              value={minCarat}
              onChange={(e) => setMinCarat(e.target.value)}
            />
            <input
              aria-label="Maximum carat"
              inputMode="decimal"
              placeholder="To"
              value={maxCarat}
              onChange={(e) => setMaxCarat(e.target.value)}
            />
          </div>
        </details>
        <FilterChecks
          label="COLOR"
          values={["D", "E", "F", "G", "H", "I", "J", "K"]}
          selected={colors}
          onToggle={(value) => toggle(value, colors, setColors)}
        />
        <FilterChecks
          label="CLARITY"
          values={["IF", "VVS1", "VVS2", "VS1", "VS2", "SI1"]}
          selected={clarities}
          onToggle={(value) => toggle(value, clarities, setClarities)}
        />
        <details>
          <summary>PRICE</summary>
          <div className="range-fields">
            <input
              aria-label="Minimum price"
              inputMode="numeric"
              placeholder="From"
              value={minPrice}
              onChange={(event) => setMinPrice(event.target.value)}
            />
            <input
              aria-label="Maximum price"
              inputMode="numeric"
              placeholder="To"
              value={maxPrice}
              onChange={(event) => setMaxPrice(event.target.value)}
            />
          </div>
        </details>
      </div>
      <div className="filtering-summary">
        <span>FILTERING BY:</span>
        <button className="reset-button" onClick={reset}>
          RESET ALL
        </button>
      </div>
      <div className="collection-count" aria-live="polite">
        {filtered.length} PRODUCTS
      </div>
      {!filtered.length ? (
        <div className="empty-state">
          <h2>No diamonds found</h2>
          <p>Try clearing one or more filters.</p>
          <button className="secondary-button" onClick={reset}>
            Reset filters
          </button>
        </div>
      ) : (
        <div className="product-grid">
          {filtered.map((product) => (
            <ProductCard key={product.slug} product={product} />
          ))}
        </div>
      )}
    </>
  );
}

function FilterChecks({
  label,
  values,
  selected,
  onToggle,
}: {
  label: string;
  values: string[];
  selected: string[];
  onToggle: (value: string) => void;
}) {
  return (
    <details>
      <summary>{label}</summary>
      <div className="check-list">
        {values.map((value) => (
          <label key={value}>
            <input
              type="checkbox"
              checked={selected.includes(value)}
              onChange={() => onToggle(value)}
            />
            {value}
          </label>
        ))}
      </div>
    </details>
  );
}
