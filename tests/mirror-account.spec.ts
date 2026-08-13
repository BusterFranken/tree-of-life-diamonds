import { expect, test, type Page } from "@playwright/test";

const ORIGIN = "http://127.0.0.1:4174";
const INTRO =
  "Discover and preserve the documented journeys of the natural diamonds that matter to you.";
const TRACR_ID = "ab12cd34ef56gh78ij90";
const LOCKED_ID = "z9y8x7w6v5u4t3s2r1q0";
const SECRET = "upstream-token-which-must-never-reach-the-browser";

type AccountDiamond = {
  tracrId: string;
  snapshot: Record<string, unknown>;
  mode: "demo" | "live";
  snapshotStatus: "fresh" | "restricted" | "stale";
  snapshotFetchedAt: string;
  createdAt: string;
};

async function abortExternalRequests(page: Page) {
  await page.context().route("**/*", async (route) => {
    if (new URL(route.request().url()).origin === ORIGIN) {
      await route.continue();
    } else {
      await route.abort();
    }
  });
}

async function visitAccount(page: Page) {
  await page.goto("/account", { waitUntil: "domcontentloaded" });
  await page.locator("[data-local-account-page]").waitFor();
}

function labels(page: Page) {
  return page.locator("[data-local-account-nav] [data-account-nav-label]");
}

function loginEmail(page: Page) {
  return page
    .locator("form[data-account-login]")
    .getByLabel("Email address", { exact: true });
}

function diamond(tracrId = TRACR_ID): AccountDiamond {
  return {
    tracrId,
    mode: "demo",
    snapshotStatus: "fresh",
    snapshotFetchedAt: "2026-08-13T12:00:00.000Z",
    createdAt: "2026-08-13T12:00:00.000Z",
    snapshot: {
      tracrId,
      lifecycleState: "polished",
      currentStage: "polished",
      assuranceLevel: "assured",
      unlockStatus: "unlocked",
      provenance: { mine_name: "Example mine", country: "Botswana" },
      rough: { carats: 1.82, colour: "D" },
      polished: { carats: 1.02, shape: "Round", clarity: "VS1" },
      grading: [{ source: "GIA", report_number: "123456" }],
      objectiveVerification: true,
      assets: [{ hash: "certificate.pdf", name: "Certificate" }],
    },
  };
}

async function mockSignedInAccount(page: Page, rows: AccountDiamond[] = []) {
  let diamonds = structuredClone(rows);

  await page.route("**/api/account/session", async (route) => {
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        ok: true,
        authenticated: true,
        mode: "demo",
        user: { id: "demo-user", email: "ada@example.test" },
      }),
    });
  });
  await page.route("**/api/account/diamonds", async (route) => {
    if (route.request().method() === "GET") {
      await route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({ ok: true, mode: "demo", diamonds }),
      });
      return;
    }
    const body = route.request().postDataJSON() as { tracrId?: string };
    const normalized = body.tracrId?.trim().toLowerCase();
    const existing = diamonds.find((row) => row.tracrId === normalized);
    if (existing) {
      await route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({ ok: true, duplicate: true, diamond: existing }),
      });
      return;
    }
    const added = diamond(normalized);
    diamonds = [...diamonds, added];
    await route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify({ ok: true, diamond: added, mode: "demo" }),
    });
  });
  await page.route("**/api/account/diamonds/*/history", async (route) => {
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        ok: true,
        history: [{ occurredAt: "2025-03-04", stage: "POLISHED" }],
      }),
    });
  });
  await page.route("**/api/account/diamonds/*/files/*", async (route) => {
    await route.fulfill({
      status: 302,
      headers: { location: "/certificate.pdf" },
    });
  });
  await page.route("**/api/account/diamonds/*", async (route) => {
    if (route.request().method() !== "DELETE") return route.fallback();
    expect(route.request().headers()["content-type"]).toContain(
      "application/json",
    );
    const id = route.request().url().split("/").at(-1);
    diamonds = diamonds.filter((row) => row.tracrId !== id);
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({ ok: true }),
    });
  });
}

test.beforeEach(async ({ page }) => {
  await abortExternalRequests(page);
});

