import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { CHECKIN_STAGE, JOB_CATEGORY } from "@/lib/codes";
import { buildFaqItems } from "@/lib/support/faq";
import { hasBriefingInput, writeCounselBriefing } from "./briefing";
import { buildBriefingData } from "./briefing-input";
import type { AiCallRecord } from "./client";
import {
  buildBriefingPrompt,
  buildFaqPrompt,
  buildInterviewPrompt,
  buildTaggingPrompt,
  INTERVIEW_QUESTION_COUNT,
  type BriefingPromptInput,
} from "./ext-prompts";
import {
  reserveErrorCode,
  runReserved,
  type ReservationRpc,
} from "./ext-quota";
import {
  parseBriefing,
  parseFaqAnswer,
  parseInterviewQuestions,
  parseTagSuggestion,
} from "./ext-validate";
import { answerFaqQuestion } from "./faq-assistant";
import {
  pickInterviewJobs,
  writeInterviewQuestions,
} from "./interview-questions";
import { suggestProgramTags } from "./program-tags";
import { findPii } from "./pseudonymize";
import { fakeCreateMessage } from "./testing";

/** 확장 X13 AI 기능 단위 테스트. 이름·번호는 모두 가상 값이다. */

const FAQ = buildFaqItems({
  confirmHours: 48,
  selectiveLimit: 3,
  cancelDays: 3,
  fileMonths: 5,
}).map(({ id, question, answer }) => ({ id, question, answer }));

const NAME = "김가상";
const STUDENT_NO = "20190001";
const PHONE = "010-1234-5678";
const EMAIL = "fake.grad@example.ac.kr";

const deps = (reply: Parameters<typeof fakeCreateMessage>[0]) => {
  const fake = fakeCreateMessage(reply);
  return {
    fake,
    deps: { apiKey: "test-key", createMessage: fake.createMessage },
  };
};

/** 보낸 요청 전체에 남은 개인정보 개수 */
function leaks(
  sent: ReturnType<typeof fakeCreateMessage>["sent"],
  originals: string[],
): number {
  let n = 0;
  for (const params of sent) {
    const body = JSON.stringify(params);
    for (const o of originals) if (body.includes(o)) n += 1;
    n += findPii(body, { graduateName: NAME, studentIds: [STUDENT_NO] }).length;
  }
  return n;
}

const QUESTIONS = Array.from({ length: INTERVIEW_QUESTION_COUNT }, (_, i) => ({
  question: `마케팅 직무에서 해 본 경험 ${i + 1}을 소개해 주세요.`,
  points: ["경험을 구체적으로 말해요", "배운 점을 덧붙여요"],
}));

const BRIEFING_INPUT: BriefingPromptInput = {
  lastCounseling: {
    date: "2026-12-01",
    summary: [`${NAME} 졸업생이 서류 준비 중`, `연락처 ${PHONE}로 확인`],
    nextActions: ["이력서 첨삭 일정 잡기"],
  },
  checkins: [
    {
      date: "2026-12-10",
      status: "구직 중",
      stage: "지원 중",
      jobs: ["마케팅"],
      needs: ["면접 연습"],
    },
  ],
  applications: [
    { date: "2026-12-05", program: "가상 마케팅 캠프", status: "접수" },
  ],
};

// ─────────────── 프롬프트 조립 ───────────────

