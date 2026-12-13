import { describe, expect, it } from "vitest";
import {
  DEFAULT_INSTITUTION,
  careerCenterName,
  hasCareerContact,
  institutionFromEnv,
  institutionFromSetting,
  institutionName,
  isMonthDay,
  resolveInstitution,
  safeLogoUrl,
  sortByDepartments,
} from "@/lib/institution";

// 기관 설정 (확장 X13 "다른 대학 적용"): settings > 환경변수 > 기본값. 모두 가상 값.
describe("기관 설정", () => {
  it("아무 값도 없으면 기본값 (학교 이름 없음, 학기 3월·9월)", () => {
    expect(resolveInstitution()).toEqual(DEFAULT_INSTITUTION);
    expect(resolveInstitution({}, institutionFromEnv({}))).toEqual(
      DEFAULT_INSTITUTION,
    );
  });

  it("환경변수를 읽는다 (쉼표 목록, 앞뒤 공백, 중복 제거)", () => {
    const p = institutionFromEnv({
      INSTITUTION_NAME: " 가상대학교 ",
      INSTITUTION_NAME_EN: "Virtual University",
      INSTITUTION_LOGO_URL: "/logo.svg",
      INSTITUTION_CAREER_CENTER_NAME: "진로취업센터",
      INSTITUTION_CAREER_CENTER_PHONE: "000-0000-0000",
      INSTITUTION_DEPARTMENTS: "가상학과, 예시학과,가상학과",
      INSTITUTION_SEMESTER_STARTS: "09-01,03-02",
    });
    const i = resolveInstitution(p);
    expect(i.name).toBe("가상대학교");
    expect(i.logoUrl).toBe("/logo.svg");
    expect(i.careerCenter.name).toBe("진로취업센터");
    expect(i.careerCenter.phone).toBe("000-0000-0000");
    expect(i.departments).toEqual(["가상학과", "예시학과"]);
    expect(i.semesterStarts).toEqual(["03-02", "09-01"]);
  });

  it("settings 값이 환경변수보다 앞서고, 빈 값은 다음 출처로 넘어간다", () => {
    const db = institutionFromSetting({
      name: "설정대학교",
      name_en: "",
      logo_url: "",
      career_center: { name: "", phone: "111-1111-1111", email: "" },
      departments: [],
      semester_starts: ["03-01", "09-01"],
    });
    const env = institutionFromEnv({
      INSTITUTION_NAME: "환경대학교",
      INSTITUTION_NAME_EN: "Env University",
      INSTITUTION_CAREER_CENTER_NAME: "환경 센터",
      INSTITUTION_CAREER_CENTER_PHONE: "222-2222-2222",
      INSTITUTION_DEPARTMENTS: "가상학과",
    });
    const i = resolveInstitution(db, env);
    expect(i.name).toBe("설정대학교");
    expect(i.nameEn).toBe("Env University");
    expect(i.careerCenter.name).toBe("환경 센터");
    expect(i.careerCenter.phone).toBe("111-1111-1111");
    expect(i.departments).toEqual(["가상학과"]);
  });

  it("모양이 틀린 값과 위험한 주소는 버린다", () => {
    expect(institutionFromSetting(null)).toEqual({});
    expect(institutionFromSetting([1, 2])).toEqual({});
    const p = institutionFromSetting({
      name: 3,
      departments: "가상학과",
      semester_starts: ["13-01", "02-30", "x"],
      career_center: { url: "javascript:alert(1)" },
    });
    expect(p.name).toBeUndefined();
    expect(p.semesterStarts).toBeUndefined();
    expect(p.careerCenter?.url).toBeUndefined();
    expect(safeLogoUrl("javascript:alert(1)")).toBeUndefined();
    expect(safeLogoUrl("//evil.example/x.png")).toBeUndefined();
    expect(safeLogoUrl("http://example.test/x.png")).toBeUndefined();
    expect(safeLogoUrl("https://example.test/x.png")).toBe(
      "https://example.test/x.png",
    );
    expect(isMonthDay("02-29")).toBe(true);
    expect(isMonthDay("04-31")).toBe(false);
  });

  it("화면 언어에 맞는 이름 (영어 이름이 없으면 한국어)", () => {
    const i = resolveInstitution({
      name: "가상대학교",
      careerCenter: { name: "진로취업센터", nameEn: "Career Center" },
    });
    expect(institutionName(i, "en")).toBe("가상대학교");
    expect(institutionName(i, "ko")).toBe("가상대학교");
    expect(careerCenterName(i, "en")).toBe("Career Center");
    expect(hasCareerContact(i)).toBe(false);
    expect(
      hasCareerContact(
        resolveInstitution({ careerCenter: { email: "a@example.test" } }),
      ),
    ).toBe(true);
  });

  it("학과 목록 순서로 정렬하고, 목록에 없는 학과는 뒤에 가나다순", () => {
    const rows = [
      { d: "다학과" },
      { d: "나학과" },
      { d: "가학과" },
      { d: "라학과" },
    ];
    expect(
      sortByDepartments(rows, (r) => r.d, ["라학과", "나학과"]).map((r) => r.d),
    ).toEqual(["라학과", "나학과", "가학과", "다학과"]);
  });
});
