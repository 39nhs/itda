import { describe, expect, it } from "vitest";
import {
  kstInputToIso,
  parseCloneForm,
  parseProgramForm,
  programToFormValues,
  splitList,
  toKstLocalInput,
} from "@/lib/staff-ops/program-form";
import {
  formatSettingValue,
  parseNumber,
  formatHolidays,
  parseSettingInput,
  settingKind,
} from "@/lib/staff-ops/settings";

function form(entries: Record<string, string | string[]>): FormData {
  const fd = new FormData();
  for (const [k, v] of Object.entries(entries)) {
    for (const x of Array.isArray(v) ? v : [v]) fd.append(k, x);
  }
  return fd;
}

const base = {
  type: "internship",
  title: "가상 인턴십",
  selection_type: "selective",
  capacity: "30",
  apply_opens_at: "2027-01-12T10:00",
  apply_closes_at: "2027-01-19T18:00",
};

describe("프로그램 폼 (parseProgramForm)", () => {
  it("KST 입력을 UTC로 바꾸고 빈 칸은 null, 자격 조건은 채운 것만", () => {
    const r = parseProgramForm(
      form({
        ...base,
        waitlist_limit: "",
        job_tags: ["marketing", "it", "nope"],
        elig_grad_years: "2026, 2025, 2026",
        elig_grad_within_months: "24",
        elig_depts: "경영학과,\n회계학과",
        elig_degrees: ["bachelor", "x"],
      }),
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data).toMatchObject({
      type: "internship",
      capacity: 30,
      waitlist_limit: null,
      apply_opens_at: "2027-01-12T01:00:00.000Z",
      apply_closes_at: "2027-01-19T09:00:00.000Z",
      wish_opens_at: null,
      job_tags: ["marketing", "it"],
      eligibility: {
        grad_years: [2025, 2026],
        grad_within_months: 24,
        depts: ["경영학과", "회계학과"],
        degrees: ["bachelor"],
      },
    });
    expect(r.data).not.toHaveProperty("id");
    expect(r.data).not.toHaveProperty("confirm_hours");
  });

  it("빈 자격 조건은 {}", () => {
    const r = parseProgramForm(form(base));
    expect(r.ok && r.data.eligibility).toEqual({});
  });

  it("필수값·숫자·시각 순서를 검사한다", () => {
    const r = parseProgramForm(
      form({
        type: "nope",
        title: "",
        selection_type: "",
        capacity: "0",
        waitlist_limit: "-1",
        confirm_hours: "abc",
        apply_opens_at: "2027-01-19T10:00",
        apply_closes_at: "2027-01-12T10:00",
        wish_opens_at: "2027-01-20T10:00",
        starts_at: "2027-02-10T10:00",
        ends_at: "2027-02-01T10:00",
        elig_grad_years: "25",
      }),
    );
    expect(r).toEqual({
      ok: false,
      errors: {
        type: "required",
        title: "required",
        selection_type: "required",
        capacity: "invalid_number",
        waitlist_limit: "invalid_number",
        confirm_hours: "invalid_number",
        apply_closes_at: "order",
        wish_opens_at: "order",
        ends_at: "order",
        elig_grad_years: "invalid",
      },
    });
  });

  it("없는 날짜는 invalid_datetime, 신청 시각이 비면 required", () => {
    const r = parseProgramForm(
      form({
        ...base,
        apply_opens_at: "2027-02-30T10:00",
        apply_closes_at: "",
      }),
    );
    expect(r.ok ? null : r.errors).toEqual({
      apply_opens_at: "invalid_datetime",
      apply_closes_at: "required",
    });
  });

  it("수정이면 id를 넣는다 (uuid가 아니면 거절)", () => {
    const id = "11111111-2222-4333-8444-555555555555";
    const r = parseProgramForm(form({ ...base, id, confirm_hours: "24" }));
    expect(r.ok && r.data.id).toBe(id);
    expect(r.ok && r.data.confirm_hours).toBe(24);
    expect(parseProgramForm(form({ ...base, id: "x" })).ok).toBe(false);
  });

  it("행 → 폼 기본값 → 다시 읽으면 같은 값 (왕복)", () => {
    const row = {
      id: "11111111-2222-4333-8444-555555555555",
      type: "camp",
      title: "가상 캠프",
      org_name: null,
      description: null,
      location: "본관",
      region: "online",
      employment_type: null,
      job_tags: ["design"],
      selection_type: "first_come",
      capacity: 20,
      waitlist_limit: 5,
      confirm_hours: 48,
      wish_opens_at: null,
      apply_opens_at: "2027-01-12T01:00:00.000Z",
      apply_closes_at: "2027-01-19T09:00:00.000Z",
      cancel_deadline: null,
      starts_at: "2027-02-01T00:00:00.000Z",
      ends_at: null,
      eligibility: { grad_years: [2026], degrees: ["master"] },
    };
    const v = programToFormValues(row);
    expect(v.apply_opens_at).toBe("2027-01-12T10:00");
    const fd = form({
      ...v,
      job_tags: v.job_tags_list.split(","),
      elig_degrees: v.elig_degrees_list.split(","),
    });
    const r = parseProgramForm(fd);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data).toMatchObject({
      id: row.id,
      location: "본관",
      region: "online",
      capacity: 20,
      waitlist_limit: 5,
      apply_opens_at: row.apply_opens_at,
      starts_at: row.starts_at,
      job_tags: ["design"],
      eligibility: { grad_years: [2026], degrees: ["master"] },
    });
  });

  it("복제 폼: 채운 날짜와 새 제목만", () => {
    const r = parseCloneForm(
      form({
        title: "",
        apply_opens_at: "2027-07-01T10:00",
        apply_closes_at: "2027-07-08T18:00",
        starts_at: "",
      }),
    );
    expect(r).toEqual({
      ok: true,
      data: {
        apply_opens_at: "2027-07-01T01:00:00.000Z",
        apply_closes_at: "2027-07-08T09:00:00.000Z",
      },
    });
    expect(parseCloneForm(form({})).ok).toBe(false);
  });

  it("도우미", () => {
    expect(splitList(" a, b ,,a\nc")).toEqual(["a", "b", "c"]);
    expect(kstInputToIso("")).toBeNull();
    expect(kstInputToIso("bad")).toBeUndefined();
    expect(toKstLocalInput("2026-12-31T15:30:00Z")).toBe("2027-01-01T00:30");
    expect(toKstLocalInput(null)).toBe("");
  });
});