describe("프롬프트 조립", () => {
  it("브리핑: 지난 상담·체크인·신청 이력 세 묶음을 넣고 판단 금지 규칙을 둔다", () => {
    const p = buildBriefingPrompt(BRIEFING_INPUT);
    expect(p.user).toContain("[지난 상담]");
    expect(p.user).toContain("2026-12-01");
    expect(p.user).toContain("상태 구직 중, 단계 지원 중, 희망 직무 마케팅");
    expect(p.user).toContain("가상 마케팅 캠프 (접수)");
    expect(p.system).toContain("지난 상담 이후 바뀐 점");
    expect(p.system).toContain("합격·불합격");
    const first = buildBriefingPrompt({
      lastCounseling: null,
      checkins: [],
      applications: [],
    });
    expect(first.user).toContain("없음 (첫 상담)");
  });

  it("태깅: 고를 수 있는 코드 목록을 모두 넣는다", () => {
    const p = buildTaggingPrompt({
      title: "가상 데이터 캠프",
      type: "캠프",
      description: "파이썬과 SQL로 데이터를 다루는 5일 과정",
      jobOptions: JOB_CATEGORY.options,
      stageOptions: CHECKIN_STAGE.options,
    });
    for (const o of JOB_CATEGORY.options) expect(p.system).toContain(o.value);
    for (const o of CHECKIN_STAGE.options) expect(p.system).toContain(o.value);
    expect(p.user).toContain("파이썬과 SQL");
  });

  it("면접 질문: 직무·프로그램·설명을 넣고 질문 수와 문구 규칙을 둔다", () => {
    const p = buildInterviewPrompt({
      jobs: ["마케팅", "기획"],
      programTitle: "가상 인턴십",
      programType: "인턴십",
      orgName: null,
      description: "SNS 콘텐츠 운영",
    });
    expect(p.user).toContain("마케팅, 기획");
    expect(p.user).toContain("가상 인턴십 (인턴십)");
    expect(p.system).toContain(`정확히 ${INTERVIEW_QUESTION_COUNT}개`);
    expect(p.system).toContain("미취업");
  });

  it("FAQ: 12문항을 id와 함께 넣고, 목록 밖은 지어내지 않게 한다", () => {
    const p = buildFaqPrompt({ question: "취소는 언제까지?", faq: FAQ });
    expect(FAQ).toHaveLength(12);
    for (const f of FAQ) expect(p.system).toContain(`id: ${f.id}`);
    expect(p.system).toContain("48시간");
    expect(p.system).toContain("지어내지 마세요");
    expect(p.user).toBe("[질문]\n취소는 언제까지?");
  });
});

// ─────────────── 응답 검증 ───────────────