test("signed-out account preserves the singular source shell and Login navigation at every viewport", async ({
  page,
}) => {
  // Guards against dashboard copy or duplicated account controls displacing the captured account shell, and against narrow-screen horizontal clipping.
  for (const viewport of [
    { width: 1440, height: 768 },
    { width: 768, height: 768 },
    { width: 390, height: 768 },
  ]) {
    await page.setViewportSize(viewport);
    await visitAccount(page);
    await expect(
      page.getByRole("heading", { name: "My Diamonds", exact: true }),
    ).toHaveCount(1);
    await expect(page.getByText(INTRO, { exact: true })).toHaveCount(1);
    await expect(page.locator("form[data-account-login]")).toHaveCount(1);
    await expect(loginEmail(page)).toHaveCount(1);
    expect(await labels(page).count()).toBeGreaterThan(0);
    await expect(labels(page)).toHaveText(
      await labels(page)
        .allTextContents()
        .then((items) => items.map(() => "Login")),
    );
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
      `${viewport.width}px viewport must not horizontally overflow`,
    ).toBe(true);
  }
});

test("the real ACCOUNT_MODE=demo mirror completes the email-free magic-link journey and persists it across refresh", async ({
  page,
}) => {
  // Guards against demo mode being a dead-end, requiring a real inbox, losing its session after navigation, or leaving shared navigation signed out.
  await visitAccount(page);
  await loginEmail(page).fill("demo.user@example.test");
  await page.locator("form[data-account-login]").press("Enter");

  await expect(page.locator("[data-account-collection]")).toBeVisible();
  await expect(labels(page)).toHaveText(
    await labels(page)
      .allTextContents()
      .then((items) => items.map(() => "My Diamonds")),
  );
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator("[data-account-collection]")).toBeVisible();
  await expect(labels(page)).toHaveText(
    await labels(page)
      .allTextContents()
      .then((items) => items.map(() => "My Diamonds")),
  );
});

test("signed-in collection has one add tile and adds a normalized Tracr record through an accessible escape-dismissable dialog", async ({
  page,
}) => {
  // Guards against duplicate add affordances, sending unnormalized identifiers upstream, inaccessible modal behavior, or an invented card instead of the source response.
  await mockSignedInAccount(page);
  await visitAccount(page);

  const grid = page.locator("[data-account-grid]");
  const addTile = grid.getByRole("button", { name: /add another diamond/i });
  await expect(addTile).toHaveCount(1);
  await expect(
    page.getByRole("button", { name: /^add diamond$/i }),
  ).toHaveCount(0);
  await expect(
    page.getByText("Your provenance collection", { exact: true }),
  ).toHaveCount(0);

  await addTile.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("textbox")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(addTile).toBeFocused();

  await addTile.click();
  await dialog.getByRole("textbox").fill(`  ${TRACR_ID.toUpperCase()}  `);
  await expect(dialog).toContainText(/saving.*does not prove ownership/i);
  await dialog.getByRole("button", { name: /add|save/i }).click();

  await expect(grid.getByText(TRACR_ID, { exact: true })).toHaveCount(1);
  const card = grid.getByText(TRACR_ID, { exact: true }).locator("../..");
  await expect(card).toContainText("Example mine");
  await expect(card).toContainText("Botswana");
  await expect(card).toContainText("Round");
  await expect(card).toContainText("GIA");
  await expect(card).toContainText(/verification/i);
  await expect(card.getByRole("button", { name: /history/i })).toBeVisible();
  await card.getByRole("button", { name: /history/i }).click();
  await expect(card).toContainText("POLISHED");
  const file = card.getByRole("link", { name: /certificate/i });
  await expect(file).toHaveAttribute(
    "href",
    `/api/account/diamonds/${TRACR_ID}/files/certificate.pdf`,
  );

  await addTile.click();
  const trappedDialog = page.getByRole("dialog");
  await page.locator("[data-local-account-nav]").focus();
  await page.keyboard.press("Tab");
  expect(
    await trappedDialog.evaluate((node) =>
      node.contains(document.activeElement),
    ),
  ).toBe(true);
  await page.keyboard.press("Escape");

  const requestedHosts = await page.evaluate(() =>
    performance
      .getEntriesByType("resource")
      .map((entry) => new URL(entry.name).hostname),
  );
  expect(requestedHosts).not.toEqual(
    expect.arrayContaining([
      "auth.tracr.com",
      "search.tracr.network",
      "supabase.co",
    ]),
  );
});

