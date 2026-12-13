import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "./harness";
import { makeStaff } from "./graduate-helpers";

/** 기관 설정 (확장 X13 "다른 대학 적용"): settings 'institution.profile'과 공개 함수 institution_profile(). 모두 가상 데이터. */

let t: TestDb;
let admin: string;

beforeAll(async () => {
  t = await createTestDb();
  admin = await makeStaff(t, "admin");
});
afterAll(() => t.close());

type Profile = {
  name: string;
  name_en: string;
  logo_url: string;
  career_center: Record<string, string>;
  departments: string[];
  semester_starts: string[];
};

async function profileAsAnon(): Promise<Profile> {
  const [r] = await t.asAnon<{ p: Profile }>(
    `select public.institution_profile() as p`,
  );
  return r.p;
}

describe("기관 설정", () => {
  it("기본값: 학교 이름은 비어 있고 학기 시작일은 3월·9월이다", async () => {
    const p = await profileAsAnon();
    expect(p.name).toBe("");
    expect(p.departments).toEqual([]);
    expect(p.semester_starts).toEqual(["03-01", "09-01"]);
    expect(Object.keys(p.career_center).sort()).toEqual(
      ["email", "hours", "name", "name_en", "phone", "url"].sort(),
    );
  });

  it("로그인 없이도 공개 값만 읽고, settings 표는 읽을 수 없다", async () => {
    await expect(
      t.asAnon(
        `select key from public.settings where key = 'institution.profile'`,
      ),
    ).rejects.toThrow(/permission denied/);
    await expect(profileAsAnon()).resolves.toBeTruthy();
  });

  it("관리자가 update_setting으로 바꾸면 공개 함수에 바로 보인다 (같은 키 묶음만)", async () => {
    const value = {
      name: "가상대학교",
      name_en: "Virtual University",
      logo_url: "/icons/icon.svg",
      career_center: {
        name: "가상 진로취업센터",
        name_en: "Career Center",
        phone: "000-0000-0000",
        email: "career@example.test",
        url: "https://example.test/career",
        hours: "평일 09:00~18:00",
      },
      departments: ["가상학과", "예시학과"],
      semester_starts: ["03-02", "09-01"],
    };
    await t.asUser(
      admin,
      `select public.update_setting('institution.profile', $1::jsonb)`,
      [JSON.stringify(value)],
    );
    const p = await profileAsAnon();
    expect(p).toEqual(value);

    // 키가 빠진 값은 거절 (update_setting 규칙)
    await expect(
      t.asUser(
        admin,
        `select public.update_setting('institution.profile', '{"name": "x"}'::jsonb)`,
      ),
    ).rejects.toThrow(/invalid_input/);
  });

  it("값 모양이 틀려도 정해진 모양으로 돌려준다", async () => {
    await t.sql(
      `update public.settings set value = '{"name": "가상", "departments": "x"}'::jsonb where key = 'institution.profile'`,
    );
    const p = await profileAsAnon();
    expect(p.name).toBe("가상");
    expect(p.departments).toEqual([]);
    expect(p.career_center).toEqual({});
  });
});