describe("응답 검증", () => {
  it("브리핑: 1~3줄만, 판단 표현·여러 줄은 실패", () => {
    expect(parseBriefing(JSON.stringify({ changes: ["a", "b"] }))).toEqual({
      changes: ["a", "b"],
    });
    expect(parseBriefing('```json\n{"changes":["a"]}\n```')).not.toBeNull();
    expect(parseBriefing(JSON.stringify({ changes: [] }))).toBeNull();
    expect(
      parseBriefing(JSON.stringify({ changes: ["a", "b", "c", "d"] })),
    ).toBeNull();
    expect(
      parseBriefing(JSON.stringify({ changes: ["위험도가 올라갔어요"] })),
    ).toBeNull();
    expect(parseBriefing(JSON.stringify({ changes: ["한\n줄"] }))).toBeNull();
    expect(parseBriefing("바뀐 점: 없음")).toBeNull();
  });

  const allowed = {
    jobs: JOB_CATEGORY.codes,
    stages: CHECKIN_STAGE.codes,
  };

  it("태깅: 목록 코드만, 중복은 줄이고 최대 3개", () => {
    const ok = parseTagSuggestion(
      JSON.stringify({
        job_tags: ["it", "research", "it", "design", "media"],
        target_stages: ["documents"],
        reason: "데이터 분석 실습 과정이에요",
      }),
      allowed,
    );
    expect(ok).toEqual({
      jobTags: ["it", "research", "design"],
      targetStages: ["documents"],
      reason: "데이터 분석 실습 과정이에요",
    });
  });

  it("태깅: 목록 밖 코드가 하나라도 있거나 둘 다 비면 실패", () => {
    expect(
      parseTagSuggestion(
        JSON.stringify({
          job_tags: ["it", "astronaut"],
          target_stages: [],
          reason: "x",
        }),
        allowed,
      ),
    ).toBeNull();
    expect(
      parseTagSuggestion(
        JSON.stringify({ job_tags: [], target_stages: [], reason: "x" }),
        allowed,
      ),
    ).toBeNull();
  });

  it("면접 질문: 정확히 10개, 중복·금지어·자리표시자는 실패", () => {
    expect(
      parseInterviewQuestions(JSON.stringify({ questions: QUESTIONS })),
    ).toHaveLength(10);
    expect(
      parseInterviewQuestions(
        JSON.stringify({ questions: QUESTIONS.slice(0, 9) }),
      ),
    ).toBeNull();
    const dup = [...QUESTIONS.slice(0, 9), QUESTIONS[0]];
    expect(
      parseInterviewQuestions(JSON.stringify({ questions: dup })),
    ).toBeNull();
    for (const bad of [
      "미취업 기간을 어떻게 설명할 건가요?",
      "[전화1]로 연락할 수 있나요?",
      "합격 가능성이 높은 답은?",
    ]) {
      const qs = [{ question: bad, points: ["x"] }, ...QUESTIONS.slice(1)];
      expect(
        parseInterviewQuestions(JSON.stringify({ questions: qs })),
        bad,
      ).toBeNull();
    }
    const noPoints = [{ question: "질문", points: [] }, ...QUESTIONS.slice(1)];
    expect(
      parseInterviewQuestions(JSON.stringify({ questions: noPoints })),
    ).toBeNull();
  });

  it("FAQ: 목록 id를 인용해야 하고, 목록 밖 id·숫자는 실패", () => {
    const answer = (o: object) => parseFaqAnswer(JSON.stringify(o), FAQ);
    expect(
      answer({
        found: true,
        faq_ids: ["selected"],
        answer: "48시간 안에 참여 확정을 눌러 주세요.",
      }),
    ).toEqual({
      found: true,
      faqIds: ["selected"],
      answer: "48시간 안에 참여 확정을 눌러 주세요.",
    });
    // 인용 없음
    expect(
      answer({ found: true, faq_ids: [], answer: "48시간 안에 눌러요." }),
    ).toBeNull();
    // 목록 밖 id
    expect(
      answer({ found: true, faq_ids: ["parking"], answer: "주차는 무료예요." }),
    ).toBeNull();
    // 인용한 FAQ에 없는 숫자 (지어낸 규칙)
    expect(
      answer({
        found: true,
        faq_ids: ["selected"],
        answer: "72시간 안에 참여 확정을 눌러 주세요.",
      }),
    ).toBeNull();
    // 졸업생 화면 금지어
    expect(
      answer({
        found: true,
        faq_ids: ["withdraw"],
        answer: "미취업 기록은 지워져요.",
      }),
    ).toBeNull();
    expect(answer({ found: false, faq_ids: [], answer: "" })).toEqual({
      found: false,
    });
    expect(parseFaqAnswer("모르겠어요", FAQ)).toBeNull();
  });
});

// ─────────────── 기능별 실행·대체 ───────────────

