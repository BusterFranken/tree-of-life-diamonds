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
    <footer className="site-footer" data-visual="footer">
      <div className="footer-container">
        <div className="footer-padding">
          <div className="footer-top">
            <div className="newsletter">
              <div className="newsletter-heading">
                <h2>
                  Subscribe to
                  <br />
                  our <em>newsletter</em>
                </h2>
              </div>
              <div className="newsletter-form-wrapper">
                <p>
                  Join our exclusive newsletter to receive the latest updates,
                  special offers, and insider news from Tree of Life Diamonds.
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
              <div className="footer-link-list">
                <Link href="/rings">Rings</Link>
                <Link href="/diamonds">Diamonds</Link>
                <Link href="/about">about us</Link>
                <Link href="/diamonds-do-good">diamonds do good</Link>
                <Link href="/contact">contact</Link>
              </div>
              <div className="footer-link-list">
                <a href="#">facebook</a>
                <a href="#">instagram</a>
                <a href="#">linkedin</a>
                <a href="#">x</a>
              </div>
              <div className="footer-link-list">
                <p>
                  <span>Eindhoven</span>
                  <br />
                  Dr holtroplaan
                  <br />
                  15652XR, Eindhoven
                  <br />
                  The Netherlands
                  <br />
                  +31 6 81197290
                </p>
              </div>
              <div className="footer-link-list">
                <p>
                  <span>Antwerpen</span>
                  <br />
                  ANTWERP TOWER SQ
                  <br />
                  Frankrijklei 5
                  <br />
                  2000 Antwerpen
                  <br />
                  Belgium
                  <br />
                  +32 28999793
                </p>
              </div>
              <div className="footer-logo-link" aria-hidden="true">
                <Image
                  src="/assets/66b0c501bfefc36e0e2ed672_logo-white.svg"
                  alt=""
                  width={58}
                  height={58}
                />
              </div>
            </div>
          </div>

          <div className="footer-divider" />
          <div className="footer-bottom">
            <span>© 2024 Briliance Trade. All Rights Reserved</span>
            <span>
              <Link href="/terms-and-conditions">Terms &amp; conditions</Link>
              <a
                href="https://www.bramvanvugt.com/"
                target="_blank"
                rel="noreferrer"
              >
                Website by Breems
              </a>
            </span>
          </div>
        </div>
      </div>
    </footer>
  );
}
