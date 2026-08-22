import { defineConfig } from "@playwright/test";
import { execFileSync } from "node:child_process";

const chromiumExecutable = execFileSync("which", ["chromium"], {
  encoding: "utf8",
}).trim();

export default defineConfig({
  testDir: "./e2e",
  timeout: 30_000,
  use: {
    baseURL: "http://127.0.0.1:5001",
    headless: true,
    launchOptions: {
      executablePath: chromiumExecutable,
    },
  },
  webServer: {
    command: "npm run dev:client -- --host 127.0.0.1 --port 5001",
    url: "http://127.0.0.1:5001/amount-tooltip-test.html",
    reuseExistingServer: false,
    timeout: 120_000,
  },
});