describe("상담 전 브리핑", () => {
  it("성공하면 3줄 이내를 돌려주고 자리표시자를 되돌린다", async () => {
    const { deps: d } = deps(
      JSON.stringify({
        changes: ["졸업생이 [전화1] 번호로 연락을 원함", "마케팅 캠프에 신청"],
      }),
    );
    const r = await writeCounselBriefing(
      {
        ...BRIEFING_INPUT,
        userId: "c1",
        pii: { graduateName: NAME, studentIds: [STUDENT_NO] },
      },
      d,
    );
    expect(r.aiGenerated).toBe(true);
    if (r.aiGenerated) expect(r.changes[0]).toContain(PHONE);
  });

  it("실패하면 changes = null (화면은 타임라인만)", async () => {
    const cases: Array<[Parameters<typeof fakeCreateMessage>[0], string]> = [
      ["형식이 아님", "invalid_response"],
      [() => ({ stop_reason: "refusal" }), "refusal"],
    ];
    for (const [reply, reason] of cases) {
      const { deps: d } = deps(reply);
      const r = await writeCounselBriefing(
        { ...BRIEFING_INPUT, userId: "c1" },
        d,
      );
      expect(r).toEqual({
        changes: null,
        aiGenerated: false,
        fallbackReason: reason,
      });
    }
    const noKey = await writeCounselBriefing(
      { ...BRIEFING_INPUT, userId: "c1" },
      { apiKey: "" },
    );
    expect(noKey.aiGenerated ? null : noKey.fallbackReason).toBe("no_api_key");
  });

  it("보낼 자료가 없으면 부르지 않는다", async () => {
    const { fake, deps: d } = deps("{}");
    const empty = { lastCounseling: null, checkins: [], applications: [] };
    expect(hasBriefingInput(empty)).toBe(false);
    const r = await writeCounselBriefing({ ...empty, userId: "c1" }, d);
    expect(r.aiGenerated ? null : r.fallbackReason).toBe("no_input");
    expect(fake.sent).toHaveLength(0);
  });

  it("가명화: 전송 본문에 개인정보 0건", async () => {
    const { fake, deps: d } = deps(JSON.stringify({ changes: ["a"] }));
    await writeCounselBriefing(
      {
        lastCounseling: {
          date: "2026-12-01",
          summary: [
            `${NAME} 학생 (학번 ${STUDENT_NO}) 연락처 ${PHONE}, 메일 ${EMAIL}`,
          ],
          nextActions: [`${NAME.slice(1)} 씨에게 다시 연락`],
        },
        checkins: [],
        applications: [],
        userId: "c1",
        pii: { graduateName: NAME, studentIds: [STUDENT_NO] },
      },
      d,
    );
    expect(fake.sent).toHaveLength(1);
    expect(
      leaks(fake.sent, [NAME, STUDENT_NO, PHONE, EMAIL, `${NAME.slice(1)} 씨`]),
    ).toBe(0);
  });
});

describe("프로그램 자동 태깅", () => {
  const input = {
    title: "가상 데이터 분석 캠프",
    type: "캠프",
    description: `파이썬과 SQL로 데이터를 다루는 5일 과정이에요. 문의 ${PHONE}, ${EMAIL}`,
    jobOptions: JOB_CATEGORY.options,
    stageOptions: CHECKIN_STAGE.options,
    userId: "admin-1",
  };

  it("제안을 돌려주고 구조화 출력 스키마에 코드 목록을 enum으로 건다", async () => {
    const { fake, deps: d } = deps(
      JSON.stringify({
        job_tags: ["it", "research"],
        target_stages: ["exploring", "documents"],
        reason: "데이터 분석 실습 과정이에요",
      }),
    );
    const r = await suggestProgramTags(input, d);
    expect(r.aiGenerated).toBe(true);
    if (r.aiGenerated) expect(r.suggestion.jobTags).toEqual(["it", "research"]);
    const schema = JSON.stringify(fake.sent[0].output_config?.format);
    expect(schema).toContain('"enum"');
    expect(leaks(fake.sent, [PHONE, EMAIL])).toBe(0);
  });

  it("안내문이 짧으면 부르지 않고, 실패하면 수동 태깅", async () => {
    const { fake, deps: d } = deps("{}");
    const short = await suggestProgramTags(
      { ...input, description: "짧음" },
      d,
    );
    expect(short.aiGenerated ? null : short.fallbackReason).toBe("no_input");
    expect(fake.sent).toHaveLength(0);
    const bad = await suggestProgramTags(input, d);
    expect(bad).toEqual({
      suggestion: null,
      aiGenerated: false,
      fallbackReason: "invalid_response",
    });
  });
});

