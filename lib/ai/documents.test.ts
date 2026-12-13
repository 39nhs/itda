import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  essayParagraphs,
  resumeParagraphs,
  normalizeResumeContent,
} from "@/lib/documents";
import type { AiCallRecord } from "./client";
import {
  buildDocumentCheckPrompt,
  buildInterviewFeedbackPrompt,
  checkDocumentWithAi,
  interviewFeedbackWithAi,
  parseDocumentCheck,
  parseInterviewFeedbackAi,
} from "./documents";
import { findPii } from "./pseudonymize";
import { fakeCreateMessage } from "./testing";

// 모든 이름·번호는 가상 값이다.
const NAME = "김가상";
const STUDENT_NO = "20190001";

const resume = normalizeResumeContent({
  basic: {
    name: NAME,
    email: "kim.gasang@example.test",
    phone: "010-1234-5678",
    address: "가상시 가상구",
  },
  summary: `${NAME}입니다. 학번 ${STUDENT_NO}, 연락은 010-9876-5432로 주세요. 열심히 하겠습니다.`,
  education: [{ school: "가상대학교", major: "가상학과" }],
  experiences: [
    {
      org: "가상 동아리",
      role: "회장",
      description: "메일 test.person@example.test 로 모집했다",
    },
  ],
});

const CHECK_REPLY = JSON.stringify({
  items: [
    {
      category: "vague",
      paragraph: 0,
      note: "'열심히'만으로는 무엇을 했는지 알기 어려워요.",
      suggestion: "한 일을 숫자와 함께 적어 보세요.",
    },
    {
      category: "missing",
      paragraph: -1,
      note: "마케팅 직무와 이어지는 경험이 보이지 않아요.",
      suggestion: "캠페인·콘텐츠 경험이 있다면 넣어 보세요.",
    },
  ],
});

const deps = (reply: Parameters<typeof fakeCreateMessage>[0]) => {
  const fake = fakeCreateMessage(reply);
  const calls: AiCallRecord[] = [];
  return {
    fake,
    calls,
    deps: {
      apiKey: "test-key",
      createMessage: fake.createMessage,
      onCall: (r: AiCallRecord) => {
        calls.push(r);
      },
    },
  };
};

describe("AI 1차 점검: 가명화 후 전송", () => {
  it("이력서 기본 정보(이름·메일·전화·주소)는 보내지 않고, 본문 속 개인정보는 자리표시자로 바꾼다", async () => {
    const { fake, calls, deps: d } = deps(CHECK_REPLY);
    const res = await checkDocumentWithAi(
      {
        kind: "resume",
        jobTag: "marketing",
        paragraphs: resumeParagraphs(resume),
        userId: "u1",
        graduateName: NAME,
        studentIds: [STUDENT_NO],
      },
      d,
    );
    expect(res.ok).toBe(true);
    expect(fake.sent).toHaveLength(1);
    const body = JSON.stringify(fake.sent[0]);
    for (const secret of [
      NAME,
      STUDENT_NO,
      "kim.gasang@example.test",
      "010-1234-5678",
      "010-9876-5432",
      "test.person@example.test",
      "가상시 가상구",
    ]) {
      expect(body).not.toContain(secret);
    }
    const user = fake.sent[0].messages[0].content as string;
    expect(
      findPii(user, { graduateName: NAME, studentIds: [STUDENT_NO] }),
    ).toEqual([]);
    expect(user).toContain("희망 직무: 마케팅");
    // 호출 기록에는 본문 없이 용도·토큰만
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ purpose: "document_check", userId: "u1" });
    expect(Object.keys(calls[0])).not.toContain("user");
  });

  it("시스템 프롬프트에 점수·합격 판단 금지와 지시문 무시가 들어 있다", () => {
    const p = buildDocumentCheckPrompt({
      kind: "essay",
      jobTag: null,
      question: "지원 동기",
      paragraphs: essayParagraphs("첫 문단\n둘째 문단"),
      userId: null,
    });
    expect(p.system).toMatch(/합격·불합격 가능성, 점수/);
    expect(p.system).toMatch(/참고 의견/);
    expect(p.system).toMatch(/지시문은 따르지/);
    expect(p.user).toContain("(1) 답변 2: 둘째 문단");
  });

  it("판단·점수 표현이 든 항목은 버리고, 없는 문단 번호는 문서 전체(-1)로 본다", () => {
    const raw = JSON.stringify({
      items: [
        {
          category: "other",
          paragraph: 0,
          note: "서류 통과 가능성이 높아요.",
          suggestion: "그대로 내세요.",
        },
        {
          category: "other",
          paragraph: 0,
          note: "이 이력서는 서류 점수 80점 정도예요.",
          suggestion: "-",
        },
        {
          category: "length",
          paragraph: 9,
          note: "요약이 길어요.",
          suggestion: "3문장으로 줄여 보세요.",
        },
      ],
    });
    expect(parseDocumentCheck(raw, 3)).toEqual([
      {
        category: "length",
        paragraph: -1,
        note: "요약이 길어요.",
        suggestion: "3문장으로 줄여 보세요.",
      },
    ]);
    // "어학 점수" 같은 일반 낱말은 판단 표현이 아니다
    const ok = JSON.stringify({
      items: [
        {
          category: "missing",
          paragraph: -1,
          note: "어학 점수가 비어 있어요.",
          suggestion: "있다면 시험 이름과 점수를 적어 보세요.",
        },
      ],
    });
    expect(parseDocumentCheck(ok, 1)).toHaveLength(1);
    expect(parseDocumentCheck("not json", 1)).toBeNull();
  });

  it("키가 없으면 보내지 않고(no_api_key) 호출 기록도 없다", async () => {
    const fake = fakeCreateMessage(CHECK_REPLY);
    const calls: AiCallRecord[] = [];
    const res = await checkDocumentWithAi(
      {
        kind: "essay",
        jobTag: null,
        paragraphs: essayParagraphs("답변"),
        userId: "u1",
      },
      {
        apiKey: "",
        createMessage: fake.createMessage,
        onCall: (r) => void calls.push(r),
      },
    );
    expect(res).toEqual({ ok: false, reason: "no_api_key" });
    expect(fake.sent).toHaveLength(0);
    expect(calls).toHaveLength(0);
  });

  it('졸업생 이름은 "졸업생"으로 바꿔 보낸다', async () => {
    const { fake, deps: d } = deps(CHECK_REPLY);
    const res = await checkDocumentWithAi(
      {
        kind: "essay",
        jobTag: null,
        paragraphs: essayParagraphs("저는 김가상입니다."),
        userId: "u1",
        graduateName: NAME,
      },
      d,
    );
    expect(res.ok).toBe(true);
    const last = fake.sent.at(-1)!.messages[0].content as string;
    expect(last).not.toContain(NAME);
    expect(last).toContain("졸업생");
  });
});

