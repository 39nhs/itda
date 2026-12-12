import { defineConfig, devices } from "@playwright/test";

/**
 * E2E 설정 (계획서 CI/CD 6단계).
 *
 * - PLAYWRIGHT_BASE_URL: 검사할 주소. CI에서는 Vercel 미리보기·운영 주소를 넣는다.
 *   비우면 http://localhost:3000 을 쓰고 dev 서버를 자동으로 띄운다.
 * - PLAYWRIGHT_WEB_SERVER: "0"이면 주소가 없어도 서버를 띄우지 않는다(이미 띄운 서버 사용).
 *   "start"면 dev 대신 `pnpm start`(빌드 결과물)로 띄운다.
 * - VERCEL_AUTOMATION_BYPASS_SECRET: Vercel 배포 보호를 켠 미리보기에 접근할 때 쓰는 우회 값.
 *
 * 처음 한 번 브라우저 설치: pnpm exec playwright install chromium webkit
 */
const externalBaseURL = process.env.PLAYWRIGHT_BASE_URL;
const baseURL = externalBaseURL || "http://localhost:3000";
const webServerMode = process.env.PLAYWRIGHT_WEB_SERVER;
const startServer = !externalBaseURL && webServerMode !== "0";
const bypassSecret = process.env.VERCEL_AUTOMATION_BYPASS_SECRET;
const isCI = !!process.env.CI;

export default defineConfig({
  testDir: "./tests/e2e",
  testMatch: "**/*.spec.ts",
  fullyParallel: true,
  forbidOnly: isCI,
  retries: isCI ? 2 : 0,
  workers: isCI ? 2 : undefined,
  reporter: isCI ? [["github"], ["html", { open: "never" }]] : [["list"]],
  timeout: 30_000,
  expect: { timeout: 5_000 },
  use: {
    baseURL,
    locale: "ko-KR",
    timezoneId: "Asia/Seoul",
    trace: "on-first-retry",
    screenshot: "only-on-failure",
    extraHTTPHeaders: bypassSecret
      ? {
          "x-vercel-protection-bypass": bypassSecret,
          "x-vercel-set-bypass-cookie": "true",
        }
      : undefined,
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    { name: "webkit", use: { ...devices["Desktop Safari"] } },
    {
      // 계획서: 360px 폭 모바일 화면 포함
      name: "mobile-360",
      use: {
        ...devices["Pixel 5"],
        viewport: { width: 360, height: 780 },
      },
    },
  ],
  webServer: startServer
    ? {
        command: webServerMode === "start" ? "pnpm start" : "pnpm dev",
        url: baseURL,
        reuseExistingServer: !isCI,
        timeout: 120_000,
      }
    : undefined,
});