test("locked sparse records avoid invented null details and duplicate, removal, and sign-out changes remain safe", async ({
  page,
}) => {
  // Guards against fabricating provenance for locked records, silently re-adding a duplicate, destructive removal without confirmation, or a stale signed-in UI after logout.
  const sparse: AccountDiamond = {
    tracrId: LOCKED_ID,
    mode: "demo",
    snapshotStatus: "restricted",
    snapshotFetchedAt: "2026-08-13T12:00:00.000Z",
    createdAt: "2026-08-13T12:00:00.000Z",
    snapshot: {
      tracrId: LOCKED_ID,
      unlockStatus: "locked",
      grading: [{ source: "GIA" }],
    },
  };
  await mockSignedInAccount(page, [sparse]);
  await page.route("**/api/account/logout", async (route) => {
    expect(route.request().headers()["content-type"]).toContain(
      "application/json",
    );
    await route.fulfill({
      contentType: "application/json",
      body: '{"ok":true}',
    });
  });
  await visitAccount(page);

  const grid = page.locator("[data-account-grid]");
  await expect(grid).toContainText(LOCKED_ID);
  await expect(grid).not.toContainText(/null|undefined|Example mine|Botswana/i);
  await grid.getByRole("button", { name: /add another diamond/i }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("textbox").fill(LOCKED_ID);
  await dialog.getByRole("button", { name: /add|save/i }).click();
  await expect(page.locator("[data-account-status]")).toContainText(
    /already|duplicate|exists/i,
  );

  page.once("dialog", async (confirmation) => {
    expect(confirmation.type()).toBe("confirm");
    await confirmation.accept();
  });
  await grid.getByRole("button", { name: /remove/i }).click();
  await expect(grid.getByText(LOCKED_ID, { exact: true })).toHaveCount(0);
  await page.locator("[data-account-signout]").click();
  await expect(page.locator("form[data-account-login]")).toBeVisible();
  await expect(page.locator("[data-account-card]")).toHaveCount(0);
  expect(await page.locator("body").textContent()).not.toContain(LOCKED_ID);
  await expect(labels(page)).toHaveText(
    await labels(page)
      .allTextContents()
      .then((items) => items.map(() => "Login")),
  );
});

test("a stale diamond-list response cannot repopulate provenance after sign-out", async ({
  page,
}) => {
  // Guards against an in-flight authenticated read writing sensitive card nodes after the session has been cleared.
  let releaseList;
  const pendingList = new Promise<void>((resolve) => {
    releaseList = resolve;
  });
  await page.route("**/api/account/session", async (route) => {
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        ok: true,
        authenticated: true,
        mode: "demo",
        user: { id: "demo-user", email: "ada@example.test" },
      }),
    });
  });
  await page.route("**/api/account/diamonds", async (route) => {
    await pendingList;
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({ ok: true, diamonds: [diamond()] }),
    });
  });
  await page.route("**/api/account/logout", async (route) => {
    await route.fulfill({
      contentType: "application/json",
      body: '{"ok":true}',
    });
  });
  await visitAccount(page);
  await expect(page.locator("[data-account-collection]")).toBeVisible();
  await page.locator("[data-account-signout]").click();
  releaseList!();

  await expect(page.locator("form[data-account-login]")).toBeVisible();
  await expect(page.locator("[data-account-card]")).toHaveCount(0);
  expect(await page.locator("body").textContent()).not.toContain(TRACR_ID);
});

