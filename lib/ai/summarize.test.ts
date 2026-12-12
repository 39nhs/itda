import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type { AiCallRecord } from "./client";
import { findPii } from "./pseudonymize";
import { summarizeNote } from "./summarize";
import { fakeCreateMessage } from "./testing";

const GOOD_SUMMARY = JSON.stringify({
  summary: [
    "졸업생이 마케팅 직무 인턴십 지원을 준비 중이다.",
    "이력서 초안을 [이메일1]로 보내기로 했다.",
  ],
  next_actions: ["이력서 첨삭 일정 잡기", "[전화1]로 다음 주 확인 전화"],
  follow_up_days: 7,
});

// 계획서 E14 / 설계서 "테스트 계획 > AI 가명화": 이름·전화번호·학번이 든 메모 20건.
// 모든 이름과 번호는 가상 값이다.
const SURNAMES = ["김", "이", "박", "최", "정", "강", "조", "윤", "장", "임"];
const GIVEN = [
  "가상",
  "예시",
  "테스",
  "샘플",
  "모의",
  "허구",
  "견본",
  "시험",
  "연습",
  "보기",
];
const PHONE_FORMATS = [
  (a: string, b: string) => `010-${a}-${b}`,
  (a: string, b: string) => `010${a}${b}`,
  (a: string, b: string) => `010 ${a} ${b}`,
  (a: string, b: string) => `010.${a}.${b}`,
  (a: string, b: string) => `+82-10-${a}-${b}`,
];

interface Memo {
  name: string;
  phone: string;
  studentId: string;
  email: string;
  note: string;
}

function makeMemos(): Memo[] {
  return Array.from({ length: 20 }, (_, i) => {
    const name = `${SURNAMES[i % 10]}${GIVEN[(i * 3) % 10]}`;
    const given = name.slice(1);
    const a = String(2000 + i * 37).padStart(4, "0");
    const b = String(5000 + i * 131).padStart(4, "0");
    const phone = PHONE_FORMATS[i % PHONE_FORMATS.length](a, b);
    const studentId =
      i % 2 === 0
        ? `20${String(17 + (i % 6))}${String(100000 + i * 7919).slice(0, 6)}`
        : `${2018 + (i % 5)}${String(1000 + i * 13)}`;
    const email = `student${i}.test@example.ac.kr`;
    const templates = [
      `${name} 졸업생 상담. 학번 ${studentId}. 연락처 ${phone}. 마케팅 직무 희망, 이력서 초안 있음. ${given} 씨는 다음 주 다시 연락 원함.`,
      `[${studentId}] ${name}(${phone}) - 메일 ${email}. 서류 준비 단계, 면접 연습 요청. ${given} 님 컨디션 괜찮다고 함.`,
      `오늘 ${name} 학생과 통화(${phone}). 학번: ${studentId}. 개발 직무 캠프 관심. 메일(${email})로 자료 보내기로 함.`,
      `${given} 씨(${name}, ${studentId}) 방문 상담. 번호 바뀜 → ${phone}. 자소서 피드백 원함.`,
    ];
    return {
      name,
      phone,
      studentId,
      email,
      note: templates[i % templates.length],
    };
  });
}

describe("summarizeNote — 가명화 (메모 20건)", () => {
  const memos = makeMemos();

  it("메모 20건은 모두 이름·전화번호·학번을 담고 있다", () => {
    expect(memos).toHaveLength(20);
    for (const m of memos) {
      expect(m.note).toContain(m.name);
      expect(m.note).toContain(m.phone);
      expect(m.note).toContain(m.studentId);
    }
  });

  it("전송 본문에 개인정보가 0건이다", async () => {
    const fake = fakeCreateMessage(GOOD_SUMMARY);
    let leaks = 0;

    for (const m of memos) {
      const result = await summarizeNote(
        { note: m.note, graduateName: m.name, userId: "counselor-1" },
        { apiKey: "test-key", createMessage: fake.createMessage },
      );
      expect(result.aiGenerated, m.note).toBe(true);
    }

    expect(fake.sent).toHaveLength(20);
    fake.sent.forEach((params, i) => {
      const m = memos[i];
      const body = JSON.stringify(params);
      const given = m.name.slice(1);
      const digits = (s: string) => s.replace(/\D/g, "");
      const originals = [
        m.name,
        `${given} 씨`,
        `${given} 님`,
        m.phone,
        m.studentId,
        m.email,
      ];
      for (const original of originals) {
        if (body.includes(original)) leaks += 1;
      }
      // 구분자를 바꾼 형태로도 남지 않았는지 숫자만 비교한다.
      if (body.replace(/\D/g, "").includes(digits(m.phone).slice(-8)))
        leaks += 1;
      if (body.replace(/\D/g, "").includes(digits(m.studentId))) leaks += 1;
      leaks += findPii(body, {
        graduateName: m.name,
        studentIds: [m.studentId],
      }).length;
    });
    expect(leaks).toBe(0);
  });
});