describe("면접 예상 질문", () => {
  const input = {
    jobs: ["마케팅"],
    programTitle: "가상 마케팅 인턴십",
    programType: "인턴십",
    orgName: "가상회사",
    description: `담당자 ${NAME} (${PHONE}). SNS 콘텐츠 기획과 운영을 배워요.`,
    userId: "grad-1",
    pii: { graduateName: NAME, studentIds: [STUDENT_NO] },
  };

  it("질문 10개와 답변 포인트를 돌려준다", async () => {
    const { deps: d } = deps(JSON.stringify({ questions: QUESTIONS }));
    const r = await writeInterviewQuestions(input, d);
    expect(r.aiGenerated).toBe(true);
    if (r.aiGenerated) {
      expect(r.questions).toHaveLength(10);
      expect(r.questions[0].points.length).toBeGreaterThan(0);
    }
  });

  it("실패하면 질문 없이 끝난다 (설계서 실패 시 '–')", async () => {
    const { deps: d } = deps(
      JSON.stringify({ questions: QUESTIONS.slice(0, 3) }),
    );
    const r = await writeInterviewQuestions(input, d);
    expect(r).toEqual({
      questions: null,
      aiGenerated: false,
      fallbackReason: "invalid_response",
    });
    const timeout = await writeInterviewQuestions(input, {
      apiKey: "k",
      timeoutMs: 5,
      createMessage: () => new Promise(() => {}),
    });
    expect(timeout.aiGenerated ? null : timeout.fallbackReason).toBe("timeout");
  });

  it("가명화: 전송 본문에 개인정보 0건", async () => {
    const { fake, deps: d } = deps(JSON.stringify({ questions: QUESTIONS }));
    await writeInterviewQuestions(input, d);
    expect(leaks(fake.sent, [NAME, PHONE])).toBe(0);
  });

  it("지원 직무: 희망 직무와 프로그램 태그가 겹치는 것을 먼저 쓴다", () => {
    expect(pickInterviewJobs(["marketing", "it"], ["it", "design"])).toEqual([
      "IT·개발",
    ]);
    expect(pickInterviewJobs(["marketing"], ["design"])).toEqual(["디자인"]);
    expect(pickInterviewJobs(["marketing"], [])).toEqual(["마케팅"]);
    expect(pickInterviewJobs([], [])).toEqual([]);
  });
});

