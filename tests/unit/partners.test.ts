import { describe, expect, it } from "vitest";
import { findBannedTerms, hasMessage } from "@/lib/i18n";
import {
  COMPLETIONS,
  EMPLOYMENT_TYPES,
  POSTING_REGIONS,
  POSTING_STATUSES,
  REJECT_REASONS,
  SELECTION_METHODS,
  applicantStage,
  canChangeDoc,
  canPass,
  choosableSlots,
  daysUntilLock,
  isRejectReason,
  isResultOverdue,
  parsePartnerForm,
  parsePostingForm,
  parseSlotForm,
  ratioText,
  type Applicant,
  type PostingSummary,
} from "@/lib/partners";
import {
  errorField,
  partnerErrorMessage,
  staffPartnerErrorMessage,
} from "@/lib/partners/errors";
import { Vars } from "@/lib/notify/templates";
import {
  PARTNER_TEMPLATES,
  REJECT_REASON_TEXT,
} from "@/lib/notify/templates-partners";

/** 확장 X11 기업·기관 파트너 포털: 순수 함수, 오류 문구, 메일 템플릿 */

const NOW = new Date("2027-01-10T00:00:00Z");
const ID = "00000000-0000-4000-8000-000000000001";

function postingInput(extra: Record<string, string> = {}) {
  return {
    id: ID,
    job_title: "가상 마케팅 인턴",
    headcount: "3",
    employment_type: "intern",
    starts_on: "2027-03-02",
    ends_on: "2027-06-30",
    location: "가상시",
    region: "",
    qualifications: "",
    description: "가상 업무",
    job_tags: "marketing, design, marketing",
    deadline: "2027-02-01T18:00",
    selection_method: "documents_interview",
    ...extra,
  };
}

describe("공고 폼 해석 (parsePostingForm)", () => {
  it("올바른 값: 마감일은 한국 시간 → UTC, 태그는 중복 없이, 빈 칸은 null", () => {
    const r = parsePostingForm(postingInput(), NOW);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.deadline).toBe("2027-02-01T09:00:00.000Z");
    expect(r.data.job_tags).toEqual(["marketing", "design"]);
    expect(r.data.region).toBeNull();
    expect(r.data.qualifications).toBeNull();
    expect(r.data.headcount).toBe(3);
  });

  it.each([
    [{ id: "x" }, "id"],
    [{ job_title: " " }, "job_title"],
    [{ job_title: "<b>x</b>" }, "job_title"],
    [{ headcount: "0" }, "headcount"],
    [{ headcount: "1.5" }, "headcount"],
    [{ employment_type: "part" }, "employment_type"],
    [{ starts_on: "2027-07-01" }, "period"],
    [{ starts_on: "2027/03/01" }, "period"],
    [{ location: "" }, "location"],
    [{ region: "seoul" }, "region"],
    [{ job_tags: "a,b,c,d,e,f" }, "job_tags"],
    [{ deadline: "2027-01-09T09:00" }, "deadline"],
    [{ deadline: "2027-02-30T09:00" }, "deadline"],
    [{ selection_method: "lottery" }, "selection_method"],
  ])("틀린 값 %o → %s 칸 오류", (extra, field) => {
    const r = parsePostingForm(postingInput(extra), NOW);
    expect(r).toEqual({ ok: false, field });
  });
});

describe("면접 시간·협약 기업 폼", () => {
  it("parseSlotForm: 시작(KST)과 길이로 끝 시각을 만든다", () => {
    const r = parseSlotForm(
      {
        starts_at: "2027-01-12T10:00",
        minutes: "30",
        place: "본사",
        capacity: "2",
      },
      NOW,
    );
    expect(r).toEqual({
      ok: true,
      data: {
        starts_at: "2027-01-12T01:00:00.000Z",
        ends_at: "2027-01-12T01:30:00.000Z",
        place: "본사",
        capacity: 2,
      },
    });
    expect(
      parseSlotForm(
        { starts_at: "2027-01-01T10:00", minutes: "30", place: "x" },
        NOW,
      ),
    ).toEqual({ ok: false, field: "starts_at" });
    expect(
      parseSlotForm(
        { starts_at: "2027-01-12T10:00", minutes: "5", place: "x" },
        NOW,
      ),
    ).toEqual({ ok: false, field: "minutes" });
    expect(
      parseSlotForm(
        { starts_at: "2027-01-12T10:00", minutes: "30", place: "" },
        NOW,
      ),
    ).toEqual({ ok: false, field: "place" });
    expect(
      parseSlotForm(
        {
          starts_at: "2027-01-12T10:00",
          minutes: "30",
          place: "x",
          capacity: "21",
        },
        NOW,
      ),
    ).toEqual({ ok: false, field: "capacity" });
  });

  it("parsePartnerForm: 협약 기간 순서와 이름을 본다", () => {
    const ok = parsePartnerForm({
      id: ID,
      name: " 가상 기업 ",
      agreement_starts_on: "2027-01-01",
      agreement_ends_on: "2027-12-31",
      note: "",
    });
    expect(ok).toEqual({
      ok: true,
      data: {
        id: ID,
        name: "가상 기업",
        agreement_starts_on: "2027-01-01",
        agreement_ends_on: "2027-12-31",
        note: null,
      },
    });
    expect(
      parsePartnerForm({
        id: ID,
        name: "x",
        agreement_starts_on: "2027-12-31",
        agreement_ends_on: "2027-01-01",
      }),
    ).toEqual({ ok: false, field: "agreement" });
    expect(
      parsePartnerForm({
        id: ID,
        name: "",
        agreement_starts_on: "2027-01-01",
        agreement_ends_on: "2027-12-31",
      }),
    ).toEqual({ ok: false, field: "name" });
  });
});