describe("규칙 설정값 편집", () => {
  it("값 모양으로 입력칸 종류를 고른다", () => {
    expect(settingKind(48)).toBe("number");
    expect(settingKind("approval")).toBe("string");
    expect(settingKind([7, 21])).toBe("number_array");
    expect(settingKind({ caution: 3, urgent: 6 })).toBe("number_object");
    expect(settingKind([])).toBe("json");
    expect(settingKind(["a"])).toBe("json");
    expect(settingKind({ start: "22:00" })).toBe("json");
  });

  it("숫자: 빈 칸·글자·음수를 막는다", () => {
    expect(parseSettingInput(48, form({ value: "24" }))).toEqual({
      ok: true,
      value: 24,
    });
    expect(parseSettingInput(48, form({ value: "1.5" }))).toEqual({
      ok: true,
      value: 1.5,
    });
    expect(parseSettingInput(48, form({ value: "" }))).toEqual({
      ok: false,
      error: "required",
    });
    expect(parseSettingInput(48, form({ value: "열" }))).toEqual({
      ok: false,
      error: "not_number",
    });
    expect(parseSettingInput(48, form({ value: "-1" }))).toEqual({
      ok: false,
      error: "negative",
    });
  });

  it("숫자 목록과 숫자 묶음 (묶음 안 음수는 감점 항목이라 허용)", () => {
    expect(parseSettingInput([7, 21], form({ value: "7, 14, 28" }))).toEqual({
      ok: true,
      value: [7, 14, 28],
    });
    expect(parseSettingInput([7, 21], form({ value: "7, x" }))).toEqual({
      ok: false,
      error: "not_number",
    });
    expect(
      parseSettingInput(
        { a: 1, penalty: -10 },
        form({ "v.a": "2", "v.penalty": "-5" }),
      ),
    ).toEqual({ ok: true, value: { a: 2, penalty: -5 } });
    expect(parseSettingInput({ a: 1 }, form({ "v.a": "" }))).toEqual({
      ok: false,
      error: "required",
      field: "a",
    });
  });

  it("휴무일: 한 줄에 하루, 날짜순으로 정리하고 없는 날짜는 막는다", () => {
    const key = "calendar.holidays";
    const parse = (value: string) =>
      parseSettingInput([], form({ value }), key);
    expect(settingKind([], key)).toBe("holidays");
    const parsed = parse(
      "2027-03-01 삼일절\r\n\n 2027-01-01  신정 \n2027-05-01",
    );
    expect(parsed).toEqual({
      ok: true,
      value: [
        { date: "2027-01-01", name: "신정" },
        { date: "2027-03-01", name: "삼일절" },
        { date: "2027-05-01", name: "" },
      ],
    });
    if (parsed.ok)
      expect(formatHolidays(parsed.value)).toBe(
        "2027-01-01 신정\n2027-03-01 삼일절\n2027-05-01",
      );
    expect(parse("")).toEqual({ ok: true, value: [] });
    expect(parse("2027-02-30 없는 날")).toEqual({
      ok: false,
      error: "invalid_date",
      field: "2027-02-30 없는 날",
    });
    expect(parse("신정 2027-01-01")).toMatchObject({ error: "invalid_date" });
    const many = Array.from({ length: 201 }, (_, i) =>
      new Date(Date.UTC(2027, 0, 1 + i)).toISOString().slice(0, 10),
    ).join("\n");
    expect(parse(many)).toEqual({ ok: false, error: "too_many" });
  });

  it("JSON: 형식과 모양(종류·키)을 맞춘다", () => {
    const quiet = { start: "22:00", end: "08:00", tz: "Asia/Seoul" };
    expect(
      parseSettingInput(
        quiet,
        form({ value: '{"start":"23:00","end":"07:00","tz":"Asia/Seoul"}' }),
      ),
    ).toEqual({
      ok: true,
      value: { start: "23:00", end: "07:00", tz: "Asia/Seoul" },
    });
    expect(parseSettingInput(quiet, form({ value: "{" }))).toEqual({
      ok: false,
      error: "invalid_json",
    });
    expect(
      parseSettingInput(quiet, form({ value: '{"start":"23:00"}' })),
    ).toEqual({
      ok: false,
      error: "type_mismatch",
    });
    expect(parseSettingInput([], form({ value: '["자해"]' }))).toEqual({
      ok: true,
      value: ["자해"],
    });
    expect(parseSettingInput([], form({ value: '"x"' }))).toEqual({
      ok: false,
      error: "type_mismatch",
    });
  });

  it("표시·숫자 읽기", () => {
    expect(formatSettingValue([12, 2])).toBe("12, 2");
    expect(formatSettingValue({ a: 1 })).toBe('{"a":1}');
    expect(parseNumber(" 3 ")).toBe(3);
    expect(parseNumber("1e3")).toBeNull();
  });
});
