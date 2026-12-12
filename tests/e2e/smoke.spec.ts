import { expect, test } from "@playwright/test";

// 배포 직후 스모크 테스트 (계획서 "배포 순서" 2·5단계). `pnpm test:smoke`로 @smoke만 돌린다.
// 계획서의 스모크 범위(로그인, 프로그램 목록, 상담사 대시보드 열기)는 화면이 생기면 여기에 @smoke로 더한다.

test.describe("스모크", { tag: "@smoke" }, () => {
  test("랜딩 페이지가 뜬다", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));

    const response = await page.goto("/");

    expect(response, "응답이 없다").not.toBeNull();
    expect(response!.status(), "HTTP 상태").toBeLessThan(400);
    await expect(page.locator("body")).toBeVisible();
    await expect(page).toHaveTitle(/.+/);
    expect(errors, "브라우저 스크립트 오류").toEqual([]);
  });
});
