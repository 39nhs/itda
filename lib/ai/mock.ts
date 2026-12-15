import "server-only";
import type { AiPurpose } from "./client";
import { buildSummaryPrompt } from "./prompts";

/**
 * 목업: 저장해 둔 입력과 똑같을 때만 저장해 둔 결과를 돌려준다. 다른 입력이면 null이고,
 * 호출한 쪽은 AI가 없을 때와 똑같이 처리한다.
 *
 * 지금 결과는 사람이 시연용으로 쓴 예시이지 모델이 만든 것이 아니다. 로컬 27B를 평가한 뒤 그 결과로 바꾼다.
 * 본문은 프롬프트를 만드는 함수로 다시 만들어 비교하므로, 프롬프트 모양이 바뀌어도 예시가 어긋나지 않는다.
 */
export interface MockFixture {
  purpose: AiPurpose;
  /** 가명화한 뒤 모델에 보낼 본문 */
  user: string;
  text: string;
}

/** docs/demo.md 6단계에 붙여넣는 가상 메모 */
export const DEMO_NOTE = [
  "전화 상담. 최근 서류 탈락이 이어져 의욕이 많이 떨어졌다고 함. 하루 생활 리듬은 유지하고 있음.",
  "경영지원·마케팅 쪽 사무직을 원하고 자기소개서 첨삭을 받고 싶어 함. 학생상담센터 안내함.",
  "다음 주 화요일까지 자기소개서 1개를 보내기로 하고, 2주 뒤 다시 통화하기로 함.",
].join("\n");

/** docs/local-ai.md에 적은 가상 자기소개서 */
export const DEMO_ESSAY = {
  question: "지원 동기를 적어 주세요.",
  answer: [
    "저는 어릴 때부터 사람들과 소통하는 것을 좋아했습니다. 그래서 마케팅 직무에 지원하게 되었습니다.",
    "학교에서 축제 홍보를 맡아 열심히 했고 좋은 결과를 얻었습니다.",
    "입사하면 최선을 다해 회사에 도움이 되는 사람이 되겠습니다.",
  ].join("\n"),
};

const SUMMARY_TEXT = JSON.stringify({
  summary: [
    "서류 탈락이 이어져 의욕이 떨어졌지만 하루 생활 리듬은 유지하고 있음",
    "경영지원·마케팅 사무직을 희망하고 자기소개서 첨삭을 원함",
    "다음 주 화요일까지 자기소개서 1개를 보내기로 함",
  ],
  next_actions: [
    "자기소개서를 받으면 첨삭하기",
    "학생상담센터 안내 뒤 이용했는지 확인하기",
    "2주 뒤 전화하기",
  ],
  follow_up_days: 14,
});

const ESSAY_TEXT = JSON.stringify({
  items: [
    {
      category: "vague",
      paragraph: 0,
      note: "'소통하는 것을 좋아했다'가 어떤 경험인지 알기 어려워요.",
      suggestion:
        "소통이 도움이 됐던 장면 하나를 골라 언제, 누구와, 무엇을 했는지 적어 보세요.",
    },
    {
      category: "missing",
      paragraph: 1,
      note: "축제 홍보에서 맡은 일과 결과가 빠져 있어요.",
      suggestion:
        "맡은 채널과 만든 홍보물, 늘어난 참여 인원처럼 확인할 수 있는 결과를 더해 보세요.",
    },
    {
      category: "missing",
      paragraph: 2,
      note: "이 회사에 지원한 이유가 보이지 않아요.",
      suggestion:
        "회사의 제품이나 활동 가운데 관심이 간 것과 내 경험을 한 문장으로 이어 보세요.",
    },
  ],
});

function normalize(text: string): string {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .join("\n");
}

/** 자기소개서 본문은 "문서 종류·희망 직무·문항" 머리말 뒤에 온다. 희망 직무는 사람마다 달라 본문만 비교한다. */
function essayBody(user: string): string {
  const at = user.indexOf("문항: ");
  return at < 0 ? user : user.slice(at);
}

const ESSAY_BODY = [
  `문항: ${DEMO_ESSAY.question}`,
  "[문서]",
  ...DEMO_ESSAY.answer
    .split("\n")
    .map((text, i) => `(${i}) 답변 ${i + 1}: ${text}`),
].join("\n");

export const MOCK_FIXTURES: readonly MockFixture[] = [
  {
    purpose: "note_summary",
    user: buildSummaryPrompt(DEMO_NOTE).user,
    text: SUMMARY_TEXT,
  },
  { purpose: "document_check", user: ESSAY_BODY, text: ESSAY_TEXT },
];

export function findMock(purpose: AiPurpose, user: string): string | null {
  const key = (s: string) =>
    normalize(purpose === "document_check" ? essayBody(s) : s);
  const wanted = key(user);
  return (
    MOCK_FIXTURES.find((f) => f.purpose === purpose && key(f.user) === wanted)
      ?.text ?? null
  );
}
