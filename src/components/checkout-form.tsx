"use client";

import { FormEvent, useState } from "react";
import { formatEuro } from "@/data/products";
import { useCart } from "./cart-context";

export function CheckoutForm() {
  const { items, subtotal } = useCart();
  const [message, setMessage] = useState("");

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    if (!items.length) {
      setMessage("Your cart is empty. Add a product before checkout.");
      return;
    }
    if (!form.checkValidity()) {
      setMessage("Complete every required checkout field.");
      form.reportValidity();
      return;
    }
    setMessage(
      "Checkout is a safe demonstration. No payment was processed and no order was placed.",
    );
    form.reset();
  };

  return (
    <main className="checkout-page">
      <form id="checkout-form" onSubmit={submit} noValidate>
        <CheckoutSection title="Customer Info" required>
          <label>
            Email *
            <input type="email" name="email" autoComplete="email" required />
          </label>
        </CheckoutSection>

        <CheckoutSection title="Shipping Address" required>
          <label>
            Full Name *
            <input name="name" autoComplete="name" required />
          </label>
          <label>
            Street Address *
            <input name="street" autoComplete="street-address" required />
          </label>
          <input aria-label="Street Address line 2" name="street2" />
          <div className="field-row three">
            <label>
              City *
              <input name="city" autoComplete="address-level2" required />
            </label>
            <label>
              State/Province
              <input name="state" autoComplete="address-level1" />
            </label>
            <label>
              Zip/Postal Code *
              <input name="postal" autoComplete="postal-code" required />
            </label>
          </div>
          <label>
            Country *
            <select
              name="country"
              autoComplete="country-name"
              required
              defaultValue="Netherlands"
            >
              <option>Netherlands</option>
              <option>Belgium</option>
              <option>Germany</option>
              <option>France</option>
              <option>United Kingdom</option>
              <option>United States</option>
            </select>
          </label>
        </CheckoutSection>

        <CheckoutSection title="Shipping Method">
          <p className="shipping-unavailable">
            No shipping methods are available for the address given.
          </p>
        </CheckoutSection>

        <CheckoutSection title="Payment Info" required>
          <p className="adapter-note">
            Demonstration fields only. Card details are never transmitted or
            retained.
          </p>
          <label>
            Card Number *
            <input
              name="card"
              inputMode="numeric"
              autoComplete="off"
              pattern="[0-9 ]{12,19}"
              title="Enter a 12 to 19 digit test card number."
              required
            />
          </label>
          <div className="field-row">
            <label>
              Expiration Date *
              <input
                name="expiry"
                autoComplete="off"
                pattern="(0[1-9]|1[0-2])/[0-9]{2}"
                placeholder="MM/YY"
                title="Enter a test expiration date as MM/YY."
                required
              />
            </label>
            <label>
              Security Code *
              <input
                name="securityCode"
                inputMode="numeric"
                autoComplete="off"
                pattern="[0-9]{3,4}"
                title="Enter a 3 or 4 digit test security code."
                required
              />
            </label>
          </div>
          <label className="checkout-check">
            <input type="checkbox" defaultChecked /> Billing address same as
            shipping
          </label>
        </CheckoutSection>

        <CheckoutSection title="Items in Order">
          {items.map((item) => (
            <div className="checkout-item" key={item.id}>
              <span>
                {item.quantity} × {item.product.name}
              </span>
              <strong>
                {formatEuro(item.product.priceCents * item.quantity)}
              </strong>
            </div>
          ))}
        </CheckoutSection>
      </form>

      <aside className="checkout-side">
        <section className="order-summary">
          <h2>Order Summary</h2>
          <div>
            <span>Subtotal</span>
            <strong>{items.length ? formatEuro(subtotal) : ""}</strong>
          </div>
          <div>
            <span>Total</span>
            <strong>{items.length ? formatEuro(subtotal) : ""}</strong>
          </div>
        </section>
        <button
          className="checkout-submit"
          type="submit"
          form="checkout-form"
          disabled={!items.length}
        >
          Place Order
        </button>
        <p className="checkout-message" role="status">
          {message}
        </p>
      </aside>
    </main>
  );
}

function CheckoutSection({
  title,
  required = false,
  children,
}: {
  title: string;
  required?: boolean;
  children: React.ReactNode;
}) {
  return (
    <section className="checkout-section">
      <header>
        <h2>{title}</h2>
        {required && <span>* Required</span>}
      </header>
      <div>{children}</div>
    </section>
  );
}
