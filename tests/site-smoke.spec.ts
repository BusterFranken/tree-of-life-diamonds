import { expect, test } from "@playwright/test";

const principalRoutes = [
  "/",
  "/4cs",
  "/about",
  "/bespoke",
  "/checkout",
  "/code-of-origine",
  "/contact",
  "/diamonds",
  "/diamonds-do-good",
  "/real-rare-and-responsable",
  "/request-for-quotation",
  "/rings",
  "/terms-and-conditions",
  "/unearthed-marvels",
  "/product/K75400046",
  "/product/solitair-glad-fijn",
];

const viewports = [
  { name: "desktop", width: 1440, height: 900 },
  { name: "tablet", width: 768, height: 1024 },
  { name: "mobile", width: 390, height: 844 },
];

for (const viewport of viewports) {
  test.describe(`${viewport.name} layout`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    for (const route of principalRoutes) {
      test(`${route} renders without horizontal page overflow`, async ({
        page,
      }) => {
        // Guards against a route-specific layout regression that makes content unreachable off-screen.
        const response = await page.goto(route);
        expect(
          response?.ok(),
          `${route} should return a successful response`,
        ).toBeTruthy();
        await expect(page.locator("main")).toBeVisible();
        await expect
          .poll(() =>
            page.evaluate(
              () =>
                document.documentElement.scrollWidth <= window.innerWidth + 1,
            ),
          )
          .toBe(true);
      });
    }
  });
}

test.describe("site navigation", () => {
  test("footer credits Buster with the Eigenvector website", async ({
    page,
  }) => {
    // Guards against an outdated agency credit being shown or the replacement pointing elsewhere.
    await page.goto("/");

    const credit = page.getByRole("link", { name: "Website by Buster" });
    await expect(credit).toBeVisible();
    await expect(credit).toHaveAttribute("href", "https://www.eigenvector.pro");
  });

  test("desktop navigation reaches editorial and collection destinations", async ({
    page,
  }) => {
    // Guards against primary navigation links being present but routing to the wrong content.
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");

    const navigation = page.getByRole("navigation", {
      name: "Main navigation",
    });
    await expect(navigation.getByRole("link", { name: "4C'S" })).toBeVisible();
    await navigation.getByRole("link", { name: "4C'S" }).click();
    await expect(page).toHaveURL(/\/4cs$/);
    await expect(page.getByRole("heading", { level: 1 })).toContainText("4C");

    await page.goto("/");
    await page
      .getByRole("link", { name: /VIEW COLLECTION/i })
      .first()
      .click();
    await expect(page).toHaveURL(/\/diamonds$/);
    await expect(page.getByRole("heading", { name: "Diamonds" })).toBeVisible();
  });

  test("mobile menu exposes jewellery destinations and closes after a primary link", async ({
    page,
  }) => {
    // Guards against responsive navigation being inaccessible when desktop links are replaced by the menu.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");

    const menu = page.getByRole("button", { name: "menu" });
    await expect(menu).toBeVisible();
    await menu.click();
    await expect(menu).toHaveAttribute("aria-expanded", "true");
    const navigation = page.getByRole("navigation", {
      name: "Main navigation",
    });
    await navigation.getByRole("button", { name: /JEWELLERY/ }).click();
    await expect(
      navigation.getByRole("link", { name: "Engagement rings" }),
    ).toBeVisible();
    await expect(
      navigation.getByRole("link", { name: "DIAMONDS", exact: true }),
    ).toBeVisible();

    await navigation.getByRole("link", { name: "CONTACT" }).click();
    await expect(page).toHaveURL(/\/contact$/);
    await expect(menu).toHaveAttribute("aria-expanded", "false");
  });
});
