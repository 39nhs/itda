import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { JobDb } from "@/lib/jobs/db";
import { dispatchDueNotifications } from "@/lib/notify/dispatch";
import { createResendSender } from "@/lib/notify/resend";
import { DELIVERY_SKIP_REASONS } from "@/lib/support/inbox";
import { PREF_TYPES } from "@/lib/support/prefs";
import { createTestDb, type TestDb } from "./harness";
import { createGraduate, createStaff } from "./fixtures";
import { call } from "./staff-fixtures";

/** 졸업생 지원 화면의 DB 부분 (20261216003000): 알림 수신 설정, 알림함 읽음 처리, 증빙 파일 저장소 권한 */

let t: TestDb;
let c1: string;
let seq = 0;

async function grad() {
  seq += 1;
  return createGraduate(t, {
    email: `sup-${seq}@example.test`,
    name: `가상 지원${seq}`,
    studentNo: `SP${String(seq).padStart(6, "0")}`,
    dept: "가상학과",
    counselorId: c1,
  });
}

async function addNotification(
  userId: string,
  type: string,
  opts: {
    status?: string;
    reason?: string;
    minutesFromNow?: number;
    targetId?: string;
  } = {},
) {
  const [{ id }] = await t.sql<{ id: string }>(
    `insert into public.notifications (user_id, type, target_id, status, scheduled_at, status_reason)
     values ($1, $2, $3, $4, now() + make_interval(mins => $5), $6) returning id`,
    [
      userId,
      type,
      opts.targetId ?? `${type}:${Math.random()}`,
      opts.status ?? "sent",
      opts.minutesFromNow ?? -5,
      opts.reason ?? null,
    ],
  );
  return id;
}

/** 발송 작업이 쓰는 RPC 창구를 PGlite에 붙인다 (행을 돌려주는 함수는 배열, 나머지는 값 하나) */
const ROW_FUNCTIONS = [
  "claim_due_notifications",
  "notification_template_overrides",
];
const jobDb: JobDb = {
  async rpc<R>(fn: string, args: Record<string, unknown> = {}) {
    const named = Object.keys(args)
      .map((key, i) => key + " => $" + (i + 1))
      .join(", ");
    const invoke = "public." + fn + "(" + named + ")";
    const params = Object.values(args);
    if (ROW_FUNCTIONS.includes(fn))
      return (await t.asService("select * from " + invoke, params)) as R;
    const rows = await t.asService<{ r: unknown }>(
      "select " + invoke + " as r",
      params,
    );
    return rows[0]?.r as R;
  },
  async insert() {
    throw new Error("쓰지 않음");
  },
};

beforeAll(async () => {
  t = await createTestDb();
  c1 = await createStaff(t, "sup-c1@example.test", "counselor", "상담사 하나");
});
afterAll(() => t.close());