const base: Pick<
  Applicant,
  | "status"
  | "doc_result"
  | "interview_requested_at"
  | "interview_confirmed_at"
  | "final_result"
  | "completion"
> = {
  status: "submitted",
  doc_result: null,
  interview_requested_at: null,
  interview_confirmed_at: null,
  final_result: null,
  completion: null,
};

describe("지원자 단계와 가능한 동작", () => {
  it("applicantStage: 서류 → 면접 → 결과 → 종료 보고", () => {
    const m = "documents_interview" as const;
    expect(applicantStage(base, m)).toBe("doc_pending");
    expect(applicantStage({ ...base, doc_result: "fail" }, m)).toBe("doc_fail");
    expect(applicantStage({ ...base, doc_result: "pass" }, m)).toBe(
      "interview_slots",
    );
    expect(
      applicantStage(
        { ...base, doc_result: "pass", interview_requested_at: "x" },
        m,
      ),
    ).toBe("interview_requested");
    expect(
      applicantStage(
        { ...base, doc_result: "pass", interview_confirmed_at: "x" },
        m,
      ),
    ).toBe("result_pending");
    expect(applicantStage({ ...base, doc_result: "pass" }, "documents")).toBe(
      "result_pending",
    );
    expect(applicantStage({ ...base, final_result: "pass" }, m)).toBe(
      "outcome_pending",
    );
    expect(
      applicantStage(
        { ...base, final_result: "pass", completion: "completed" },
        m,
      ),
    ).toBe("done");
    expect(applicantStage({ ...base, final_result: "fail" }, m)).toBe("done");
  });

  it("canPass: 서류 통과 + (면접 공고면) 면접 확정", () => {
    expect(canPass({ ...base, doc_result: "pass" }, "documents")).toBe(true);
    expect(
      canPass({ ...base, doc_result: "pass" }, "documents_interview"),
    ).toBe(false);
    expect(
      canPass(
        { ...base, doc_result: "pass", interview_confirmed_at: "x" },
        "documents_interview",
      ),
    ).toBe(true);
    expect(canPass({ ...base, doc_result: "fail" }, "documents")).toBe(false);
    expect(
      canPass(
        { ...base, doc_result: "pass", final_result: "pass" },
        "documents",
      ),
    ).toBe(false);
  });

  it("canChangeDoc: 결과 전, 면접 확정 전, 접수 상태만", () => {
    expect(canChangeDoc(base)).toBe(true);
    expect(canChangeDoc({ ...base, interview_confirmed_at: "x" })).toBe(false);
    expect(canChangeDoc({ ...base, final_result: "fail" })).toBe(false);
    expect(canChangeDoc({ ...base, status: "cancelled" })).toBe(false);
  });

  it("choosableSlots: 앞으로의 시간 중 자리가 남은 것만", () => {
    const slots = [
      { id: "a", starts_at: "2027-01-09T00:00:00Z", booked: 0, capacity: 1 },
      { id: "b", starts_at: "2027-01-11T00:00:00Z", booked: 1, capacity: 1 },
      { id: "c", starts_at: "2027-01-11T01:00:00Z", booked: 1, capacity: 2 },
    ];
    expect(choosableSlots(slots, NOW).map((s) => s.id)).toEqual(["c"]);
  });
});

describe("기한·잠금 계산", () => {
  it("daysUntilLock: 마지막 로그인(없으면 초대) + 90일까지 남은 날", () => {
    expect(
      daysUntilLock("2027-01-01T00:00:00Z", "2026-01-01T00:00:00Z", NOW, 90),
    ).toBe(81);
    expect(
      daysUntilLock(null, "2026-10-01T00:00:00Z", NOW, 90),
    ).toBeLessThanOrEqual(0);
  });

  it("isResultOverdue: 기한이 지났고 남은 결과가 있을 때만", () => {
    const p = {
      program: {
        id: ID,
        status: "active",
        apply_opens_at: "2026-12-01T00:00:00Z",
        apply_closes_at: "2026-12-20T00:00:00Z",
        closed: true,
        result_due_at: "2027-01-03T00:00:00Z",
      },
      stats: { results_missing: 2 },
    } as unknown as PostingSummary;
    expect(isResultOverdue(p, NOW)).toBe(true);
    expect(
      isResultOverdue(
        { ...p, stats: { ...p.stats!, results_missing: 0 } } as PostingSummary,
        NOW,
      ),
    ).toBe(false);
    expect(
      isResultOverdue({ ...p, program: null } as PostingSummary, NOW),
    ).toBe(false);
  });

  it("ratioText: 소수 둘째 자리까지", () => {
    expect(ratioText(1.3333)).toBe("1.33");
    expect(ratioText(2)).toBe("2");
    expect(ratioText(null)).toBe("0");
  });
});

