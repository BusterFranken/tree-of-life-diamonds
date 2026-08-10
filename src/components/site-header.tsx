"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useCart } from "./cart-context";

const nav = [
  { href: "/", label: "Home" },
  { href: "/4cs", label: "4C's" },
  { href: "/about", label: "About us" },
  { href: "/diamonds-do-good", label: "diamonds do good" },
  { href: "/contact", label: "contact" },
];

export function SiteHeader() {
  const [menuOpen, setMenuOpen] = useState(false);
  const [jewelleryOpen, setJewelleryOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const pathname = usePathname();
  const isMobile = useSyncExternalStore(
    subscribeMobile,
    mobileSnapshot,
    () => false,
  );
  const { count, openCart } = useCart();

  useEffect(() => {
    const updateScrolled = () => {
      const hero = document.querySelector<HTMLElement>(
        ".home-hero, .hero-section, .editorial-page.dark",
      );
      setScrolled(scrollY >= (hero?.offsetHeight ?? innerHeight) * 0.2);
    };
    updateScrolled();
    addEventListener("scroll", updateScrolled, { passive: true });
    return () => removeEventListener("scroll", updateScrolled);
  }, [pathname]);

  useEffect(() => {
    document.body.classList.toggle("menu-open", menuOpen);
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !menuOpen) return;
      setMenuOpen(false);
      setJewelleryOpen(false);
      menuButtonRef.current?.focus();
    };
    addEventListener("keydown", closeOnEscape);
    return () => {
      document.body.classList.remove("menu-open");
      removeEventListener("keydown", closeOnEscape);
    };
  }, [menuOpen]);

  const closeMenu = () => {
    setMenuOpen(false);
    setJewelleryOpen(false);
  };

  return (
    <header
      className={scrolled ? "site-header scrolled" : "site-header"}
      data-visual="header"
    >
      <div className="site-header-inner">
        <Link
          className="brand"
          href="/"
          aria-label="Tree of Life Diamonds home"
        >
          <Image
            className="brand-logo brand-logo-black"
            src="/assets/67dbe2643d3136dc75f7907f_logo-svg-navbar-black.png"
            alt=""
            width={40}
            height={46}
            priority
            unoptimized
          />
          <Image
            className="brand-logo brand-logo-white"
            src="/assets/67dbe281308247c326a56192_logo-svg-navbar.png"
            alt=""
            width={40}
            height={46}
            priority
            unoptimized
          />
        </Link>

        <nav
          className={menuOpen ? "main-nav open" : "main-nav"}
          aria-label="Main navigation"
          aria-hidden={isMobile && !menuOpen}
          inert={isMobile && !menuOpen}
          data-visual="mobile-menu"
        >
          {nav.slice(0, 2).map((item) => (
            <NavLink
              key={item.href}
              {...item}
              active={pathname === item.href}
              onNavigate={closeMenu}
            />
          ))}
          <div className={jewelleryOpen ? "nav-dropdown open" : "nav-dropdown"}>
            <button
              className="nav-link nav-dropdown-toggle"
              aria-haspopup="true"
              aria-expanded={jewelleryOpen}
              onClick={() => isMobile && setJewelleryOpen((value) => !value)}
            >
              <span>JEWELLERY</span>
              <span className="nav-dropdown-chevron">
                <svg
                  aria-hidden="true"
                  width="24"
                  height="24"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M6 9l6 6 6-6" />
                </svg>
              </span>
            </button>
            <div className="nav-dropdown-menu">
              <Link href="/rings" onClick={closeMenu}>
                Engagement rings
              </Link>
              <Link href="/bespoke" onClick={closeMenu}>
                Bespoke Jewellery
              </Link>
              <Link href="/diamonds" onClick={closeMenu}>
                DIAMONDS
              </Link>
            </div>
          </div>
          {nav.slice(2).map((item) => (
            <NavLink
              key={item.href}
              {...item}
              active={pathname === item.href}
              onNavigate={closeMenu}
            />
          ))}
        </nav>

        <div className="header-actions">
          <button
            ref={menuButtonRef}
            className="menu-toggle"
            aria-label="menu"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((value) => !value)}
          >
            <span className="menu-icon">
              <span />
              <span />
              <span />
            </span>
          </button>
          <button
            className="cart-trigger"
            onClick={openCart}
            aria-label={
              count ? `Open cart with ${count} items` : "Open empty cart"
            }
          >
            <Image
              className="cart-icon cart-icon-white"
              src="/assets/66b0950ebf779e8be4737bb4_Shopping-Bag.svg"
              alt=""
              width={29}
              height={29}
              unoptimized
            />
            <Image
              className="cart-icon cart-icon-black"
              src="/assets/66b09729bf779e8be474ce6f_Shopping-Bag-black.svg"
              alt=""
              width={29}
              height={29}
              unoptimized
            />
            <span className="cart-count" data-cart-count={count}>
              {count}
            </span>
          </button>
        </div>
      </div>
    </header>
  );
}

function subscribeMobile(onChange: () => void) {
  const query = matchMedia("(max-width: 991px)");
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

function mobileSnapshot() {
  return matchMedia("(max-width: 991px)").matches;
}

function NavLink({
  href,
  label,
  active,
  onNavigate,
}: {
  href: string;
  label: string;
  active: boolean;
  onNavigate: () => void;
}) {
  return (
    <Link
      className={active ? "nav-link active" : "nav-link"}
      href={href}
      onClick={onNavigate}
    >
      {label}
    </Link>
  );
}
