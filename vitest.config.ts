import { playwright } from "@vitest/browser-playwright";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // happy-dom for logic; `*.browser.test.*` run in real Chrome, because they depend on what only
    // a browser has: its HTML parser, form rules, text selection, clipboard and layout.
    projects: [
      {
        extends: true,
        test: {
          name: "unit",
          environment: "happy-dom",
          include: ["src/__tests__/**/*.test.{ts,tsx}"],
          exclude: ["**/*.browser.test.*"],
        },
      },
      {
        extends: true,
        test: {
          name: "browser",
          include: ["src/__tests__/**/*.browser.test.{ts,tsx}"],
          browser: {
            enabled: true,
            headless: true,
            screenshotFailures: false,
            // The installed Chrome, also on GitHub's runners: nothing to download.
            // Scrollbars take up width on Windows and Linux; headless Chrome hides them by default.
            provider: playwright({
              launchOptions: { channel: "chrome", ignoreDefaultArgs: ["--hide-scrollbars"] },
            }),
            instances: [{ browser: "chromium" }],
          },
        },
      },
    ],
  },
});