describe("자주 묻는 질문 도우미", () => {
  const ask = (question: string) => ({
    question,
    faq: FAQ,
    userId: "grad-1",
    pii: { graduateName: NAME, studentIds: [STUDENT_NO] },
  });

  it("목록에 있는 질문은 근거 FAQ와 함께 답한다", async () => {
    const { deps: d } = deps(
      JSON.stringify({
        found: true,
        faq_ids: ["cancel"],
        answer: "시작 3일 전까지는 자유롭게 취소할 수 있어요.",
      }),
    );
    const r = await answerFaqQuestion(ask("취소는 언제까지 돼요?"), d);
    expect(r.kind).toBe("answer");
    if (r.kind === "answer") {
      expect(r.aiGenerated).toBe(true);
      expect(r.sources.map((s) => s.id)).toEqual(["cancel"]);
      expect(r.sources[0].question).toBe(
        FAQ.find((f) => f.id === "cancel")?.question,
      );
    }
  });

  it("FAQ 밖 질문은 상담 예약 안내 (AI가 목록에 없다고 한 경우)", async () => {
    const { deps: d } = deps(
      JSON.stringify({ found: false, faq_ids: [], answer: "" }),
    );
    const r = await answerFaqQuestion(ask("학교 주차장은 몇 시에 닫나요?"), d);
    expect(r).toEqual({
      kind: "counsel",
      aiGenerated: false,
      reason: "not_in_faq",
    });
  });

  it("FAQ 밖 답을 지어내면(인용 없음·목록 밖 id) 상담 예약 안내", async () => {
    for (const reply of [
      { found: true, faq_ids: [], answer: "주차장은 22시에 닫아요." },
      { found: true, faq_ids: ["parking"], answer: "주차장은 22시에 닫아요." },
      { found: true, faq_ids: ["cancel"], answer: "주차장은 22시에 닫아요." },
    ]) {
      const { deps: d } = deps(JSON.stringify(reply));
      const r = await answerFaqQuestion(ask("주차장은 몇 시에 닫나요?"), d);
      expect(r.kind, JSON.stringify(reply)).toBe("counsel");
    }
  });

  it("AI 장애·키 없음·빈 질문·너무 긴 질문도 상담 예약 안내", async () => {
    const noKey = await answerFaqQuestion(ask("취소는?"), { apiKey: "" });
    expect(noKey).toMatchObject({ kind: "counsel", reason: "no_api_key" });
    const err = await answerFaqQuestion(ask("취소는?"), {
      apiKey: "k",
      createMessage: async () => {
        throw new Error("boom");
      },
    });
    expect(err).toMatchObject({ kind: "counsel", reason: "api_error" });
    const { fake, deps: d } = deps("{}");
    expect(await answerFaqQuestion(ask("  "), d)).toMatchObject({
      reason: "no_input",
    });
    expect(await answerFaqQuestion(ask("가".repeat(201)), d)).toMatchObject({
      reason: "no_input",
    });
    expect(fake.sent).toHaveLength(0);
  });

  it("가명화: 질문 속 이름·학번·연락처가 전송 본문에 0건", async () => {
    const { fake, deps: d } = deps(
      JSON.stringify({ found: false, faq_ids: [], answer: "" }),
    );
    await answerFaqQuestion(
      ask(
        `저는 ${NAME}이고 학번 ${STUDENT_NO}, 전화 ${PHONE}, 메일 ${EMAIL}인데 취소되나요?`,
      ),
      d,
    );
    expect(fake.sent).toHaveLength(1);
    expect(leaks(fake.sent, [NAME, STUDENT_NO, PHONE, EMAIL])).toBe(0);
  });
});

// ─────────────── 하루 한도 (예약 → 호출 → 마무리) ───────────────

function fakeRpc(
  reserve: Awaited<ReturnType<ReservationRpc["reserve"]>> = {
    ok: true,
    callId: "call-1",
    remaining: 4,
  },
) {
  const finished: Array<[string, boolean, number, number]> = [];
  const rpc: ReservationRpc = {
    reserve: async () => reserve,
    finish: async (...args) => {
      finished.push(args);
    },
  };
  return { rpc, finished };
}

const rec = (tokensIn: number, tokensOut: number): AiCallRecord => ({
  userId: "u",
  purpose: "note_summary",
  model: "m",
  tokensIn,
  tokensOut,
  createdAt: new Date(),
  ok: true,
});

