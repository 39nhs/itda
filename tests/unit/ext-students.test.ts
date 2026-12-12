import { describe, expect, it } from "vitest";
import {
  parsePreGraduateStatus,
  showPreGraduateCard,
  studentFirstContacts,
} from "@/lib/students";
import { parseRosterCsv } from "@/lib/staff-ops/roster";
import { renderEmail } from "@/lib/notify/templates";
import { findBannedTerms } from "@/lib/i18n";

/** X3 재학생 연계 순수 함수 (가상 데이터) */

describe("my_pre_graduate_status 결과 읽기", () => {
  it("값을 옮기고 모르는 값은 비운다", () => {
    const s = parsePreGraduateStatus({
      enabled: true,
      pre_graduate: true,
      status: "pre_graduate",
      grad_date: "2027-02-20",
      career_check_open: false,
      career_check_opens_on: "2027-01-20",
      outcome: "maybe",
      counseling_center: { name: "교내 학생상담센터", phone: null },
    });
    expect(s).toEqual({
      enabled: true,
      preGraduate: true,
      status: "pre_graduate",
      gradDate: "2027-02-20",
      careerCheckOpen: false,
      careerCheckOpensOn: "2027-01-20",
      outcome: null,
      center: { name: "교내 학생상담센터", phone: null, url: null },
    });
    expect(showPreGraduateCard(s)).toBe(true);
    expect(showPreGraduateCard({ ...s, enabled: false })).toBe(false);
    expect(parsePreGraduateStatus(null).preGraduate).toBe(false);
  });
});

describe("재학생 기간 도움 연락처", () => {
  const contacts = [
    { name: "자살예방상담전화", phone: "109" },
    { name: "정신건강위기상담전화", phone: "1577-0199" },
    { name: "교내 학생상담센터", phone: null },
  ];

  it("교내 학생상담센터를 맨 앞으로 옮기고 설정 연락처로 채운다", () => {
    const out = studentFirstContacts(
      contacts,
      { name: "교내 학생상담센터", phone: "053-000-0000", url: null },
      "교내 학생상담센터",
    );
    expect(out.map((c) => c.name)).toEqual([
      "교내 학생상담센터",
      "자살예방상담전화",
      "정신건강위기상담전화",
    ]);
    expect(out[0].phone).toBe("053-000-0000");
  });

  it("목록에 없으면 새로 넣는다", () => {
    const out = studentFirstContacts(
      contacts.slice(0, 2),
      null,
      "교내 학생상담센터",
    );
    expect(out).toHaveLength(3);
    expect(out[0]).toEqual({ name: "교내 학생상담센터", phone: null });
  });
});

describe("명단 CSV 구분 칸", () => {
  const head = "학번,이름,생년월일,학과,졸업일";
  it("구분 칸이 있으면 행마다 넣는다", () => {
    const r = parseRosterCsv(
      `${head},구분\nS1,가상,2003.5.6,가상학과,2027.2.20,재학생\nS2,가상,2003.5.6,가상학과,2027.2.20,\n`,
    );
    expect(r.ok && r.rows.map((x) => x.roster_kind)).toEqual(["재학생", ""]);
  });
  it("없으면 넣지 않는다 (예전 파일 그대로)", () => {
    const r = parseRosterCsv(`${head}\nS1,가상,2003.5.6,가상학과,2027.2.20\n`);
    expect(r.ok && "roster_kind" in r.rows[0]).toBe(false);
  });
});

describe("재학생 메일", () => {
  const APP = "https://itda.example.test";
  it("환영 메일은 추천 프로그램 3개까지, 금지어 없음", () => {
    const e = renderEmail(
      "graduate_welcome",
      {
        programs: [
          { title: "가상 교육" },
          { title: "가상 캠프" },
          { title: "가상 인턴십" },
          { title: "넷째" },
        ],
      },
      { appUrl: APP, recipientName: "테스트" },
    );
    expect(e.usedDefault).toBe(false);
    expect(e.text).toContain("· 가상 인턴십");
    expect(e.text).not.toContain("넷째");
    expect(findBannedTerms(`${e.subject}\n${e.text}`, "graduate")).toEqual([]);
  });
  it("진로 확인 요청은 학위수여일과 진로 확인 화면 링크", () => {
    const e = renderEmail(
      "pre_graduate_career_check",
      { grad_date: "2027-02-20" },
      { appUrl: APP },
    );
    expect(e.text).toContain("2027년 2월 20일");
    expect(e.text).toContain(`${APP}/career-check`);
  });
});
