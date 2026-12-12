import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { findBannedTerms } from "@/lib/i18n";
import { renderEmail, settingsUrl, TEMPLATES } from "./templates";

const root = join(__dirname, "..", "..");
const APP = "https://itda.example.test";

/** 설계서 "알림 정책" 표의 이벤트 이름 (첫 열) */
function designEvents(): string[] {
  const md = readFileSync(join(root, "docs", "design.md"), "utf8");
  const start = md.indexOf("## 알림 정책");
  const end = md.indexOf("\n## ", start + 1);
  return md
    .slice(start, end)
    .split("\n")
    .filter(
      (l) =>
        l.startsWith("| ") &&
        !l.startsWith("| 이벤트") &&
        !l.startsWith("| ---"),
    )
    .map((l) => l.split("|")[1].trim());
}

/** 템플릿마다 그럴듯한 payload (값이 들어간 문장도 검사하려고) */
const SAMPLE: Record<string, unknown> = {
  program_id: "00000000-0000-4000-8000-000000000001",
  program_title: "가상 마케팅 인턴십",
  graduate_id: "00000000-0000-4000-8000-000000000002",
  opens_at: "2027-01-05T01:00:00Z",
  confirm_due_at: "2027-01-07T09:00:00Z",
  starts_at: "2027-01-10T00:00:00Z",
  scheduled_at: "2027-01-08T06:00:00Z",
  expires_at: "2027-01-19T00:00:00Z",
  signal_at: "2027-01-04T02:00:00Z",
  until: "2027-03-01T00:00:00Z",
  invite_url: `${APP}/signup?token=abc`,
  counselor_name: "상담사 하나",
  waitlist_no: 2,
  result: "waitlisted",
  cycle_days: 30,
  location: "본관 101호",
  materials: "노트북",
  contact: "053-000-0000",
  channel: "video",
  video_url: "https://meet.example.test/x",
  programs: [{ title: "가상 교육" }, { title: "가상 캠프" }],
  reasons: ["마음 상태 낮음", "60일 무응답"],
  company: "가상회사",
  month: "2026-11",
  departments: [
    {
      dept: "가상학과",
      graduates: 10,
      in_progress: 7,
      employed_or_closed: 3,
      checked_in: 5,
    },
  ],
  urgent_count: 1,
  no_response_count: 2,
  job_name: "purge_expired_data",
  error: "boom",
  changes: {
    location: { old: "본관", new: "별관 2층" },
    starts_at: { old: "2027-01-09T00:00:00Z", new: "2027-01-10T00:00:00Z" },
  },
  apply_opens_at: "2027-01-05T01:00:00Z",
  alternatives: [
    {
      program_id: "p2",
      title: "가상 대체 교육",
      starts_at: "2027-01-09T05:00:00Z",
    },
  ],
  approval_required: true,
  has_proof: true,
  late: true,
  late_cancel_count: 2,
  reapply_allowed: true,
  reason: "증빙을 확인했어요",
  appeal_path: "/applications",
};

const RESULT_VARIANTS = [
  "selected",
  "waitlisted",
  "rejected",
  "confirmed",
  "submitted",
  "forfeited",
  "cancelled",
];

function renders() {
  const out: {
    type: string;
    audience: string;
    subject: string;
    text: string;
    html: string;
  }[] = [];
  for (const type of Object.keys(TEMPLATES)) {
    const payloads: Record<string, unknown>[] = [
      {},
      SAMPLE,
      { ...SAMPLE, cancelled: true, can_reapply: true, late_cancel: true },
    ];
    for (const result of RESULT_VARIANTS)
      payloads.push({ ...SAMPLE, result, status: result });
    for (const decision of ["accepted", "rejected"])
      payloads.push({ ...SAMPLE, decision });
    for (const payload of payloads) {
      const e = renderEmail(type, payload, {
        appUrl: APP,
        recipientName: "테스트 졸업생",
      });
      out.push({ type, ...e });
    }
  }
  return out;
}

