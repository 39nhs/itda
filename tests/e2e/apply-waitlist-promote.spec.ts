import { expect, test } from "@playwright/test";

// 계획서 CI/CD 6단계 핵심 시나리오 2: 신청 → 대기 → 승격
// 설계서: 프로그램 신청(신청 절차, 신청 규칙, 경쟁률 표시), API apply_to_program·cancel_application·promote_waitlist·confirm_selection
// 준비물: 정원이 1인 선착순 프로그램(신청 오픈 상태) 1개, 가입을 마친 가상 졸업생 2명.
// 두 사람을 browser.newContext()로 따로 로그인시킨다. 정원·48시간 같은 숫자는 프로그램 행에서 읽는다.

test.describe("신청 → 대기 → 승격", () => {
  test.fixme("확정자가 취소하면 대기 1번이 승격되고 확정할 수 있다", async ({
    browser,
  }) => {
    const first = await browser.newContext();
    const second = await browser.newContext();
    const a = await first.newPage();
    const b = await second.newPage();

    await test.step("A가 신청하면 즉시 '확정'이 보인다", async () => {
      await a.goto("/");
      // TODO: 로그인, 프로그램 상세로 이동, 신청 버튼
    });

    await test.step("B가 신청하면 '대기 1번'이 보이고 경쟁률 표시가 실시간으로 바뀐다", async () => {
      await b.goto("/");
    });

    await test.step("같은 신청을 두 번 눌러도 신청은 하나다(멱등)", async () => {});

    await test.step("A가 취소하면 B가 승격되고 확정 마감 시각(KST 표기)이 보인다", async () => {
      await expect(b.getByText(/KST|한국 시간/)).toBeVisible();
    });

    await test.step("B가 참여를 확정한다", async () => {});

    await first.close();
    await second.close();
  });
});
