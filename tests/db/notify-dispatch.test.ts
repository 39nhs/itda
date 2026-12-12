import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createGraduate, createStaff } from "./fixtures";
import { createTestDb, type TestDb } from "./harness";

/**
 * 알림 발송 대상 고르기(claim_due_notifications)와 결과 기록(record_notification_result).
 * 설계서 "알림 정책": 졸업생 하루 최대 3건, 22~08시(한국 시간) 금지, 대기 승격·확정 마감 임박은 예외,
 * 선택 동의·수신 설정·연락 중단, 반송 3회 누적이면 "연락처 확인 필요".
 */

// 한국 시간 2026-12-14(월) 12:00
const NOON_KST = "2026-12-14 03:00:00+00";
// 한국 시간 2026-12-14 23:00 → 다음 날 08:00 KST = 2026-12-14 23:00 UTC
const NIGHT_KST = "2026-12-14 14:00:00+00";
// 한국 시간 2026-12-14 07:00 → 같은 날 08:00 KST = 2026-12-13 23:00 UTC
const EARLY_KST = "2026-12-13 22:00:00+00";

type Claimed = {
  id: string;
  user_id: string;
  type: string;
  decision: string;
  reason: string | null;
  next_at: string | null;
  email: string | null;
};

describe("알림 발송 대상 고르기와 결과 기록", () => {
  let t: TestDb;
  let grad: string;
  let grad2: string;
  let counselor: string;
  let admin: string;
  let seq = 0;

  const enqueue = async (
    userId: string,
    type: string,
    opts: { scheduledAt?: string; payload?: object; channel?: string } = {},
  ) => {
    seq += 1;
    const [row] = await t.sql<{ id: string }>(
      `insert into public.notifications (user_id, type, target_id, scheduled_at, payload, channel)
       values ($1, $2, $3, $4, $5, $6) returning id`,
      [
        userId,
        type,
        `t-${seq}`,
        opts.scheduledAt ?? "2026-12-13 00:00:00+00",
        JSON.stringify(opts.payload ?? {}),
        opts.channel ?? "email",
      ],
    );
    return row.id;
  };

  const claim = (now: string, limit: number | null = null) =>
    t.asService<Claimed>(
      `select id, user_id, type, decision, reason, next_at::text as next_at, email
         from public.claim_due_notifications($1, $2::timestamptz)`,
      [limit, now],
    );

  const status = async (id: string) =>
    (
      await t.sql<{
        status: string;
        status_reason: string | null;
        scheduled_at: string;
        retry_count: number;
        sent_at: string | null;
      }>(
        `select status, status_reason, scheduled_at::text as scheduled_at, retry_count, sent_at::text as sent_at
           from public.notifications where id = $1`,
        [id],
      )
    )[0];

  beforeAll(async () => {
    t = await createTestDb();
    counselor = await createStaff(
      t,
      "nd-c@example.test",
      "counselor",
      "상담사 알림",
    );
    admin = await createStaff(
      t,
      "nd-admin@example.test",
      "admin",
      "관리자 알림",
    );
    grad = await createGraduate(t, {
      email: "nd-g1@example.test",
      name: "테스트 알림1",
      studentNo: "N0000001",
      dept: "가상학과",
      counselorId: counselor,
    });
    grad2 = await createGraduate(t, {
      email: "nd-g2@example.test",
      name: "테스트 알림2",
      studentNo: "N0000002",
      dept: "가상학과",
      counselorId: counselor,
    });
    await t.sql(
      `update public.graduates set consent_optional = '{"notifications": true}' where user_id = $1`,
      [grad],
    );
    await t.sql(
      `select set_config('itda.skip_status_transition_check', 'on', false)`,
    );
  });
  afterAll(() => t.close());

  beforeEach(async () => {
    await t.sql(`delete from public.notifications`);
    await t.sql(`delete from public.notification_prefs`);
    // 연락 중단은 E23 트리거가 종결로 바꾸므로 테스트마다 되돌린다 (상태 전이표 검사는 세션에서 끔)
    await t.sql(
      `update public.graduates set status = 'active' where status <> 'active'`,
    );
  });

  it("낮 시간의 졸업생 메일은 보낼 것(send)으로 고르고 상태는 pending으로 둔다", async () => {
    const id = await enqueue(grad, "application_result");
    const rows = await claim(NOON_KST);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id,
      decision: "send",
      email: "nd-g1@example.test",
    });
    expect((await status(id)).status).toBe("pending");
  });

  it("아직 때가 안 된 알림(scheduled_at > now)은 고르지 않는다", async () => {
    await enqueue(grad, "application_result", {
      scheduledAt: "2026-12-15 00:00:00+00",
    });
    expect(await claim(NOON_KST)).toHaveLength(0);
  });

  describe("야간 발송 금지 (22~08시 한국 시간)", () => {
    it("밤 23시 메일은 다음 날 08시(한국 시간)로 미룬다", async () => {
      const id = await enqueue(grad, "application_result");
      const [row] = await claim(NIGHT_KST);
      expect(row).toMatchObject({
        decision: "deferred",
        reason: "quiet_hours",
      });
      expect(row.next_at).toBe("2026-12-14 23:00:00+00");
      const s = await status(id);
      expect(s).toMatchObject({
        status: "pending",
        status_reason: "quiet_hours",
      });
      expect(s.scheduled_at).toBe("2026-12-14 23:00:00+00");
    });

    it("새벽 7시 메일은 같은 날 08시로 미룬다", async () => {
      await enqueue(grad, "application_result", {
        scheduledAt: "2026-12-13 21:00:00+00",
      });
      const [row] = await claim(EARLY_KST);
      expect(row).toMatchObject({
        decision: "deferred",
        reason: "quiet_hours",
      });
      expect(row.next_at).toBe("2026-12-13 23:00:00+00");
    });

    describe("졸업생 개인 연락 금지 시간 (contact_prefs.quiet_hours, 20261217001000)", () => {
      const setPrefs = (userId: string, prefs: object | null) =>
        t.sql(
          `update public.graduates set contact_prefs = $2::jsonb where user_id = $1`,
          [userId, prefs === null ? null : JSON.stringify(prefs)],
        );
      afterAll(async () => {
        await setPrefs(grad, {});
      });

      it("개인 설정 21~09시면 낮 12시에는 보내고, 밤 21:30에는 다음 날 09시로 미룬다", async () => {
        await setPrefs(grad, {
          quiet_hours: { start: "21:00", end: "09:00", tz: "Asia/Seoul" },
        });
        await enqueue(grad, "application_result");
        expect((await claim(NOON_KST))[0].decision).toBe("send");

        await t.sql(`delete from public.notifications`);
        await enqueue(grad, "application_result");
        // 한국 시간 2026-12-14 21:30 → 다음 날 09:00 KST = 2026-12-15 00:00 UTC
        const [row] = await claim("2026-12-14 12:30:00+00");
        expect(row).toMatchObject({
          decision: "deferred",
          reason: "quiet_hours",
        });
        expect(row.next_at).toBe("2026-12-15 00:00:00+00");
      });

      it("개인 설정 23~07시면 밤 22:30(전체 설정으로는 금지)에도 보내고, 새벽 6시는 07시로 미룬다", async () => {
        await setPrefs(grad, {
          quiet_hours: { start: "23:00", end: "07:00", tz: "Asia/Seoul" },
        });
        await enqueue(grad, "application_result");
        // 한국 시간 2026-12-14 22:30
        expect((await claim("2026-12-14 13:30:00+00"))[0].decision).toBe(
          "send",
        );

        await t.sql(`delete from public.notifications`);
        await enqueue(grad, "application_result");
        // 한국 시간 2026-12-14 06:00 → 07:00 KST = 2026-12-13 22:00 UTC
        const [row] = await claim("2026-12-13 21:00:00+00");
        expect(row).toMatchObject({ decision: "deferred" });
        expect(row.next_at).toBe("2026-12-13 22:00:00+00");
      });

      it("개인 설정을 껐거나(null) 모양이 틀리면 전체 설정(22~08시)을 쓴다", async () => {
        for (const prefs of [
          { quiet_hours: null },
          { quiet_hours: { start: "25:00", end: "07:00" } },
          { quiet_hours: { start: "23:00", end: "07:00", tz: "Mars/Base" } },
          {},
        ]) {
          await t.sql(`delete from public.notifications`);
          await setPrefs(grad, prefs);
          await enqueue(grad, "application_result");
          // 한국 시간 22:30: 전체 설정으로는 금지 → 다음 날 08시
          const [row] = await claim("2026-12-14 13:30:00+00");
          expect(row, JSON.stringify(prefs)).toMatchObject({
            decision: "deferred",
            reason: "quiet_hours",
          });
          expect(row.next_at).toBe("2026-12-14 23:00:00+00");
        }
      });

      it("다른 졸업생은 자기 설정(없으면 전체 설정)을 따른다", async () => {
        await setPrefs(grad, {
          quiet_hours: { start: "23:00", end: "07:00", tz: "Asia/Seoul" },
        });
        await setPrefs(grad2, {});
        await enqueue(grad, "application_result");
        await enqueue(grad2, "application_result");
        const rows = await claim("2026-12-14 13:30:00+00");
        const by = Object.fromEntries(rows.map((r) => [r.user_id, r.decision]));
        expect(by[grad]).toBe("send");
        expect(by[grad2]).toBe("deferred");
      });
    });

    it("대기 승격과 확정 마감 임박은 밤에도 보낸다", async () => {
      await enqueue(grad, "waitlist_promoted");
      await enqueue(grad, "confirm_due_soon");
      const rows = await claim(NIGHT_KST);
      expect(rows.map((r) => r.decision)).toEqual(["send", "send"]);
    });

    it("상담사·관리자에게 가는 알림은 밤에도 보낸다", async () => {
      await enqueue(counselor, "crisis_signal");
      await enqueue(admin, "job_failed");
      const rows = await claim(NIGHT_KST);
      expect(rows.map((r) => r.decision)).toEqual(["send", "send"]);
    });

    it("미룬 시각이 유효 기간(payload.expires_at)을 넘으면 건너뛴다", async () => {
      const id = await enqueue(grad, "apply_open_soon", {
        payload: { expires_at: "2026-12-14 15:00:00+00" },
      });
      const [row] = await claim(NIGHT_KST);
      expect(row).toMatchObject({ decision: "skipped", reason: "expired" });
      expect((await status(id)).status).toBe("skipped");
    });
  });

  describe("졸업생 하루 최대 3건", () => {
    it("오늘(한국 날짜) 3건을 보냈으면 다음 날 08시로 미룬다", async () => {
      for (let i = 0; i < 3; i += 1) {
        const sentId = await enqueue(grad, "application_result");
        await t.sql(
          `update public.notifications set status = 'sent', sent_at = '2026-12-14 01:00:00+00' where id = $1`,
          [sentId],
        );
      }
      const id = await enqueue(grad, "selection_result");
      const [row] = await claim(NOON_KST);
      expect(row).toMatchObject({
        id,
        decision: "deferred",
        reason: "daily_limit",
      });
      expect(row.next_at).toBe("2026-12-14 23:00:00+00");
    });

    it("전날(한국 날짜) 보낸 메일은 세지 않는다", async () => {
      for (let i = 0; i < 3; i += 1) {
        const sentId = await enqueue(grad, "application_result");
        // 2026-12-13 14:00 UTC = 12-13 23:00 KST (전날)
        await t.sql(
          `update public.notifications set status = 'sent', sent_at = '2026-12-13 14:00:00+00' where id = $1`,
          [sentId],
        );
      }
      await enqueue(grad, "selection_result");
      const [row] = await claim(NOON_KST);
      expect(row.decision).toBe("send");
    });

    it("한 번에 고른 묶음 안에서도 3건까지만 보낸다", async () => {
      for (let i = 0; i < 5; i += 1) await enqueue(grad, "application_result");
      const rows = await claim(NOON_KST);
      expect(rows.filter((r) => r.decision === "send")).toHaveLength(3);
      expect(rows.filter((r) => r.reason === "daily_limit")).toHaveLength(2);
    });

    it("대기 승격·확정 마감 임박은 한도를 넘어도 보내고 한도에 세지 않는다", async () => {
      for (let i = 0; i < 3; i += 1) {
        const sentId = await enqueue(grad, "waitlist_promoted");
        await t.sql(
          `update public.notifications set status = 'sent', sent_at = '2026-12-14 01:00:00+00' where id = $1`,
          [sentId],
        );
      }
      await enqueue(grad, "confirm_due_soon");
      await enqueue(grad, "application_result");
      const rows = await claim(NOON_KST);
      expect(rows.map((r) => r.decision)).toEqual(["send", "send"]);
    });

    it("한도는 사람마다 따로 센다", async () => {
      for (let i = 0; i < 4; i += 1) await enqueue(grad, "application_result");
      await enqueue(grad2, "application_result");
      const rows = await claim(NOON_KST);
      expect(rows.filter((r) => r.user_id === grad2)[0].decision).toBe("send");
    });

    it("한도 숫자는 settings(notify.daily_limit)에서 읽는다", async () => {
      await t.sql(
        `update public.settings set value = '1' where key = 'notify.daily_limit'`,
      );
      try {
        await enqueue(grad, "application_result");
        await enqueue(grad, "application_result");
        const rows = await claim(NOON_KST);
        expect(rows.map((r) => r.decision)).toEqual(["send", "deferred"]);
      } finally {
        await t.sql(
          `update public.settings set value = '3' where key = 'notify.daily_limit'`,
        );
      }
    });
  });

  describe("동의·수신 설정·연락 중단", () => {
    it("연락 중단('all' 꺼짐)이면 어떤 알림도 메일로 보내지 않는다", async () => {
      await t.sql(
        `insert into public.notification_prefs (user_id, type, enabled) values ($1, 'all', false)`,
        [grad],
      );
      const a = await enqueue(grad, "application_result");
      const b = await enqueue(grad, "waitlist_promoted");
      const rows = await claim(NOON_KST);
      expect(rows.map((r) => [r.decision, r.reason])).toEqual([
        ["skipped", "contact_stopped"],
        ["skipped", "contact_stopped"],
      ]);
      expect((await status(a)).status).toBe("skipped");
      expect((await status(b)).status_reason).toBe("contact_stopped");
    });

    it("종류별로 끈 알림은 건너뛰고 다른 종류는 보낸다", async () => {
      await t.sql(
        `insert into public.notification_prefs (user_id, type, enabled) values ($1, 'apply_open_soon', false)`,
        [grad],
      );
      await enqueue(grad, "apply_open_soon");
      await enqueue(grad, "application_result");
      const rows = await claim(NOON_KST);
      expect(rows.map((r) => [r.type, r.decision, r.reason])).toEqual([
        ["apply_open_soon", "skipped", "pref_off"],
        ["application_result", "send", null],
      ]);
    });

    it("동의가 필요한 알림(체크인 리마인드)은 선택 동의가 없으면 건너뛴다", async () => {
      await enqueue(grad2, "checkin_reminder");
      await enqueue(grad, "checkin_reminder");
      const rows = await claim(NOON_KST);
      const byUser = Object.fromEntries(rows.map((r) => [r.user_id, r]));
      expect(byUser[grad2]).toMatchObject({
        decision: "skipped",
        reason: "no_consent",
      });
      expect(byUser[grad]).toMatchObject({ decision: "send" });
    });

    it("종결 상태 졸업생에게는 보내지 않는다", async () => {
      await t.sql(
        `update public.graduates set status = 'closed' where user_id = $1`,
        [grad2],
      );
      try {
        await enqueue(grad2, "application_result");
        const [row] = await claim(NOON_KST);
        expect(row).toMatchObject({ decision: "skipped", reason: "closed" });
      } finally {
        await t.sql(
          `update public.graduates set status = 'active' where user_id = $1`,
          [grad2],
        );
      }
    });

    it("앱 안 알림함 전용(in_app)은 메일 없이 바로 sent가 된다", async () => {
      const id = await enqueue(grad, "application_result", {
        channel: "in_app",
      });
      const [row] = await claim(NIGHT_KST);
      expect(row.decision).toBe("in_app");
      expect((await status(id)).status).toBe("sent");
    });
  });

  describe("결과 기록: 재시도와 반송", () => {
    const record = (id: string, result: string, reason: string | null = null) =>
      t.asService<{ s: string }>(
        `select public.record_notification_result($1, $2, $3, 'msg-1') as s`,
        [id, result, reason],
      );

    it("보냄은 sent와 sent_at을 남기고, 두 번 기록해도 같다", async () => {
      const id = await enqueue(grad, "application_result");
      expect((await record(id, "sent"))[0].s).toBe("sent");
      expect((await record(id, "failed"))[0].s).toBe("sent");
      const s = await status(id);
      expect(s.status).toBe("sent");
      expect(s.sent_at).not.toBeNull();
    });

    it("일시 실패는 3번까지 pending으로 두어 재시도하고, 4번째 실패에서 failed가 된다", async () => {
      const id = await enqueue(grad, "application_result");
      for (let i = 1; i <= 3; i += 1) {
        expect((await record(id, "failed", "http_500"))[0].s).toBe("pending");
        expect((await status(id)).retry_count).toBe(i);
      }
      // 재시도 대상으로 다시 골라진다
      expect((await claim(NOON_KST))[0].id).toBe(id);
      expect((await record(id, "failed", "http_500"))[0].s).toBe("failed");
      expect(await status(id)).toMatchObject({
        status: "failed",
        retry_count: 4,
        status_reason: "http_500",
      });
      expect(await claim(NOON_KST)).toHaveLength(0);
    });

    it("반송은 재시도하지 않고, 3회 누적이면 연락처 확인 필요 목록에 나온다", async () => {
      const ids = [
        await enqueue(grad2, "application_result"),
        await enqueue(grad2, "selection_result"),
      ];
      for (const id of ids)
        expect((await record(id, "bounced", "invalid_to"))[0].s).toBe("failed");

      const need = () =>
        t.asService<{ user_id: string; bounce_count: number }>(
          `select user_id, bounce_count from public.contact_check_needed()`,
        );
      expect(await need()).toHaveLength(0);

      // 보낸 뒤에 반송 통지가 와도 센다
      const third = await enqueue(grad2, "program_starting");
      await record(third, "sent");
      await record(third, "bounced");
      expect(await need()).toEqual([{ user_id: grad2, bounce_count: 3 }]);

      // 담당 상담사는 보고, 졸업생 본인·다른 사람은 못 본다
      const asCounselor = await t.asUser<{ user_id: string }>(
        counselor,
        `select user_id from public.contact_check_needed()`,
      );
      expect(asCounselor.map((r) => r.user_id)).toEqual([grad2]);
      const asGrad = await t.asUser(
        grad2,
        `select user_id from public.contact_check_needed()`,
      );
      expect(asGrad).toHaveLength(0);
    });

    it("잘못된 결과 값은 invalid_input, 없는 id는 not_found", async () => {
      const id = await enqueue(grad, "application_result");
      await expect(record(id, "delivered")).rejects.toThrow(/invalid_input/);
      await expect(
        record("00000000-0000-0000-0000-000000000000", "sent"),
      ).rejects.toThrow(/not_found/);
    });
  });

  it("클라이언트(졸업생·anon)는 발송 함수를 부를 수 없다", async () => {
    await expect(
      t.asUser(
        grad,
        `select * from public.claim_due_notifications(null, now())`,
      ),
    ).rejects.toThrow();
    await expect(
      t.asAnon(
        `select public.record_notification_result(gen_random_uuid(), 'sent')`,
      ),
    ).rejects.toThrow();
  });
});
