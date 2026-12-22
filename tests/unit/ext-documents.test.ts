import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  addBusinessDays,
  answerLength,
  buildReviewReply,
  checkEssayRules,
  checkResumeRules,
  commentsByParagraph,
  essayParagraphs,
  isOwnResumePath,
  isValidDueDate,
  kstToday,
  normalizeResumeContent,
  parseInterviewEval,
  parseResumeInput,
  parseSnapshot,
  repeatedExpressions,
  resumeParagraphs,
  snapshotParagraphs,
} from "@/lib/documents";
import { docErrorMessage } from "@/lib/documents/errors";
import { findBannedTerms, t } from "@/lib/i18n";
import { Vars } from "@/lib/notify/templates";
import { EXT_DOCUMENTS_TEMPLATES } from "@/lib/notify/templates-documents";
import { evidenceOwner, evidencePath } from "@/lib/security/evidence";

const UID = "0f0e0d0c-0b0a-4909-8807-060504030201";

describe("이력서 내용", () => {
  it("모양이 틀린 칸만 비우고 나머지는 살린다, 빈 항목은 버린다", () => {
    const c = normalizeResumeContent({
      basic: { name: "가상 이름" },
      summary: 123,
      education: [{ school: "가상대학교" }, { school: "  " }],
    });
    expect(c.basic.name).toBe("가상 이름");
    expect(c.summary).toBe("");
    expect(c.education).toHaveLength(1);
    expect(c.experiences).toEqual([]);
  });

  it("입력 검사: 제목·직무 코드·HTML", () => {
    const content = normalizeResumeContent({});
    expect(parseResumeInput({ title: "", jobTag: "", content })).toEqual({
      ok: false,
      error: "title",
    });
    expect(
      parseResumeInput({ title: "가상", jobTag: "nope", content }),
    ).toEqual({ ok: false, error: "job_tag" });
    expect(
      parseResumeInput({
        title: "가상",
        jobTag: "",
        content: { ...content, summary: "<b>x</b>" },
      }),
    ).toEqual({ ok: false, error: "html" });
    const ok = parseResumeInput({
      title: " 마케팅 ",
      jobTag: "marketing",
      content,
    });
    expect(ok).toMatchObject({
      ok: true,
      data: { title: "마케팅", job_tag: "marketing" },
    });
  });

  it("문단에는 기본 정보(이름·연락처)가 들어가지 않는다", () => {
    const c = normalizeResumeContent({
      basic: {
        name: "가상 이름",
        email: "a@example.test",
        phone: "010-0000-0000",
      },
      summary: "요약 문장",
      experiences: [{ org: "가상 동아리", role: "회장", description: "한 일" }],
      languages: [{ test: "가상 시험", score: "900" }],
    });
    const ps = resumeParagraphs(c);
    expect(ps.map((p) => p.section)).toEqual([
      "summary",
      "experiences",
      "languages",
    ]);
    const all = ps.map((p) => p.text).join("\n");
    expect(all).not.toContain("가상 이름");
    expect(all).not.toContain("a@example.test");
    expect(ps[1].text).toBe("가상 동아리 · 회장\n한 일");
  });

  it("규칙 점검: 빠진 항목, 분량 초과, 모호한 표현", () => {
    const c = normalizeResumeContent({
      summary: "가".repeat(600) + " 열심히",
      experiences: [{ org: "가상", description: "나".repeat(501) }],
    });
    const f = checkResumeRules(c);
    expect(f).toEqual(
      expect.arrayContaining([
        { kind: "missing", field: "contact" },
        { kind: "missing", field: "education" },
        { kind: "missing", field: "certificates" },
        expect.objectContaining({
          kind: "length",
          field: "summary",
          limit: 500,
        }),
        expect.objectContaining({
          kind: "length",
          field: "description",
          paragraph: 1,
        }),
        { kind: "vague", paragraph: 0, phrase: "열심히" },
      ]),
    );
  });
});

describe("자기소개서", () => {
  it("문단은 줄바꿈으로 나누고 빈 줄은 버린다", () => {
    expect(essayParagraphs("첫째\n\n둘째\r\n셋째 ").map((p) => p.text)).toEqual(
      ["첫째", "둘째", "셋째"],
    );
  });

  it("규칙 점검: 비었음, 짧음, 한도 초과", () => {
    expect(checkEssayRules("  ", 2000)).toEqual([
      { kind: "missing", field: "answer" },
    ]);
    expect(checkEssayRules("짧은 답", 2000)[0]).toMatchObject({
      kind: "short",
    });
    expect(checkEssayRules("가".repeat(2001), 2000)[0]).toMatchObject({
      kind: "length",
      limit: 2000,
    });
  });
});

describe("첨삭 회신", () => {
  it("빈 코멘트와 범위 밖 문단은 버리고, 총평은 필수", () => {
    expect(
      buildReviewReply({ summary: " ", comments: [], paragraphCount: 2 }),
    ).toEqual({ ok: false, error: "summary" });
    const r = buildReviewReply({
      summary: " 총평 ",
      comments: [
        { paragraph: 0, comment: " 좋아요 " },
        { paragraph: 1, comment: "" },
        { paragraph: 5, comment: "없는 문단" },
      ],
      paragraphCount: 2,
    });
    expect(r).toEqual({
      ok: true,
      reply: {
        summary: "총평",
        comments: [{ paragraph: 0, comment: "좋아요" }],
      },
    });
    expect(
      buildReviewReply({
        summary: "<i>x</i>",
        comments: [],
        paragraphCount: 1,
      }),
    ).toEqual({ ok: false, error: "html" });
  });

  it("문단별 코멘트 묶기, 사본 읽기", () => {
    const m = commentsByParagraph({
      summary: "s",
      comments: [
        { paragraph: 1, comment: "a" },
        { paragraph: 1, comment: "b" },
      ],
    });
    expect(m.get(1)).toEqual(["a", "b"]);
    const snap = parseSnapshot({
      kind: "essay",
      title: "문항",
      question: "문항",
      answer: "가\n나",
    });
    expect(snap && snapshotParagraphs(snap)).toHaveLength(2);
    expect(parseSnapshot({ kind: "x" })).toBeNull();
  });
});