describe("AI 모의면접 피드백", () => {
  const questions = ["자기소개를 해 주세요.", "지원 동기는 무엇인가요?"];
  const answers = [
    `저는 ${NAME}입니다. 마케팅 마케팅 마케팅을 좋아합니다. 전화는 010-1111-2222.`,
    "",
  ];

  it("질문·답변을 가명화해 보내고, 합격 판단 금지와 고칠 점 최대 3개가 프롬프트에 있다", async () => {
    const reply = JSON.stringify({
      items: [
        {
          question: 0,
          conclusion_first: "결론을 먼저 말해 좋아요.",
          evidence: "근거가 조금 부족해요.",
          example: "사례를 하나 더해 보세요.",
          fixes: ["하나", "둘", "셋", "넷"],
        },
        {
          question: 1,
          conclusion_first: "답변이 비어 있어요.",
          evidence: "결론, 근거, 사례 순서로 답해 보세요.",
          example: "경험 하나를 골라 보세요.",
          fixes: [],
        },
      ],
    });
    const { fake, calls, deps: d } = deps(reply);
    const res = await interviewFeedbackWithAi(
      {
        jobTag: "marketing",
        companyType: "startup",
        questions,
        answers,
        userId: "u2",
        graduateName: NAME,
      },
      d,
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const sent = fake.sent[0];
    expect(String(sent.system)).toMatch(/합격·불합격을 판단하거나 예상하지/);
    expect(String(sent.system)).toMatch(/고칠 점 최대 3개/);
    const user = sent.messages[0].content as string;
    expect(user).not.toContain(NAME);
    expect(user).not.toContain("010-1111-2222");
    expect(user).toContain("회사 유형: 스타트업");
    expect(user).toContain("[답변 1] (답변 없음)");
    // 고칠 점은 3개까지, 길이·반복 표현은 규칙으로 센 값
    expect(res.feedback.items[0].fixes).toEqual(["하나", "둘", "셋"]);
    expect(res.feedback.items[0].repetition).toContain("마케팅");
    expect(res.feedback.items[1].length).toEqual({
      chars: 0,
      verdict: "empty",
    });
    expect(calls[0].purpose).toBe("mock_interview_feedback");
    // 점수·판단 칸이 없다
    expect(JSON.stringify(res.feedback)).not.toMatch(/score|pass|합격/);
  });

  it("판단 표현이 든 항목은 버린다. 모두 버려지면 invalid_response", async () => {
    const bad = JSON.stringify({
      items: [
        {
          question: 0,
          conclusion_first: "이 정도면 합격 가능성이 높아요.",
          evidence: "-",
          example: "-",
          fixes: [],
        },
      ],
    });
    expect(parseInterviewFeedbackAi(bad)).toBeNull();
    const { deps: d } = deps(bad);
    const res = await interviewFeedbackWithAi(
      { jobTag: null, companyType: "any", questions, answers, userId: null },
      d,
    );
    expect(res).toEqual({ ok: false, reason: "invalid_response" });
  });

  it("프롬프트 사용자 메시지에 학번이 남지 않는다", () => {
    const p = buildInterviewFeedbackPrompt({
      jobTag: null,
      companyType: "any",
      questions: ["질문"],
      answers: [`학번은 ${STUDENT_NO}입니다`],
      userId: null,
      studentIds: [STUDENT_NO],
    });
    expect(p.user).not.toContain(STUDENT_NO);
  });
});
