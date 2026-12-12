import { expect, test } from "@playwright/test";

// 배포 스모크(@smoke). deploy.yml이 staging·production 배포 뒤 `pnpm test:smoke`로 돈다.
// 계획서 "배포 순서" 2단계: 로그인, 프로그램 목록, 상담사 대시보드 열기.

test("랜딩 페이지가 뜬다 @smoke", async ({ page }) => {
  const response = await page.goto("/");
  expect(response, "응답이 없다").not.toBeNull();
  expect(response!.status(), "랜딩 페이지 HTTP 상태").toBeLessThan(400);
  await expect(page.locator("body")).toBeVisible();
  await expect(page).toHaveTitle(/.+/);
});

// 아래는 화면이 생기면 채운다. 계정은 staging 시드의 가상 계정(E2E_GRADUATE_EMAIL·E2E_STAFF_EMAIL·E2E_PASSWORD).

test.fixme("졸업생이 로그인할 수 있다 @smoke", async () => {
  // 1. /login에서 E2E_GRADUATE_EMAIL·E2E_PASSWORD로 로그인
  // 2. 졸업생 홈(다음 체크인 날짜가 보이는 화면)으로 이동하는지 확인
});

test.fixme("프로그램 목록이 열린다 @smoke", async () => {
  // 1. 졸업생으로 로그인
  // 2. 프로그램 목록을 열고 프로그램 카드가 1개 이상 보이는지 확인
});

test.fixme("상담사 대시보드가 열린다 @smoke", async () => {
  // 1. E2E_STAFF_EMAIL로 로그인
  // 2. 상담사 대시보드의 KPI 카드 4개와 졸업생 목록이 보이는지 확인
});
