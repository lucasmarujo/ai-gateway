import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./tests",
  use: { ...devices["Desktop Chrome"], baseURL: "http://localhost:3180" },
  webServer: { command: "npm run dev -- --port 3180", url: "http://localhost:3180", timeout: 90_000 },
});