describe("update_notification_prefs", () => {
  it("settings의 끌 수 있는 type 목록이 화면 묶음(lib/support/prefs.ts)과 같다", async () => {
    const [row] = await t.sql<{ value: string[] }>(
      `select value from public.settings where key = 'notify.graduate_pref_types'`,
    );
    expect([...row.value].sort()).toEqual([...PREF_TYPES].sort());
  });

  it("본인 설정을 덮어쓰고 전체 설정을 돌려준다. 같은 요청을 두 번 보내도 같다", async () => {
    const g = await grad();
    const first = await call(t, g, "update_notification_prefs($1)", [
      JSON.stringify({ checkin_reminder: false, apply_open_soon: true }),
    ]);
    expect(first.prefs).toEqual({
      checkin_reminder: false,
      apply_open_soon: true,
    });
    const again = await call(t, g, "update_notification_prefs($1)", [
      JSON.stringify({ checkin_reminder: false, apply_open_soon: true }),
    ]);
    expect(again).toEqual(first);
    const second = await call(t, g, "update_notification_prefs($1)", [
      JSON.stringify({ checkin_reminder: true }),
    ]);
    expect(second.prefs).toEqual({
      checkin_reminder: true,
      apply_open_soon: true,
    });
    const rows = await t.sql(
      `select type, enabled from public.notification_prefs where user_id = $1 order by type`,
      [g],
    );
    expect(rows).toEqual([
      { type: "apply_open_soon", enabled: true },
      { type: "checkin_reminder", enabled: true },
    ]);
  });

  it("목록에 없는 type, boolean이 아닌 값, 객체가 아닌 인자는 invalid_input", async () => {
    const g = await grad();
    for (const bad of [
      { waitlist_promoted: false },
      { checkin_reminder: "no" },
      ["checkin_reminder"],
    ]) {
      await expect(
        call(t, g, "update_notification_prefs($1)", [JSON.stringify(bad)]),
      ).rejects.toThrow(/invalid_input/);
    }
  });

  it("'all'을 끄면 연락 중단으로 종결되고, 다시 켜도 상태는 그대로다", async () => {
    const g = await grad();
    await call(t, g, "update_notification_prefs($1)", [
      JSON.stringify({ all: false }),
    ]);
    const [a] = await t.sql<{ status: string }>(
      `select status from public.graduates where user_id = $1`,
      [g],
    );
    expect(a.status).toBe("closed");
    const r = await call(t, g, "update_notification_prefs($1)", [
      JSON.stringify({ all: true }),
    ]);
    expect(r.prefs).toEqual({ all: true });
    const [b] = await t.sql<{ status: string }>(
      `select status from public.graduates where user_id = $1`,
      [g],
    );
    expect(b.status).toBe("closed");
  });

  it("상담사와 로그인하지 않은 사용자는 부를 수 없다", async () => {
    await expect(
      call(t, c1, "update_notification_prefs($1)", [
        JSON.stringify({ checkin_reminder: false }),
      ]),
    ).rejects.toThrow(/forbidden/);
    await expect(
      t.asAnon(`select public.update_notification_prefs('{}'::jsonb)`),
    ).rejects.toThrow(/permission denied/);
  });

  it("졸업생은 notification_prefs에 직접 쓸 수 없다 (RPC로만)", async () => {
    const g = await grad();
    await expect(
      t.asUser(
        g,
        `insert into public.notification_prefs (user_id, type, enabled) values ($1, 'checkin_reminder', false)`,
        [g],
      ),
    ).rejects.toThrow(/permission denied/);
  });
});