test("an authenticated API 401 purges private cards and returns every shared nav to Login", async ({
  page,
}) => {
  // Guards against an expired session leaving saved provenance readable after a later account request is rejected.
  await mockSignedInAccount(page, [diamond()]);
  await page.route("**/api/account/diamonds/*/history", async (route) => {
    await route.fulfill({
      status: 401,
      contentType: "application/json",
      body: '{"ok":false,"code":"unauthenticated"}',
    });
  });
  await visitAccount(page);
  await expect(page.locator("[data-account-card]")).toHaveCount(1);

  await page.getByRole("button", { name: /history/i }).click();

  await expect(page.locator("form[data-account-login]")).toBeVisible();
  await expect(page.locator("[data-account-card]")).toHaveCount(0);
  expect(await page.locator("body").textContent()).not.toContain(TRACR_ID);
  await expect(labels(page)).toHaveText(
    await labels(page)
      .allTextContents()
      .then((items) => items.map(() => "Login")),
  );
});

test("account API failures use a public status without exposing raw credentials or upstream payloads", async ({
  page,
}) => {
  // Guards against error handlers dumping upstream response bodies or credentials into the page while still leaving the person a safe actionable status.
  await page.route("**/api/account/session", async (route) => {
    await route.fulfill({
      status: 401,
      contentType: "application/json",
      body: '{"ok":false,"code":"unauthenticated"}',
    });
  });
  await page.route("**/api/account/magic-link", async (route) => {
    await route.fulfill({
      status: 503,
      contentType: "application/json",
      body: JSON.stringify({
        ok: false,
        code: "upstream-unavailable",
        detail: SECRET,
      }),
    });
  });
  await visitAccount(page);
  await loginEmail(page).fill("ada@example.test");
  await page.locator("form[data-account-login]").press("Enter");

  const status = page.locator("[data-account-status]");
  await expect(status).toContainText(/try again|unavailable|unable/i);
  await expect(page.locator("body")).not.toContainText(SECRET);
  await expect(page.locator("body")).not.toContainText("upstream-unavailable");
});

test("a signed-in session updates shared navigation away from the account route and refreshes an expired access cookie", async ({
  page,
}) => {
  // Guards against the early account-page return resetting every shared nav to Login and against ignoring a valid refresh cookie.
  let sessions = 0;
  let refreshes = 0;
  await page.route("**/api/account/session", async (route) => {
    sessions += 1;
    if (sessions === 1) {
      await route.fulfill({
        status: 401,
        contentType: "application/json",
        body: '{"ok":false,"code":"unauthenticated"}',
      });
      return;
    }
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        ok: true,
        authenticated: true,
        mode: "demo",
        user: { id: "demo-user", email: "ada@example.test" },
      }),
    });
  });
  await page.route("**/api/account/refresh", async (route) => {
    refreshes += 1;
    expect(route.request().postDataJSON()).toEqual({});
    await route.fulfill({
      contentType: "application/json",
      body: '{"ok":true,"authenticated":true,"mode":"demo"}',
    });
  });
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(labels(page)).toHaveText(
    await labels(page)
      .allTextContents()
      .then((items) => items.map(() => "My Diamonds")),
  );
  expect(refreshes).toBe(1);
  expect(sessions).toBe(2);
});

test("failed logout keeps the signed-in interface and nested normalized details remain readable", async ({
  page,
}) => {
  // Guards against presenting a false logout while cookies remain valid and against collapsing normalized nested data to [object Object].
  const nested = diamond();
  nested.snapshot.provenance = {
    mine: { name: "Nested mine", location: { country: "Namibia" } },
  };
  nested.snapshot.polished = {
    carats: 1.01,
    measurements: { length: 6.5, width: 6.45 },
  };
  await mockSignedInAccount(page, [nested]);
  await page.route("**/api/account/logout", async (route) => {
    await route.fulfill({
      status: 503,
      contentType: "application/json",
      body: '{"ok":false,"code":"service-unavailable"}',
    });
  });
  await visitAccount(page);

  const card = page.locator(`[data-account-card="${TRACR_ID}"]`);
  await expect(card).toContainText("Nested mine");
  await expect(card).toContainText("Namibia");
  await expect(card).toContainText("6.5");
  await expect(card).not.toContainText("[object Object]");
  await page.locator("[data-account-signout]").click();
  await expect(page.locator("[data-account-collection]")).toBeVisible();
  await expect(page.locator("[data-account-status]")).toContainText(
    /unavailable|try again/i,
  );
});
