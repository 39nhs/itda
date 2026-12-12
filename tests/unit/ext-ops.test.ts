import { describe, expect, it, vi } from "vitest";
import type { JobDb } from "@/lib/jobs/db";
import {
  activeCalendarKeys,
  formatPeriods,
  inPeriod,
  isCheckinPaused,
  isMonthDay,
  parseCalendar,
  parsePeriods,
} from "@/lib/ext-ops/calendar";
import {
  signQueuePass,
  verifyQueuePass,
  queuePassSecret,
} from "@/lib/ext-ops/queue-pass";
import {
  SITE_STATUS_OFF,
  decideGate,
  getSiteStatusCached,
  parseSiteStatus,
  resetSiteStatusCache,
  type SiteStatus,
} from "@/lib/ext-ops/site-gate";
import {
  fillTemplateVars,
  templateVarsIn,
  validateTemplate,
} from "@/lib/ext-ops/template-vars";
import { listMessages } from "@/lib/i18n";
import { loadTemplateOverrides } from "@/lib/notify/dispatch";
import { renderEmail } from "@/lib/notify/templates";

const APP = "https://itda.example.test";

describe("알림 문구 템플릿 변수·검사", () => {
  it("{{이름}}·{{프로그램}}을 채우고 값이 없으면 일반적인 말", () => {
    expect(
      fillTemplateVars("{{이름}}님, {{ 프로그램 }} 결과예요", {
        name: "가상",
        program: "가상 캠프",
      }),
    ).toBe("가상님, 가상 캠프 결과예요");
    expect(fillTemplateVars("{{이름}}님 {{프로그램}} {{모름}}", {})).toBe(
      "회원님 신청한 프로그램 ",
    );
    expect(templateVarsIn("{{이름}} {{이름}} {{x}}")).toEqual(["이름", "x"]);
  });

  it("모르는 변수, 빈 칸, 길이, 금지어를 잡는다 (졸업생 메일은 졸업생 금지어)", () => {
    expect(validateTemplate("제목", "본문 {{이름}}", "graduate")).toEqual([]);
    const issues = validateTemplate("", "{{학번}} 불합격 안내", "graduate");
    expect(issues.map((i) => i.code)).toEqual([
      "subject_required",
      "unknown_var",
      "banned_term",
    ]);
    // "위험도"는 상담사 메일에는 쓸 수 있다
    expect(validateTemplate("위험도 알림", "본문", "staff")).toEqual([]);
    expect(validateTemplate("위험도 알림", "본문", "graduate")).toHaveLength(1);
    expect(
      validateTemplate("x".repeat(201), "y".repeat(4001), "staff").map(
        (i) => i.code,
      ),
    ).toEqual(["subject_too_long", "body_too_long"]);
  });
});

