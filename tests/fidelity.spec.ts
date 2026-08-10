import { expect, test } from "@playwright/test";

const viewports = [
  { name: "desktop", width: 1440, height: 1000, headerHeight: 72 },
  { name: "tablet", width: 768, height: 1024, headerHeight: 72 },
  { name: "mobile", width: 390, height: 844, headerHeight: 64 },
];

for (const viewport of viewports) {
  test(`${viewport.name} header remains fixed during slow, fast, and reversed scrolling`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await page.goto("/");
    const header = page.locator(".site-header");

    for (const delta of [15, 15, 45, 150, 600, -45, -300, 1200]) {
      await page.mouse.wheel(0, delta);
      await page.waitForTimeout(delta === 15 ? 100 : 16);
      const box = await header.boundingBox();
      expect(box?.y).toBeCloseTo(0, 0);
      expect(box?.height).toBeCloseTo(viewport.headerHeight, 0);
    }
  });
}

test("wheel input is eased instead of applied as an instantaneous native jump", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/");
  await page.mouse.wheel(0, 1000);
  await page.waitForTimeout(16);
  const firstPosition = await page.evaluate(() => scrollY);
  expect(firstPosition).toBeGreaterThan(0);
  expect(firstPosition).toBeLessThan(1000);
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(990);
});

test("mobile menu is a full viewport overlay with a separately toggled jewellery submenu", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const menu = page.getByRole("button", { name: "menu" });
  const navigation = page.getByRole("navigation", { name: "Main navigation" });
  const rings = navigation.getByRole("link", { name: "Engagement rings" });

  await menu.click();
  await expect(navigation).toHaveAttribute("aria-hidden", "false");
  await expect(rings).toBeHidden();
  const rect = await navigation.boundingBox();
  expect(rect?.width).toBeCloseTo(390, 0);
  expect(rect?.height).toBeGreaterThanOrEqual(780);

  await navigation.getByRole("button", { name: /JEWELLERY/ }).click();
  await expect(rings).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveAttribute("aria-expanded", "false");
  await expect(menu).toBeFocused();
});

test("mobile diamond filter controls expand from the collapsed source-style row", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/diamonds");
  const toggle = page.getByRole("button", { name: "SORT & FILTER" });
  const minimumCarat = page.getByLabel("Minimum carat");
  await expect(toggle).toBeVisible();
  await expect(minimumCarat).toBeHidden();
  await toggle.click();
  await page.getByText("CARAT", { exact: true }).click();
  await expect(minimumCarat).toBeVisible();
});
