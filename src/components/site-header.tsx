"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useCart } from "./cart-context";

const nav = [
  { href: "/", label: "HOME" },
  { href: "/4cs", label: "4C'S" },
  { href: "/about", label: "ABOUT US" },
  { href: "/diamonds-do-good", label: "DIAMONDS DO GOOD" },
  { href: "/contact", label: "CONTACT" },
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
    const updateScrolled = () => setScrolled(scrollY > 72);
    updateScrolled();
    addEventListener("scroll", updateScrolled, { passive: true });
    return () => removeEventListener("scroll", updateScrolled);
  }, []);

  useEffect(() => {
    document.body.classList.toggle("menu-open", menuOpen);
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMenuOpen(false);
        setJewelleryOpen(false);
        menuButtonRef.current?.focus();
      }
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
    <header className={scrolled ? "site-header scrolled" : "site-header"}>
      <Link className="brand" href="/" aria-label="Tree of Life Diamonds home">
        <Image
          src="/assets/67dbe2643d3136dc75f7907f_logo-svg-navbar-black.png"
          alt="Tree of Life Diamonds"
          width={70}
          height={80}
          priority
        />
      </Link>
      <button
        ref={menuButtonRef}
        className="menu-toggle"
        aria-label="menu"
        aria-expanded={menuOpen}
        onClick={() => setMenuOpen((value) => !value)}
      >
        <span />
        <span />
        <span />
      </button>
      <nav
        className={menuOpen ? "main-nav open" : "main-nav"}
        aria-label="Main navigation"
        aria-hidden={isMobile && !menuOpen}
        inert={isMobile && !menuOpen}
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
            aria-haspopup="true"
            aria-expanded={jewelleryOpen}
            onClick={() => isMobile && setJewelleryOpen((value) => !value)}
          >
            JEWELLERY <span aria-hidden>⌄</span>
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
      <button
        className="cart-trigger"
        onClick={openCart}
        aria-label={count ? `Open cart with ${count} items` : "Open empty cart"}
      >
        <Image
          src="/assets/66b09729bf779e8be474ce6f_Shopping-Bag-black.svg"
          alt=""
          width={30}
          height={30}
        />
        <span>{count}</span>
      </button>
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
    <Link className={active ? "active" : ""} href={href} onClick={onNavigate}>
      {label}
    </Link>
  );
}
