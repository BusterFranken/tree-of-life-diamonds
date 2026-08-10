"use client";

import { FormEvent, useState } from "react";

export function ContactForm({ quote = false }: { quote?: boolean }) {
  const [status, setStatus] = useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    if (!form.checkValidity()) {
      setStatus({
        type: "error",
        message: "Please complete all required fields with valid information.",
      });
      form.reportValidity();
      return;
    }
    setStatus({
      type: "success",
      message: quote
        ? "Demo only: your quotation request was not sent or saved."
        : "Demo only: your message was not sent or saved.",
    });
    form.reset();
  };
  return (
    <form className="contact-form" onSubmit={submit} noValidate>
      <label>
        First name
        <input name="firstName" autoComplete="given-name" required />
      </label>
      <label>
        Email
        <input name="email" type="email" autoComplete="email" required />
      </label>
      <label>
        Phone number
        <input name="phone" type="tel" autoComplete="tel" />
      </label>
      <label>
        Place of Residence
        <input name="residence" autoComplete="country-name" />
      </label>
      <label className="full">
        Message
        <textarea name="message" rows={4} required />
      </label>
      <button className="secondary-button full" type="submit">
        {quote ? "Send quotation request" : "Verzenden"}
      </button>
      {status && (
        <p
          className={`form-status ${status.type}`}
          role={status.type === "error" ? "alert" : "status"}
        >
          {status.message}
        </p>
      )}
    </form>
  );
}