describe("summarizeNote — 결과", () => {
  it("요약을 검증하고 자리표시자를 원문으로 되돌린다", async () => {
    const fake = fakeCreateMessage(GOOD_SUMMARY);
    const result = await summarizeNote(
      {
        note: "김가상 졸업생, 010-1234-5678, kim@example.com, 인턴십 준비",
        graduateName: "김가상",
        userId: "c1",
      },
      { apiKey: "k", createMessage: fake.createMessage },
    );
    expect(result.aiGenerated).toBe(true);
    if (!result.aiGenerated) return;
    expect(result.summary.summary[1]).toBe(
      "이력서 초안을 kim@example.com로 보내기로 했다.",
    );
    expect(result.summary.next_actions[1]).toBe(
      "010-1234-5678로 다음 주 확인 전화",
    );
    expect(result.summary.follow_up_days).toBe(7);
  });

  it("구조화 출력 형식과 서버 대체 모델 설정을 함께 보낸다", async () => {
    const fake = fakeCreateMessage(GOOD_SUMMARY);
    await summarizeNote(
      { note: "메모", userId: null },
      {
        apiKey: "k",
        model: "claude-sonnet-5-5",
        createMessage: fake.createMessage,
      },
    );
    const params = fake.sent[0];
    expect(params.model).toBe("claude-sonnet-5-5");
    expect(params.output_config?.format?.type).toBe("json_schema");
    expect(params.fallbacks).toBe("default");
    expect(params.system).toContain("합격·불합격");
  });

  it.each([
    ["JSON이 아님", "요약: 잘 됐어요"],
    [
      "요약 4줄",
      JSON.stringify({
        summary: ["a", "b", "c", "d"],
        next_actions: ["x"],
        follow_up_days: 7,
      }),
    ],
    [
      "다음 행동 없음",
      JSON.stringify({ summary: ["a"], next_actions: [], follow_up_days: 7 }),
    ],
    [
      "일수가 정수가 아님",
      JSON.stringify({
        summary: ["a"],
        next_actions: ["x"],
        follow_up_days: 3.5,
      }),
    ],
    [
      "일수 범위 밖",
      JSON.stringify({
        summary: ["a"],
        next_actions: ["x"],
        follow_up_days: 400,
      }),
    ],
    [
      "너무 긴 줄",
      JSON.stringify({
        summary: ["가".repeat(200)],
        next_actions: ["x"],
        follow_up_days: 7,
      }),
    ],
    [
      "합격 판단",
      JSON.stringify({
        summary: ["서류 합격 가능성이 높다"],
        next_actions: ["x"],
        follow_up_days: 7,
      }),
    ],
  ])("형식이 틀리면(%s) 요약 없이 메모만 저장한다", async (_label, reply) => {
    const fake = fakeCreateMessage(reply);
    const result = await summarizeNote(
      { note: "메모", userId: null },
      { apiKey: "k", createMessage: fake.createMessage },
    );
    expect(result).toEqual({
      summary: null,
      aiGenerated: false,
      fallbackReason: "invalid_response",
    });
  });

  it("하루 한도를 넘으면 호출하지 않는다", async () => {
    const fake = fakeCreateMessage(GOOD_SUMMARY);
    const result = await summarizeNote(
      { note: "메모", userId: "c1", quota: { usedToday: 30, limit: 30 } },
      { apiKey: "k", createMessage: fake.createMessage },
    );
    expect(result).toMatchObject({
      summary: null,
      fallbackReason: "daily_limit",
    });
    expect(fake.sent).toHaveLength(0);
  });

  it("호출 기록에는 시각·용도·토큰 수만 남고 본문은 없다", async () => {
    const fake = fakeCreateMessage(GOOD_SUMMARY);
    const records: AiCallRecord[] = [];
    const now = new Date("2026-03-02T01:00:00Z");
    await summarizeNote(
      {
        note: "김가상 졸업생 010-1234-5678 상담",
        graduateName: "김가상",
        userId: "c1",
      },
      {
        apiKey: "k",
        model: "claude-sonnet-5-5",
        createMessage: fake.createMessage,
        onCall: (r) => void records.push(r),
        now: () => now,
      },
    );
    expect(records).toEqual([
      {
        userId: "c1",
        purpose: "note_summary",
        model: "claude-sonnet-5-5",
        tokensIn: 100,
        tokensOut: 20,
        createdAt: now,
        ok: true,
      },
    ]);
    expect(JSON.stringify(records)).not.toMatch(/상담|졸업생|010/);
  });
});
