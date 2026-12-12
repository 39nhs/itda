import { describe, expect, it } from "vitest";
import {
  decideStaffMfa,
  lastTotpAt,
  mfaNextPath,
  mfaPath,
  normalizeTotpCode,
  parseMfaPolicy,
  type AalState,
} from "./mfa-policy";

const ON = { required: true, reauthMinutes: 15 };
const NOW = new Date("2027-03-02T01:00:00Z");
const sec = (d: Date) => Math.floor(d.getTime() / 1000);

const aal = (over: Partial<AalState> = {}): AalState => ({
  currentLevel: "aal1",
  nextLevel: "aal1",
  currentAuthenticationMethods: [],
  ...over,
});

describe("2단계 인증 정책 읽기", () => {
  it("RPC 결과를 읽고, 모양이 다르면 꺼짐", () => {
    expect(parseMfaPolicy({ required: true, reauth_minutes: 10 })).toEqual({
      required: true,
      reauthMinutes: 10,
    });
    expect(parseMfaPolicy(null)).toEqual({
      required: false,
      reauthMinutes: 15,
    });
    expect(parseMfaPolicy({ required: "yes", reauth_minutes: 0 })).toEqual({
      required: false,
      reauthMinutes: 15,
    });
  });
});

describe("게이트 판단 (decideStaffMfa)", () => {
  it("기능 스위치가 꺼져 있으면 언제나 통과 (데모)", () => {
    expect(decideStaffMfa({ ...ON, required: false }, aal())).toEqual({
      kind: "ok",
    });
  });
  it("OTP를 등록하지 않았으면 등록, 등록했는데 이 세션에서 확인 안 했으면 확인", () => {
    expect(decideStaffMfa(ON, aal())).toEqual({ kind: "enroll" });
    expect(decideStaffMfa(ON, aal({ nextLevel: "aal2" }))).toEqual({
      kind: "verify",
    });
  });
  it("aal2면 일반 화면은 통과", () => {
    expect(
      decideStaffMfa(ON, aal({ currentLevel: "aal2", nextLevel: "aal2" })),
    ).toEqual({
      kind: "ok",
    });
  });
  it("관리자 메뉴는 마지막 OTP 확인이 15분 안이어야 한다", () => {
    const at = (min: number) =>
      aal({
        currentLevel: "aal2",
        nextLevel: "aal2",
        currentAuthenticationMethods: [
          { method: "password", timestamp: sec(NOW) - 3600 },
          { method: "totp", timestamp: sec(NOW) - min * 60 },
        ],
      });
    expect(decideStaffMfa(ON, at(14), { recent: true, now: NOW })).toEqual({
      kind: "ok",
    });
    expect(decideStaffMfa(ON, at(16), { recent: true, now: NOW })).toEqual({
      kind: "reauth",
    });
    // 시각을 알 수 없는 문자열 amr이면 다시 확인
    expect(
      decideStaffMfa(
        ON,
        aal({ currentLevel: "aal2", currentAuthenticationMethods: ["totp"] }),
        { recent: true, now: NOW },
      ),
    ).toEqual({ kind: "reauth" });
  });
  it("가장 최근 totp 시각을 쓴다", () => {
    expect(
      lastTotpAt([
        { method: "totp", timestamp: 100 },
        { method: "totp", timestamp: 300 },
        { method: "password", timestamp: 900 },
      ]),
    ).toEqual(new Date(300_000));
    expect(lastTotpAt([])).toBeNull();
  });
});

describe("MFA 화면 경로", () => {
  it("돌아갈 곳은 /staff 아래만, MFA 화면 자신·다른 사이트는 대시보드", () => {
    expect(mfaNextPath("/staff/system?tab=jobs")).toBe(
      "/staff/system?tab=jobs",
    );
    for (const bad of [
      "/home",
      "//evil.example",
      "https://evil.example/staff",
      "/staff/mfa",
      "/staff/mfa?next=/staff/system",
      "/staff\\..",
      "/staffx",
      null,
    ]) {
      expect(mfaNextPath(bad)).toBe("/staff/dashboard");
    }
  });
  it("주소에 next와 reason이 들어간다", () => {
    expect(mfaPath("/staff/system", "reauth")).toBe(
      "/staff/mfa?next=%2Fstaff%2Fsystem&reason=reauth",
    );
  });
  it("6자리 코드만 받는다 (공백·하이픈은 지움)", () => {
    expect(normalizeTotpCode(" 123 456 ")).toBe("123456");
    expect(normalizeTotpCode("123-456")).toBe("123456");
    expect(normalizeTotpCode("12345")).toBeNull();
    expect(normalizeTotpCode("abcdef")).toBeNull();
    expect(normalizeTotpCode(123456)).toBeNull();
  });
});
