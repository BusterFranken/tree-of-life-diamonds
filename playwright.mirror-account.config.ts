import { defineConfig, devices } from "@playwright/test";

const origin = "http://127.0.0.1:4174";

export default defineConfig({
  testDir: "./tests",
  testMatch: "mirror-account.spec.ts",
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: "list",
  timeout: 10_000,
  expect: { timeout: 2_000 },
  use: {
    actionTimeout: 2_000,
    baseURL: origin,
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: "ACCOUNT_MODE=demo MIRROR_PORT=4174 node scripts/mirror/serve.mjs",
    url: origin,
    reuseExistingServer: false,
    timeout: 30_000,
  },
});
