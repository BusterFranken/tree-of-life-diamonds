"use client";

import Image from "next/image";
import Link from "next/link";
import { FormEvent, useState } from "react";

export function SiteFooter() {
  const [message, setMessage] = useState("");
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const email = String(data.get("email") ?? "");
    setMessage(
      /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)
        ? "Demo only: this address was not subscribed, sent, or saved."
        : "Enter a valid e-mail address.",
    );
  };
  return (
    <footer className="site-footer">
      <div className="newsletter">
        <h2>
          Subscribe to
          <br />
          our <em>newsletter</em>
        </h2>
        <div>
          <p>
            Join our exclusive newsletter to receive the latest updates, special
            offers, and insider news from Tree of Life Diamonds.
          </p>
          <form onSubmit={submit} noValidate>
            <label className="sr-only" htmlFor="newsletter-email">
              E-mail address
            </label>
            <input
              id="newsletter-email"
              name="email"
              type="email"
              placeholder="E-mail address"
              required
            />
            <button type="submit">Subscribe</button>
          </form>
          <p className="form-message" role="status">
            {message}
          </p>
        </div>
      </div>
      <div className="footer-grid">
        <div>
          <Link href="/rings">RINGS</Link>
          <Link href="/diamonds">DIAMONDS</Link>
          <Link href="/about">ABOUT US</Link>
          <Link href="/diamonds-do-good">DIAMONDS DO GOOD</Link>
          <Link href="/contact">CONTACT</Link>
        </div>
        <div>
          <span>FACEBOOK</span>
          <span>INSTAGRAM</span>
          <span>LINKEDIN</span>
          <span>X</span>
        </div>
        <address>
          <strong>EINDHOVEN</strong>
          <br />
          DR HOLTROPLAAN
          <br />
          15652XR, EINDHOVEN
          <br />
          THE NETHERLANDS
          <br />
          <a href="tel:+31681197290">+31 6 81197290</a>
        </address>
        <address>
          <strong>ANTWERPEN</strong>
          <br />
          ANTWERP TOWER SQ
          <br />
          FRANKRIJKLEI 5<br />
          2000 ANTWERPEN
          <br />
          BELGIUM
          <br />
          <a href="tel:+3228999793">+32 28999793</a>
        </address>
        <Image
          src="/assets/66b0c501bfefc36e0e2ed672_logo-white.svg"
          alt="Tree of Life Diamonds"
          width={58}
          height={58}
        />
      </div>
      <div className="footer-bottom">
        <span>© 2024 Briliance Trade. All Rights Reserved</span>
        <span>
          <Link href="/terms-and-conditions">Terms &amp; conditions</Link>{" "}
          <a
            href="https://www.bramvanvugt.com/"
            target="_blank"
            rel="noreferrer"
          >
            Website by Breems
          </a>
        </span>
      </div>
    </footer>
  );
}
