import { defineConfig, devices } from "@playwright/test";

const standalone = process.env.PLAYWRIGHT_STANDALONE === "1";

export default defineConfig({
  testDir: "./tests",
  use: { ...devices["Desktop Chrome"], baseURL: "http://localhost:3180" },
  webServer: {
    command: standalone ? "node .next/standalone/server.js" : "npm run dev -- --port 3180",
    env: standalone ? { HOSTNAME: "127.0.0.1", PORT: "3180" } : undefined,
    url: "http://localhost:3180",
    timeout: 90_000,
  },
});