describe("하루 한도", () => {
  it("한도를 넘거나 스위치가 꺼지면 AI를 부르지 않는다", async () => {
    for (const code of ["daily_limit", "feature_disabled"] as const) {
      const { rpc, finished } = fakeRpc({ ok: false, code });
      const run = vi.fn();
      const r = await runReserved(rpc, "faq_assistant", run);
      expect(r).toEqual({ ok: false, code });
      expect(run).not.toHaveBeenCalled();
      expect(finished).toEqual([]);
    }
  });

  it("보냈으면 토큰 수를 적고 남은 횟수는 그대로", async () => {
    const { rpc, finished } = fakeRpc();
    const r = await runReserved(rpc, "interview_questions", async (d) => {
      await d.onCall?.(rec(100, 20));
      return "done";
    });
    expect(r).toEqual({ ok: true, result: "done", remaining: 4, sent: true });
    expect(finished).toEqual([["call-1", true, 100, 20]]);
  });

  it("보내지 않았으면(키 없음 등) 잡은 한 번을 돌려받는다", async () => {
    const { rpc, finished } = fakeRpc();
    const r = await runReserved(rpc, "faq_assistant", async () => "fallback");
    expect(r).toMatchObject({ ok: true, remaining: 5, sent: false });
    expect(finished).toEqual([["call-1", false, 0, 0]]);
  });

  it("실제 기능과 이어 붙이면 키가 없을 때 sent = false", async () => {
    const { rpc, finished } = fakeRpc();
    const r = await runReserved(rpc, "faq_assistant", (d) =>
      answerFaqQuestion(
        { question: "취소는?", faq: FAQ, userId: "u" },
        { ...d, apiKey: "" },
      ),
    );
    expect(r.ok && r.result.kind).toBe("counsel");
    expect(finished[0][1]).toBe(false);
  });

  it("기록 실패나 실행 중 예외에도 마무리를 부른다", async () => {
    const { rpc, finished } = fakeRpc();
    await expect(
      runReserved(rpc, "faq_assistant", async () => {
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    expect(finished).toHaveLength(1);
    const broken: ReservationRpc = {
      reserve: rpc.reserve,
      finish: async () => {
        throw new Error("db down");
      },
    };
    await expect(
      runReserved(broken, "faq_assistant", async () => 1),
    ).resolves.toMatchObject({ ok: true, result: 1 });
  });

  it("RPC 오류 메시지에서 코드를 찾는다", () => {
    expect(reserveErrorCode("daily_limit")).toBe("daily_limit");
    expect(reserveErrorCode("P0001: feature_disabled")).toBe(
      "feature_disabled",
    );
    expect(reserveErrorCode("something else")).toBe("unknown");
    expect(reserveErrorCode(undefined)).toBe("unknown");
  });
});

// ─────────────── 브리핑 자료 모으기 ───────────────

describe("브리핑 자료 모으기", () => {
  const rows = {
    lastSession: {
      scheduledAt: "2026-12-01T01:00:00Z",
      aiSummary: {
        summary: ["서류 준비 중"],
        next_actions: ["첨삭 일정"],
        ai_generated: true,
      },
    },
    checkins: [1, 2, 3, 4].map((i) => ({
      id: `c${i}`,
      createdAt: `2026-12-0${i + 1}T00:00:00Z`,
      status: "job_seeking",
      stage: i === 4 ? "interviewing" : null,
      desiredJobs: ["marketing"],
      needs: ["interview_practice"],
    })),
    applications: [
      {
        id: "a-old",
        appliedAt: "2026-11-20T00:00:00Z",
        status: "completed",
        programTitle: "지난 캠프",
      },
      {
        id: "a-new",
        appliedAt: "2026-12-03T06:00:00Z",
        status: "submitted",
        programTitle: "새 인턴십",
      },
    ],
  };

  it("체크인은 최근 3회, 신청은 지난 상담 이후만, 라벨로 바꾼다", () => {
    const d = buildBriefingData(rows);
    expect(d.since).toBe("2026-12-01T01:00:00Z");
    expect(d.lastSummary).toEqual({
      summary: ["서류 준비 중"],
      nextActions: ["첨삭 일정"],
      aiGenerated: true,
    });
    expect(d.prompt.checkins.map((c) => c.date)).toEqual([
      "2026-12-05",
      "2026-12-04",
      "2026-12-03",
    ]);
    expect(d.prompt.checkins[0]).toMatchObject({
      status: "구직 중",
      stage: "면접 진행 중",
      jobs: ["마케팅"],
      needs: ["면접 연습"],
    });
    expect(d.prompt.applications).toEqual([
      { date: "2026-12-03", program: "새 인턴십", status: "접수" },
    ]);
    expect(d.timeline.map((x) => x.key)).toEqual([
      "checkin:c4",
      "checkin:c3",
      "application:a-new",
      "checkin:c2",
    ]);
  });

  it("첫 상담이면 최근 신청을 보여 준다", () => {
    const d = buildBriefingData({ ...rows, lastSession: null });
    expect(d.since).toBeNull();
    expect(d.prompt.lastCounseling).toBeNull();
    expect(d.prompt.applications).toHaveLength(2);
  });
});
