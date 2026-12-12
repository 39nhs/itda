import { defineConfig, devices } from "@playwright/test";

// 계획서 "CI/CD 파이프라인" 6단계(E2E)와 배포 스모크.
// - E2E_BASE_URL이 있으면 그 주소(Vercel 미리보기·staging·production)를 검사한다.
// - 없으면 로컬에서 pnpm dev를 띄워 http://localhost:3000을 검사한다.
// - 졸업생 화면은 360px 모바일(크롬·사파리)까지, 상담사·관리자 화면(staff-*.spec.ts)은 PC만 본다.

const baseURL = process.env.E2E_BASE_URL || "http://localhost:3000";
const bypass = process.env.VERCEL_AUTOMATION_BYPASS_SECRET;
const isCI = !!process.env.CI;

// 설계서 "완료 기준": 졸업생 화면은 360px 폭 이상의 모바일에서 확인한다.
const mobile360 = { width: 360, height: 780 };

export default defineConfig({
  testDir: "tests/e2e",
  testMatch: "**/*.spec.ts",
  fullyParallel: true,
  forbidOnly: isCI,
  retries: isCI ? 2 : 0,
  workers: isCI ? 2 : undefined,
  reporter: isCI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL,
    locale: "ko-KR",
    timezoneId: "Asia/Seoul",
    trace: "on-first-retry",
    screenshot: "only-on-failure",
    // Vercel 배포 보호를 켠 미리보기 주소에 들어가기 위한 헤더.
    extraHTTPHeaders: bypass
      ? {
          "x-vercel-protection-bypass": bypass,
          "x-vercel-set-bypass-cookie": "true",
        }
      : undefined,
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    { name: "webkit", use: { ...devices["Desktop Safari"] } },
    {
      name: "mobile-360-chrome",
      use: { ...devices["Pixel 5"], viewport: mobile360 },
      testIgnore: /staff-.*\.spec\.ts/,
    },
    {
      name: "mobile-360-safari",
      use: { ...devices["iPhone 13"], viewport: mobile360 },
      testIgnore: /staff-.*\.spec\.ts/,
    },
  ],
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : {
        command: "pnpm dev",
        url: baseURL,
        reuseExistingServer: !isCI,
        timeout: 120_000,
      },
});