describe("메일 템플릿", () => {
  it("설계서 알림 정책 표의 이벤트를 모두 덮는다", () => {
    const events = designEvents();
    expect(events.length).toBeGreaterThanOrEqual(28);
    const covered = new Set(
      Object.values(TEMPLATES).map((t) => t.event.replace(/\s*\(.*\)$/, "")),
    );
    const missing = events.filter((e) => !covered.has(e));
    expect(missing).toEqual([]);
  });

  it("금지어가 0건이다 (졸업생 메일은 졸업생 기준, 상담사·관리자 메일은 공통 기준)", () => {
    const hits = renders().flatMap((r) =>
      findBannedTerms(
        `${r.subject}\n${r.text}`,
        r.audience === "staff" ? "staff" : "graduate",
      ).map((term) => `${r.type}: ${term}`),
    );
    expect(hits).toEqual([]);
  });

  it("모든 메일 하단에 수신 설정 링크가 있고, 채우지 못한 자리표시자·undefined가 없다", () => {
    for (const r of renders()) {
      expect(r.text).toContain(settingsUrl(APP, r.type));
      expect(r.html).toContain(`href="${settingsUrl(APP, r.type)}"`);
      expect(r.text).not.toMatch(/\{\w+\}|undefined|null|NaN/);
      expect(r.subject.trim()).not.toBe("");
    }
  });

  it("시각은 한국 시간으로 시간대를 붙여 쓴다", () => {
    const e = renderEmail("waitlist_promoted", SAMPLE, { appUrl: APP });
    // 2027-01-07T09:00Z = 1월 7일 18:00 KST
    expect(e.text).toContain("1월 7일 (목) 18:00 KST");
  });

  it("졸업생 메일은 이름으로 인사하고, 상담사 메일은 인사말 없이 핵심부터", () => {
    expect(
      renderEmail("application_result", SAMPLE, {
        appUrl: APP,
        recipientName: "가나",
      }).text,
    ).toMatch(/^가나님, 안녕하세요\./);
    expect(
      renderEmail("crisis_signal", SAMPLE, {
        appUrl: APP,
        recipientName: "상담사",
      }).text,
    ).toMatch(/^체크인에서/);
  });

  it("템플릿이 없는 type은 받는 사람 역할에 맞는 기본 템플릿을 쓰고 usedDefault로 알린다", () => {
    const g = renderEmail(
      "application_result_v2",
      {},
      { appUrl: APP, recipientRole: "graduate" },
    );
    expect(g).toMatchObject({
      usedDefault: true,
      template: "default.graduate",
      audience: "graduate",
    });
    expect(g.text).toContain(`${APP}/notifications`);
    const s = renderEmail(
      "something_staff",
      {},
      { appUrl: APP, recipientRole: "counselor" },
    );
    expect(s).toMatchObject({ usedDefault: true, template: "default.staff" });
    expect(
      renderEmail("application_result", {}, { appUrl: APP }).usedDefault,
    ).toBe(false);
  });

  it("HTML은 이스케이프하고 링크를 건다", () => {
    const e = renderEmail(
      "program_changed",
      { program_title: "가상", changes: "<b>가상</b> a & b" },
      { appUrl: APP },
    );
    expect(e.html).toContain("&lt;b&gt;가상&lt;/b&gt;");
    expect(e.html).toContain("a &amp; b");
    expect(e.html).not.toContain("<b>");
  });

  it("docs/notification-types.md에 모든 템플릿 type이 있다", () => {
    const doc = readFileSync(
      join(root, "docs", "notification-types.md"),
      "utf8",
    );
    const types = new Set(
      doc
        .split("\n")
        .map((l) => /^\|\s*`?([a-z][a-z0-9_]*)`?\s*\|/.exec(l)?.[1])
        .filter((t) => t && t !== "type"),
    );
    expect(Object.keys(TEMPLATES).filter((t) => !types.has(t))).toEqual([]);
  });
});