describe("mark_notifications_read", () => {
  it("졸업생은 notifications의 read_at을 직접 고칠 수 없다 (그래서 RPC가 필요)", async () => {
    const g = await grad();
    const id = await addNotification(g, "counseling_booked");
    await expect(
      t.asUser(
        g,
        `update public.notifications set read_at = now() where id = $1`,
        [id],
      ),
    ).rejects.toThrow(/permission denied/);
  });

  it("고른 알림만 읽음 처리하고, 다시 보내도 처음 읽은 시각을 유지한다", async () => {
    const g = await grad();
    const a = await addNotification(g, "counseling_booked");
    const b = await addNotification(g, "waitlist_moved");
    const r = await call(t, g, "mark_notifications_read($1)", [[a]]);
    expect(r).toEqual({ updated: 1, unread: 1 });
    const [{ read_at: first }] = await t.sql<{ read_at: Date }>(
      `select read_at from public.notifications where id = $1`,
      [a],
    );
    expect(first).not.toBeNull();
    const again = await call(t, g, "mark_notifications_read($1)", [[a]]);
    expect(again).toEqual({ updated: 0, unread: 1 });
    const [{ read_at: still }] = await t.sql<{ read_at: Date }>(
      `select read_at from public.notifications where id = $1`,
      [a],
    );
    expect(still).toEqual(first);
    const [{ read_at: other }] = await t.sql<{ read_at: Date | null }>(
      `select read_at from public.notifications where id = $1`,
      [b],
    );
    expect(other).toBeNull();
  });

  it("인자가 없으면 본인의 안 읽은 알림 전부. 남의 알림 id는 무시한다", async () => {
    const g = await grad();
    const other = await grad();
    await addNotification(g, "counseling_booked");
    await addNotification(g, "waitlist_moved");
    const theirs = await addNotification(other, "counseling_booked");
    const r1 = await call(t, g, "mark_notifications_read($1)", [[theirs]]);
    expect(r1.updated).toBe(0);
    const r2 = await call(t, g, "mark_notifications_read()");
    expect(r2).toEqual({ updated: 2, unread: 0 });
    const [{ read_at }] = await t.sql<{ read_at: Date | null }>(
      `select read_at from public.notifications where id = $1`,
      [theirs],
    );
    expect(read_at).toBeNull();
  });

  it("안 읽은 수에는 아직 예약 시각 전이거나 건너뛴 알림을 세지 않는다", async () => {
    const g = await grad();
    await addNotification(g, "counseling_booked");
    await addNotification(g, "counseling_reminder_day_before", {
      status: "pending",
      minutesFromNow: 600,
    });
    await addNotification(g, "checkin_reminder", { status: "skipped" });
    const r = await call(t, g, "mark_notifications_read($1)", [[]]);
    expect(r).toEqual({ updated: 0, unread: 1 });
  });

  it("모두 읽음은 아직 오지 않은 알림을 읽음으로 바꾸지 않는다", async () => {
    const g = await grad();
    await addNotification(g, "counseling_booked");
    const later = await addNotification(g, "counseling_reminder_day_before", {
      status: "pending",
      minutesFromNow: 600,
    });
    const r = await call(t, g, "mark_notifications_read()");
    expect(r).toEqual({ updated: 1, unread: 0 });
    const [{ read_at }] = await t.sql<{ read_at: Date | null }>(
      `select read_at from public.notifications where id = $1`,
      [later],
    );
    expect(read_at).toBeNull();
  });

  it("메일을 보낼 수단이 없어 건너뛴 알림은 알림함에 남는다", async () => {
    const g = await grad();
    for (const reason of DELIVERY_SKIP_REASONS)
      await addNotification(g, "waitlist_promoted", {
        status: "skipped",
        reason,
      });
    const r = await call(t, g, "mark_notifications_read($1)", [[]]);
    expect(r).toEqual({ updated: 0, unread: DELIVERY_SKIP_REASONS.length });
  });

  it("본인이 껐거나 기한이 지나 건너뛴 알림은 계속 숨긴다", async () => {
    const g = await grad();
    for (const reason of [
      "pref_off",
      "contact_stopped",
      "closed",
      "no_consent",
      "expired",
      "inactive",
    ])
      await addNotification(g, "checkin_reminder", {
        status: "skipped",
        reason,
      });
    const r = await call(t, g, "mark_notifications_read($1)", [[]]);
    expect(r).toEqual({ updated: 0, unread: 0 });
  });

  it("메일 키 없이 발송 작업이 돌아도 대기 승격 알림이 남는다", async () => {
    const g = await grad();
    const id = await addNotification(g, "waitlist_promoted", {
      status: "pending",
    });
    await dispatchDueNotifications({
      db: jobDb,
      sender: createResendSender({ apiKey: null, from: "a", appEnv: "local" }),
      appUrl: "http://localhost:3000",
    });
    const [row] = await t.sql<{ status: string; status_reason: string }>(
      `select status, status_reason from public.notifications where id = $1`,
      [id],
    );
    expect(row).toEqual({ status: "skipped", status_reason: "no_api_key" });
    const r = await call(t, g, "mark_notifications_read($1)", [[]]);
    expect(r.unread).toBe(1);
  });

  it("로그인하지 않으면 부를 수 없다", async () => {
    await expect(
      t.asAnon(`select public.mark_notifications_read(null)`),
    ).rejects.toThrow(/permission denied/);
  });
});

describe("증빙 파일 저장소 (proofs 버킷)", () => {
  it("비공개 버킷이다", async () => {
    const [b] = await t.sql<{ public: boolean }>(
      `select public from storage.buckets where id = 'proofs'`,
    );
    expect(b.public).toBe(false);
  });

  it("본인 uid 폴더에만 올리고, 본인 파일만 읽는다", async () => {
    const g = await grad();
    const other = await grad();
    await t.asUser(
      g,
      `insert into storage.objects (bucket_id, name, owner) values ('proofs', $1, $2)`,
      [`${g}/employment/a.pdf`, g],
    );
    await expect(
      t.asUser(
        g,
        `insert into storage.objects (bucket_id, name, owner) values ('proofs', $1, $2)`,
        [`${other}/employment/b.pdf`, g],
      ),
    ).rejects.toThrow(/row-level security/);
    const mine = await t.asUser(
      g,
      `select name from storage.objects where bucket_id = 'proofs'`,
    );
    expect(mine).toEqual([{ name: `${g}/employment/a.pdf` }]);
    const theirs = await t.asUser(
      other,
      `select name from storage.objects where bucket_id = 'proofs'`,
    );
    expect(theirs).toEqual([]);
  });

  it("로그인하지 않은 사용자는 올릴 수 없다", async () => {
    await expect(
      t.asAnon(
        `insert into storage.objects (bucket_id, name) values ('proofs', 'x/a.pdf')`,
      ),
    ).rejects.toThrow(/row-level security/);
  });
});