describe("날짜 (한국 날짜)", () => {
  it("영업일 3일: 금요일 신청 → 다음 수요일", () => {
    expect(addBusinessDays("2026-12-11", 3)).toBe("2026-12-16");
    expect(addBusinessDays("2026-12-14", 3)).toBe("2026-12-17");
  });

  it("휴무일은 영업일로 세지 않는다 (주말과 겹쳐도 한 번만)", () => {
    const holidays = ["2026-12-14", "2026-12-12"];
    expect(addBusinessDays("2026-12-11", 3, holidays)).toBe("2026-12-17");
  });

  it("KST 날짜와 마감일 범위", () => {
    expect(kstToday(new Date("2026-12-13T15:30:00Z"))).toBe("2026-12-14");
    expect(isValidDueDate("2026-12-14", "2026-12-14", 60)).toBe(true);
    expect(isValidDueDate("2026-12-13", "2026-12-14", 60)).toBe(false);
    expect(isValidDueDate("2027-02-13", "2026-12-14", 60)).toBe(false);
    expect(isValidDueDate("not-a-date", "2026-12-14", 60)).toBe(false);
  });
});

describe("모의면접 규칙 분석", () => {
  it("길이 판단과 반복 표현 (조사를 떼고 센다)", () => {
    expect(answerLength("")).toEqual({ chars: 0, verdict: "empty" });
    expect(answerLength("짧음").verdict).toBe("short");
    expect(answerLength("가".repeat(300)).verdict).toBe("ok");
    expect(answerLength("가".repeat(800)).verdict).toBe("long");
    expect(
      repeatedExpressions(
        "마케팅을 좋아합니다. 마케팅은 재밌고 마케팅이 좋아요. 저는 저는 저는",
      ),
    ).toEqual(["마케팅"]);
  });

  it("평가표는 1~5점 세 칸이 모두 있어야 읽는다", () => {
    expect(
      parseInterviewEval({
        attitude: 4,
        content: 3,
        delivery: 5,
        comment: "c",
      }),
    ).toMatchObject({
      attitude: 4,
    });
    expect(
      parseInterviewEval({ attitude: 6, content: 3, delivery: 5 }),
    ).toBeNull();
  });
});

describe("이력서 PDF 경로 (proofs 버킷 <uid>/resumes/<id>.pdf)", () => {
  it("lib/security/evidence 도우미가 resumes 폴더 PDF만 만든다", () => {
    expect(evidencePath(UID, "resumes", "pdf", "abc-1")).toBe(
      `${UID}/resumes/abc-1.pdf`,
    );
    expect(() => evidencePath(UID, "resumes", "jpg", "abc-1")).toThrow(
      "invalid_evidence_path",
    );
    expect(evidenceOwner(`${UID}/resumes/abc-1.pdf`)).toBe(UID);
    expect(evidenceOwner(`${UID}/resumes/abc-1.png`)).toBeNull();
  });

  it("본인 폴더 경로인지", () => {
    expect(isOwnResumePath(UID, `${UID}/resumes/x-1.pdf`)).toBe(true);
    expect(isOwnResumePath(UID, `other/resumes/x-1.pdf`)).toBe(false);
    expect(isOwnResumePath(UID, `${UID}/resumes/../x.pdf`)).toBe(false);
  });
});

describe("오류 문구", () => {
  it("한도 오류는 DETAIL 숫자를 넣고, 모르는 코드는 일반 문구", () => {
    expect(
      docErrorMessage({ message: "daily_limit", details: "5" }, "graduate"),
    ).toContain("5번");
    expect(
      docErrorMessage(
        { message: "invalid_input", details: "due_date" },
        "graduate",
      ),
    ).toBe(t("graduate.documents.errors.due_date"));
    expect(docErrorMessage({ message: "boom" }, "staff")).toBe(
      t("staff.documents.errors.unknown"),
    );
  });
});

describe("메일 템플릿 (lib/notify/templates-documents.ts)", () => {
  const link = (p: string) => `https://app.example.test${p}`;
  it("졸업생 메일에는 금지어가 없고 링크가 하나 있다", () => {
    for (const [type, tpl] of Object.entries(EXT_DOCUMENTS_TEMPLATES)) {
      const out = tpl.render(
        new Vars({
          review_id: "11111111-1111-4111-8111-111111111111",
          doc_type: "essay",
          title: "가상 문항",
          due_date: "2026-12-20",
          dept: "가상학과",
          alert_days: 2,
        }),
        link,
      );
      const text = [out.subject, ...out.lines].join("\n");
      expect(findBannedTerms(text, tpl.audience), type).toEqual([]);
      expect(text).toContain("https://app.example.test/");
      expect(text).not.toMatch(/\{[a-z_]+\}/);
    }
    expect(EXT_DOCUMENTS_TEMPLATES.review_replied.audience).toBe("graduate");
    expect(EXT_DOCUMENTS_TEMPLATES.review_unassigned.audience).toBe("staff");
  });
});
