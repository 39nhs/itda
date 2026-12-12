import { expect, test } from "@playwright/test";

// 계획서 CI/CD 6단계 핵심 시나리오 3: 상담사 선발 → 결과 발표
// 설계서: 선발 점수(선발형), 선발·결과 예외, API run_selection·adjust_selection·publish_results
// 준비물: 신청 마감된 선발형 프로그램 1개와 신청자들(시드), 데모 상담사 계정.

test.describe("상담사 선발 → 결과 발표", () => {
  test.fixme("상담사가 선발 초안을 조정하고 결과를 발표한다", async ({
    page,
  }) => {
    await test.step("상담사로 로그인해 대시보드를 연다", async () => {
      await page.goto("/");
      // TODO: 상담사 로그인, (staff) 대시보드 경로
    });

    await test.step("선발형 프로그램에서 선발을 실행하면 선발·대기·탈락 초안이 나온다", async () => {});

    await test.step("사유 없이 조정하면 막히고, 사유를 적으면 조정된다", async () => {});

    await test.step("결과를 발표하면 신청자 상태와 확정 마감 시각이 정해진다", async () => {});

    await test.step("졸업생 화면에서는 본인 점수 구성만 보이고 다른 사람 명단은 보이지 않는다", async () => {
      await expect(page.getByRole("main")).toBeVisible();
    });
  });
});
