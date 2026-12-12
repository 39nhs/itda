import { expect, test } from "@playwright/test";

// 계획서 CI/CD 6단계 핵심 시나리오 1: 가입 → 체크인
// 설계서: 사용자 여정 > 온보딩(1~7단계), 3분 체크인 문항, API register_graduate·save_checkin_draft·submit_checkin
// 준비물: 시드 명단에 있고 아직 가입하지 않은 가상 졸업생 1명 (실제 개인정보 금지)
// 화면과 시드가 생기면 test.fixme를 test로 바꾸고 선택자를 실제 화면에 맞춘다.

test.describe("가입 → 체크인", () => {
  test.fixme("명단에 있는 졸업생이 가입하고 첫 체크인을 마친다", async ({
    page,
  }) => {
    await test.step("초대 링크로 들어와 본인 확인(학번 + 생년월일 6자리)", async () => {
      await page.goto("/");
      // TODO: 초대 링크 경로, 학번·생년월일 입력, 이메일 인증 코드(로컬 메일함) 처리
    });

    await test.step("필수 동의만 켜고 다음으로 넘어간다", async () => {
      // 선택 동의는 꺼도 진행돼야 한다
    });

    await test.step("연락 선호 기본값(월 1회 메일)으로 저장", async () => {});

    await test.step("5문항 체크인: 3번 문항에서 나갔다 들어와도 이어서 진행(checkin_drafts)", async () => {});

    await test.step("체크인 완료 후 첫 추천 3개(또는 상담 예약 버튼)가 보인다", async () => {
      await expect(page.getByRole("main")).toBeVisible();
    });

    await test.step("졸업생 화면에 금지어(위험도, 미취업자)가 없다", async () => {
      await expect(page.getByText(/위험도|미취업자/)).toHaveCount(0);
    });
  });
});
