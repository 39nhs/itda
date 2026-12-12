import { describe, expect, it } from "vitest";
import {
  KST_LABEL,
  formatKstDate,
  formatKstDateTime,
  formatKstShort,
  formatKstTime,
  kstDateKey,
  kstLocalToUtc,
  toDate,
  toKstIsoString,
} from "@/lib/datetime";

describe("시각 표시 도우미 (UTC → KST)", () => {
  it("UTC 값을 한국 시간으로 바꾸고 시간대를 붙인다", () => {
    expect(KST_LABEL).toBe("KST");
    expect(formatKstDateTime("2026-12-13T06:05:00Z")).toBe(
      "2026년 12월 13일 (일) 15:05 KST",
    );
    expect(formatKstShort("2026-12-13T06:05:00Z")).toBe(
      "12월 13일 (일) 15:05 KST",
    );
    expect(formatKstTime("2026-12-13T01:00:00Z")).toBe("10:00 KST");
  });

  it("UTC 저녁은 한국 날짜로 다음 날이 된다", () => {
    expect(formatKstDateTime("2026-12-13T15:30:00Z")).toBe(
      "2026년 12월 14일 (월) 00:30 KST",
    );
    expect(formatKstDate("2026-12-13T15:30:00Z")).toBe("2026년 12월 14일 (월)");
    expect(kstDateKey("2026-12-13T15:30:00Z")).toBe("2026-12-14");
    expect(kstDateKey("2026-12-13T14:59:59Z")).toBe("2026-12-13");
  });

  it("연말 경계도 한국 시간으로 넘어간다", () => {
    expect(formatKstDateTime("2026-12-31T15:00:00Z")).toBe(
      "2027년 1월 1일 (금) 00:00 KST",
    );
  });

  it("Supabase가 돌려주는 형식(+00:00, 마이크로초)을 읽는다", () => {
    expect(formatKstDateTime("2026-12-13T06:05:00.123456+00:00")).toBe(
      "2026년 12월 13일 (일) 15:05 KST",
    );
    expect(formatKstDateTime("2026-12-13 06:05:00+00")).toBe(
      "2026년 12월 13일 (일) 15:05 KST",
    );
  });

  it("시간대가 없는 문자열은 서버 시간대와 상관없이 UTC로 본다", () => {
    expect(formatKstDateTime("2026-12-13T06:05:00")).toBe(
      "2026년 12월 13일 (일) 15:05 KST",
    );
    expect(formatKstDateTime("2026-12-13 06:05")).toBe(
      "2026년 12월 13일 (일) 15:05 KST",
    );
  });

  it("다른 시간대 표기도 같은 순간으로 맞춘다", () => {
    expect(formatKstDateTime("2026-12-13T15:05:00+09:00")).toBe(
      "2026년 12월 13일 (일) 15:05 KST",
    );
  });

  it("Date와 밀리초 숫자도 받는다", () => {
    const d = new Date(Date.UTC(2027, 1, 1, 0, 0));
    expect(formatKstDateTime(d)).toBe("2027년 2월 1일 (월) 09:00 KST");
    expect(formatKstDateTime(d.getTime())).toBe(
      "2027년 2월 1일 (월) 09:00 KST",
    );
  });

  it("날짜만 있는 값(DATE 컬럼)은 날짜가 바뀌지 않는다", () => {
    expect(formatKstDate("2027-02-01")).toBe("2027년 2월 1일 (월)");
  });

  it("<time dateTime>용 ISO 문자열을 +09:00으로 만든다", () => {
    expect(toKstIsoString("2026-12-13T15:30:00Z")).toBe(
      "2026-12-14T00:30:00+09:00",
    );
  });

  it("잘못된 값은 오류로 알린다", () => {
    expect(() => toDate("어제")).toThrow(RangeError);
    expect(() => formatKstDateTime(Number.NaN)).toThrow(RangeError);
  });
});

describe("kstLocalToUtc (KST 입력 → UTC)", () => {
  it("datetime-local 값을 UTC로 바꾼다", () => {
    expect(kstLocalToUtc("2026-01-12T10:00").toISOString()).toBe(
      "2026-01-12T01:00:00.000Z",
    );
    expect(kstLocalToUtc(" 2026-12-14T00:30:15 ").toISOString()).toBe(
      "2026-12-13T15:30:15.000Z",
    );
  });

  it("한국 날짜 자정은 UTC 전날 15시", () => {
    expect(kstLocalToUtc("2027-01-01T00:00").toISOString()).toBe(
      "2026-12-31T15:00:00.000Z",
    );
  });

  it("표시 함수와 왕복하면 같은 값", () => {
    const utc = kstLocalToUtc("2026-03-02T09:05");
    expect(toKstIsoString(utc)).toBe("2026-03-02T09:05:00+09:00");
    expect(formatKstTime(utc)).toBe("09:05 KST");
  });

  it("형식이 틀리거나 없는 날짜·시각이면 RangeError", () => {
    for (const bad of [
      "2026/01/12 10:00",
      "2026-01-12 10:00",
      "2026-01-12T10:00Z",
      "2026-13-01T10:00",
      "2026-02-30T10:00",
      "2026-01-12T24:00",
      "2026-01-12T10:60",
      "",
    ]) {
      expect(() => kstLocalToUtc(bad), bad).toThrow(RangeError);
    }
  });
});

describe("시각 표시 도우미 — 영어 화면 (확장 X13)", () => {
  it("기본 locale은 한국어다", () => {
    expect(formatKstDate("2026-12-13T06:05:00Z")).toBe(
      formatKstDate("2026-12-13T06:05:00Z", "ko"),
    );
  });

  it("영어는 한국 시간 기준, 12시간제, 시간대를 함께 적는다", () => {
    expect(formatKstDate("2026-12-13T06:05:00Z", "en")).toBe(
      "Sun, Dec 13, 2026",
    );
    expect(formatKstTime("2026-12-13T06:05:00Z", "en")).toBe("3:05 PM KST");
    expect(formatKstDateTime("2026-12-13T06:05:00Z", "en")).toBe(
      "Sun, Dec 13, 2026, 3:05 PM KST",
    );
    expect(formatKstShort("2026-12-13T06:05:00Z", "en")).toBe(
      "Sun, Dec 13, 3:05 PM KST",
    );
  });

  it("영어 자정·정오와 날짜 넘김", () => {
    // UTC 15:30 = KST 다음 날 00:30
    expect(formatKstDateTime("2026-12-13T15:30:00Z", "en")).toBe(
      "Mon, Dec 14, 2026, 12:30 AM KST",
    );
    expect(formatKstTime("2026-12-13T03:00:00Z", "en")).toBe("12:00 PM KST");
  });
});