describe("오류 문구", () => {
  it("코드·DETAIL에 맞는 문구, 모르는 코드는 일반 문구", () => {
    expect(partnerErrorMessage({ message: "contact_hidden" })).toContain(
      "면접",
    );
    expect(
      partnerErrorMessage({
        message: "invalid_state",
        details: "interview_required",
      }),
    ).toContain("면접이 확정된 뒤");
    expect(partnerErrorMessage({ message: "zzz" })).toBe(
      partnerErrorMessage(null),
    );
    expect(
      staffPartnerErrorMessage({ message: "register_too_late", details: "7" }),
    ).toContain("7일");
    expect(
      staffPartnerErrorMessage({
        message: "invalid_input",
        details: "name_taken",
      }),
    ).toContain("같은 이름");
    expect(errorField({ message: "invalid_input", details: "deadline" })).toBe(
      "deadline",
    );
    expect(
      errorField({ message: "forbidden", details: "deadline" }),
    ).toBeNull();
  });
});

describe("코드 값과 문구 키", () => {
  it("모든 코드 값에 화면 문구가 있다", () => {
    for (const s of POSTING_STATUSES)
      expect(hasMessage(`partner.status.${s}`)).toBe(true);
    for (const v of EMPLOYMENT_TYPES)
      expect(hasMessage(`partner.employmentType.${v}`)).toBe(true);
    for (const v of SELECTION_METHODS)
      expect(hasMessage(`partner.selectionMethod.${v}`)).toBe(true);
    for (const v of POSTING_REGIONS)
      expect(hasMessage(`partner.region.${v}`)).toBe(true);
    for (const v of REJECT_REASONS) {
      expect(hasMessage(`partner.rejectReason.${v}`)).toBe(true);
      expect(REJECT_REASON_TEXT[v]).toBeTruthy();
      expect(isRejectReason(v)).toBe(true);
    }
    expect(isRejectReason("free text")).toBe(false);
    expect(COMPLETIONS).toEqual(["completed", "not_completed"]);
  });
});

describe("파트너 메일 템플릿", () => {
  const APP = "https://itda.example.test";
  const link = (p: string) => `${APP}${p}`;
  const sample = {
    program_id: ID,
    program_title: "가상 마케팅 인턴",
    posting_id: ID,
    partner_name: "가상 주식회사",
    job_title: "가상 마케팅 인턴",
    deadline: "2027-02-01T09:00:00Z",
    starts_at: "2027-01-12T01:00:00Z",
    place: "가상 본사 3층",
    apply_closes_at: "2027-01-01T09:00:00Z",
    apply_opens_at: "2027-01-20T00:00:00Z",
    missing: 2,
    due_days: 14,
    name: "담당 가",
    email: "p***@example.test",
    days: 90,
  };

  it.each(Object.entries(PARTNER_TEMPLATES))(
    "%s: 제목·본문이 있고 자리표시자가 남지 않으며 금지어가 없다",
    (_type, def) => {
      for (const payload of [
        sample,
        { ...sample, result: "pass", decision: "approved" },
        {
          ...sample,
          result: "fail",
          reject_reason: "experience",
          decision: "changes_requested",
          reason: "기간을 적어 주세요",
        },
        {},
      ]) {
        const body = def.render(new Vars(payload), link);
        const text = [body.subject, ...body.lines].join("\n");
        expect(body.subject.length).toBeGreaterThan(0);
        expect(text).not.toMatch(/\{[a-z_]+\}|undefined|null/);
        expect(findBannedTerms(text, def.audience)).toEqual([]);
        expect(text).toContain(APP);
      }
    },
  );

  it("졸업생 결과 메일은 고른 이유를 정해진 문구로만 쓴다", () => {
    const body = PARTNER_TEMPLATES.partner_result.render(
      new Vars({ ...sample, result: "fail", reject_reason: "headcount" }),
      link,
    );
    expect(body.lines.join("\n")).toContain(REJECT_REASON_TEXT.headcount);
    const unknown = PARTNER_TEMPLATES.partner_result.render(
      new Vars({ ...sample, result: "fail", reject_reason: "<script>" }),
      link,
    );
    expect(unknown.lines.join("\n")).not.toContain("<script>");
  });
});
