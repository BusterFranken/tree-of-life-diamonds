import { expect, test } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem("e2e-storage-initialized")) {
      localStorage.clear();
      sessionStorage.setItem("e2e-storage-initialized", "true");
    }
  });
});

test("contact form reports invalid input and safely confirms a valid demo submission without a network write", async ({
  page,
}) => {
  // Guards against invalid enquiries being silently accepted or the demo form unexpectedly submitting customer data.
  const writes: string[] = [];
  page.on("request", (request) => {
    if (["POST", "PUT", "PATCH"].includes(request.method()))
      writes.push(request.url());
  });
  await page.goto("/contact");

  await page.getByRole("button", { name: "Verzenden" }).click();
  const contactForm = page.locator(".contact-form");
  await expect(contactForm.getByRole("alert")).toHaveText(
    "Please complete all required fields with valid information.",
  );

  await page.getByLabel("First name").fill("Ada");
  await page.getByLabel("Email").fill("ada@example.com");
  await page.getByLabel("Message").fill("I would like an appointment.");
  await page.getByRole("button", { name: "Verzenden" }).click();
  await expect(contactForm.getByRole("status")).toContainText(
    "Demo only: your message was not sent or saved.",
  );
  expect(writes).toEqual([]);
});

test("newsletter rejects malformed email and discloses its local demo", async ({
  page,
}) => {
  // Guards against accepting malformed email addresses and against success feedback never replacing the validation error.
  await page.goto("/");
  const email = page.getByLabel("E-mail address");
  await email.fill("not-an-email");
  await page.getByRole("button", { name: "Subscribe" }).click();
  await expect(page.locator(".form-message")).toHaveText(
    "Enter a valid e-mail address.",
  );

  await email.fill("reader@example.com");
  await page.getByRole("button", { name: "Subscribe" }).click();
  await expect(page.locator(".form-message")).toHaveText(
    "Demo only: this address was not subscribed, sent, or saved.",
  );
});

test("newsletter submission stays local and explicitly discloses demo delivery", async ({
  page,
}) => {
  // Guards against newsletter signup transmitting data or presenting success as a real delivery.
  const writes: string[] = [];
  page.on("request", (request) => {
    if (["POST", "PUT", "PATCH"].includes(request.method())) {
      writes.push(request.url());
    }
  });

  await page.goto("/");
  await page.getByLabel("E-mail address").fill("reader@example.com");
  await page.getByRole("button", { name: "Subscribe" }).click();
  await expect(page.locator(".form-message")).toContainText(/demo/i);
  await expect(page.locator(".form-message")).toContainText(
    /(not (subscribed|sent|saved)|no (e-?mail|message) was sent)/i,
  );
  expect(writes).toEqual([]);
});

test("valid quotation submission stays local and explicitly discloses demo delivery", async ({
  page,
}) => {
  // Guards against quotation requests transmitting data or presenting a local demo as a sent request.
  const writes: string[] = [];
  page.on("request", (request) => {
    if (["POST", "PUT", "PATCH"].includes(request.method())) {
      writes.push(request.url());
    }
  });

  await page.goto("/request-for-quotation");
  const quotationForm = page.locator(".contact-form");
  await quotationForm.getByLabel("First name").fill("Ada");
  await quotationForm.getByLabel("Email").fill("ada@example.com");
  await quotationForm.getByLabel("Message").fill("Please prepare a quotation.");
  await quotationForm
    .getByRole("button", { name: "Send quotation request" })
    .click();
  await expect(quotationForm.getByRole("status")).toContainText(/demo/i);
  await expect(quotationForm.getByRole("status")).toContainText(
    /(not (sent|saved)|no message was sent)/i,
  );
  expect(writes).toEqual([]);
});