describe("발송기: DB 템플릿을 먼저 쓴다", () => {
  it("편집한 제목·본문으로 만들고, 링크가 없으면 코드 템플릿의 첫 링크를 붙인다", () => {
    const email = renderEmail(
      "application_result",
      { program_title: "가상 캠프", program_id: "p1", result: "confirmed" },
      {
        appUrl: APP,
        recipientName: "가상",
        override: {
          subject: "{{프로그램}} 결과 안내",
          body: "{{이름}}님, 결과를 확인해 주세요.",
        },
      },
    );
    expect(email.overridden).toBe(true);
    expect(email.subject).toBe("가상 캠프 결과 안내");
    expect(email.text).toContain("가상님, 결과를 확인해 주세요.");
    expect(email.text).toMatch(/바로 가기: https:\/\/itda\.example\.test\//);
    // 인사말·수신 설정 안내는 그대로
    expect(email.text).toContain("가상님, 안녕하세요.");
    expect(email.text).toContain("/settings?type=application_result");
  });

  it("편집한 문구가 없으면 코드 템플릿 그대로", () => {
    const a = renderEmail(
      "application_result",
      { program_title: "x" },
      { appUrl: APP },
    );
    const b = renderEmail(
      "application_result",
      { program_title: "x" },
      { appUrl: APP, override: null },
    );
    expect(b.text).toBe(a.text);
    expect(b.overridden).toBe(false);
  });

  it("loadTemplateOverrides: 읽기 실패면 빈 표", async () => {
    const ok: JobDb = {
      rpc: async <T>() =>
        [{ type: "invite", subject: "s", body: "b" }] as unknown as T,
      insert: async () => {},
    };
    expect((await loadTemplateOverrides(ok)).get("invite")).toEqual({
      subject: "s",
      body: "b",
    });
    const bad: JobDb = {
      rpc: async () => {
        throw new Error("boom");
      },
      insert: async () => {},
    };
    const warn = vi.fn();
    const map = await loadTemplateOverrides(bad, {
      info: vi.fn(),
      warn,
      error: vi.fn(),
    });
    expect(map.size).toBe(0);
    expect(warn).toHaveBeenCalled();
  });
});

describe("연간 운영 캘린더", () => {
  it("MM-DD와 기간 글자를 읽고 쓴다", () => {
    expect(isMonthDay("02-29")).toBe(true);
    expect(isMonthDay("02-30")).toBe(false);
    expect(isMonthDay("13-01")).toBe(false);
    expect(parsePeriods("02-15~02-28, 08-15 ~ 08-31\n04-01")).toEqual({
      ok: true,
      periods: [
        { start: "02-15", end: "02-28" },
        { start: "08-15", end: "08-31" },
        { start: "04-01", end: "04-01" },
      ],
    });
    expect(parsePeriods("02-30~03-01")).toEqual({
      ok: false,
      bad: "02-30~03-01",
    });
    expect(parsePeriods("")).toEqual({ ok: true, periods: [] });
    expect(
      formatPeriods([
        { start: "12-24", end: "01-03" },
        { start: "04-01", end: "04-01" },
      ]),
    ).toBe("12-24~01-03, 04-01");
  });

  it("해를 넘는 기간과 오늘(한국 날짜) 해당 항목", () => {
    const p = { start: "12-24", end: "01-03" };
    expect(inPeriod("12-31", p)).toBe(true);
    expect(inPeriod("01-02", p)).toBe(true);
    expect(inPeriod("01-04", p)).toBe(false);
    const cal = parseCalendar({
      items: [
        { key: "year_end_pause", periods: [p], note: "" },
        { key: "monthly", periods: [], day_of_month: 1, note: "" },
        { key: "bogus", periods: [p] },
      ],
    });
    expect(cal.items).toHaveLength(8);
    // 2026-12-31 15:30 UTC = 2027-01-01 00:30 KST
    const now = new Date("2026-12-31T15:30:00Z");
    expect(activeCalendarKeys(cal, now)).toEqual(["year_end_pause", "monthly"]);
    expect(isCheckinPaused(cal, now)).toBe(true);
    expect(isCheckinPaused(cal, new Date("2027-01-10T03:00:00Z"))).toBe(false);
  });
});

describe("점검 모드·대기열 문지기", () => {
  const status = (
    over: Partial<SiteStatus["maintenance"]>,
    queue = false,
  ): SiteStatus => ({
    maintenance: { ...SITE_STATUS_OFF.maintenance, ...over },
    queue: { ...SITE_STATUS_OFF.queue, enabled: queue },
  });
  const base = {
    signedIn: true,
    hasPass: false,
    role: "graduate" as string | null,
  };

  it("전체 점검: 관리자·로그인·API·안내 화면 말고는 /maintenance로", () => {
    const s = status({ scope: "all" });
    expect(decideGate({ ...base, pathname: "/home", status: s })).toEqual({
      action: "redirect",
      to: "/maintenance",
    });
    expect(
      decideGate({
        ...base,
        pathname: "/staff/dashboard",
        status: s,
        role: "counselor",
      }).action,
    ).toBe("redirect");
    expect(
      decideGate({ ...base, pathname: "/home", status: s, role: "admin" })
        .action,
    ).toBe("pass");
    for (const p of ["/login", "/maintenance", "/api/cron/x", "/auth/confirm"])
      expect(
        decideGate({ ...base, pathname: p, status: s, role: null }).action,
      ).toBe("pass");
  });

  it("신청 점검: /apply와 /queue만 막는다", () => {
    const s = status({ scope: "apply" });
    expect(decideGate({ ...base, pathname: "/apply", status: s }).action).toBe(
      "redirect",
    );
    expect(decideGate({ ...base, pathname: "/queue", status: s }).action).toBe(
      "redirect",
    );
    expect(
      decideGate({ ...base, pathname: "/programs", status: s }).action,
    ).toBe("pass");
  });

  it("대기열: 통행증 없이 /apply에 오면 /queue로, 통행증이 있으면 통과", () => {
    const s = status({}, true);
    expect(decideGate({ ...base, pathname: "/apply", status: s })).toEqual({
      action: "redirect",
      to: "/queue",
    });
    expect(
      decideGate({ ...base, pathname: "/apply", status: s, hasPass: true })
        .action,
    ).toBe("pass");
    expect(
      decideGate({ ...base, pathname: "/apply", status: s, queueUsable: false })
        .action,
    ).toBe("pass");
    expect(decideGate({ ...base, pathname: "/home", status: s }).action).toBe(
      "pass",
    );
  });

  it("상태 읽기: 모양이 틀리거나 실패하면 꺼짐, 15초 동안 기억", async () => {
    expect(parseSiteStatus(null)).toEqual(SITE_STATUS_OFF);
    expect(
      parseSiteStatus({
        maintenance: { scope: "all", message: "m", ends_at: null },
        queue: { enabled: true },
      }).maintenance.scope,
    ).toBe("all");
    resetSiteStatusCache();
    const rpc = vi.fn(async () => ({
      data: {
        maintenance: { scope: "apply", message: "" },
        queue: { enabled: false },
      },
      error: null,
    }));
    const client = { rpc, from: () => ({}) };
    expect((await getSiteStatusCached(client, 1000)).maintenance.scope).toBe(
      "apply",
    );
    await getSiteStatusCached(client, 5000);
    expect(rpc).toHaveBeenCalledTimes(1);
    await getSiteStatusCached(client, 1000 + 16_000);
    expect(rpc).toHaveBeenCalledTimes(2);
    resetSiteStatusCache();
    const failing = {
      rpc: vi.fn(async () => {
        throw new Error("down");
      }),
      from: () => ({}),
    };
    expect(await getSiteStatusCached(failing, 0)).toEqual(SITE_STATUS_OFF);
    resetSiteStatusCache();
  });
});

describe("대기열 통행증", () => {
  it("같은 사용자·만료 전에만 맞다", async () => {
    const token = await signQueuePass("u1", 10_000, "secret");
    expect(await verifyQueuePass(token, "u1", 5_000, "secret")).toBe(true);
    expect(await verifyQueuePass(token, "u2", 5_000, "secret")).toBe(false);
    expect(await verifyQueuePass(token, "u1", 10_000, "secret")).toBe(false);
    expect(await verifyQueuePass(token, "u1", 5_000, "other")).toBe(false);
    const forged = token.replace(".10000.", ".99999999.");
    expect(await verifyQueuePass(forged, "u1", 5_000, "secret")).toBe(false);
    expect(await verifyQueuePass(undefined, "u1", 5_000, "secret")).toBe(false);
  });

  it("비밀 값: QUEUE_PASS_SECRET → CRON_SECRET, 운영에서 둘 다 없으면 null", () => {
    expect(queuePassSecret({ QUEUE_PASS_SECRET: "a", CRON_SECRET: "b" })).toBe(
      "a",
    );
    expect(queuePassSecret({ CRON_SECRET: "b" })).toBe("b");
    expect(queuePassSecret({ NODE_ENV: "production" })).toBeNull();
    expect(queuePassSecret({ NODE_ENV: "development" })).toBeTruthy();
  });
});

describe("문구", () => {
  it("운영 고도화 문구가 상담사·졸업생 영역에 나뉘어 있다", () => {
    const keys = listMessages().map((m) => m.key);
    expect(keys.some((k) => k.startsWith("staff.extops."))).toBe(true);
    expect(keys.some((k) => k.startsWith("graduate.extops."))).toBe(true);
  });
});
