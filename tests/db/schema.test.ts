import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "./harness";

/** E1 스키마: 테이블·뷰·발행·설정 기본값·함수 보안 설정, 그리고 감사 로그 추가 전용 */

let t: TestDb;

beforeAll(async () => {
  t = await createTestDb();
});
afterAll(() => t.close());

const MVP_TABLES = [
  // 데이터 모델
  "users",
  "graduates",
  "checkins",
  "risk_scores",
  "programs",
  "wishlists",
  "applications",
  "application_events",
  "penalties",
  "job_postings",
  "recommendations",
  "counseling_sessions",
  "contacts",
  "employments",
  "notifications",
  "audit_logs",
  // 추가 테이블
  "graduate_roster",
  "counselor_slots",
  "checkin_drafts",
  "notification_prefs",
  "notification_templates",
  "appeals",
  "settings",
  "departments",
  "counselor_tasks",
  "ai_calls",
  // MVP부터 만드는 확장 테이블
  "status_history",
  "events",
  "job_runs",
  "feature_flags",
  // 임의 추가
  "program_operators",
];

describe("테이블과 RLS", () => {
  it("MVP 테이블이 모두 있고 RLS가 켜져 있다", async () => {
    const rows = await t.sql<{ relname: string; relrowsecurity: boolean }>(
      `select c.relname, c.relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relkind = 'r'`,
    );
    const byName = new Map(rows.map((r) => [r.relname, r.relrowsecurity]));
    for (const table of MVP_TABLES) {
      expect(byName.get(table), table).toBe(true);
    }
    // 테이블을 새로 만들면서 RLS를 빼먹지 않았는지
    expect(rows.filter((r) => !r.relrowsecurity)).toEqual([]);
  });

  it("로그인 전(anon)에게는 public 테이블·뷰 권한이 하나도 없다", async () => {
    const rows = await t.sql<{ relname: string }>(
      `select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relkind in ('r', 'v')
         and (has_table_privilege('anon', c.oid, 'select') or has_table_privilege('anon', c.oid, 'insert')
           or has_table_privilege('anon', c.oid, 'update') or has_table_privilege('anon', c.oid, 'delete'))`,
    );
    expect(rows).toEqual([]);
  });

  it("security definer 함수는 모두 search_path가 고정돼 있다", async () => {
    const rows = await t.sql<{ proname: string }>(
      `select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.prosecdef
         and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')`,
    );
    expect(rows).toEqual([]);
  });

  it("anon은 public 함수를 하나도 실행할 수 없다 (예외: 점검 안내용 site_status, 공개 기관 정보 institution_profile)", async () => {
    // 예외 목록: 로그인 전에도 보여야 하는 점검 모드 안내 (X14, 20261217004000_ext_ops_advanced.sql),
    // 랜딩·로그인 화면의 학교 이름·로고·부서 연락처 (X13, 20261218007000_institution_profile.sql)
    const rows = await t.sql<{ proname: string }>(
      `select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and has_function_privilege('anon', p.oid, 'execute')
         and p.proname not in ('site_status', 'institution_profile')`,
    );
    expect(rows).toEqual([]);
  });

  it("applications는 (program_id, graduate_id) 중복 신청을 막는다", async () => {
    const uid = await t.createAuthUser("dup-app@example.test");
    await t.sql(
      `insert into public.graduates (user_id, student_no) values ($1, 'S0000001')`,
      [uid],
    );
    const [{ id }] = await t.sql<{ id: string }>(
      `insert into public.programs (type, title, selection_type, capacity, apply_opens_at, apply_closes_at)
       values ('camp', '가상', 'first_come', 1, now(), now() + interval '1 day') returning id`,
    );
    await t.sql(
      `insert into public.applications (program_id, graduate_id, status) values ($1, $2, 'confirmed')`,
      [id, uid],
    );
    await expect(
      t.sql(
        `insert into public.applications (program_id, graduate_id, status) values ($1, $2, 'waitlisted')`,
        [id, uid],
      ),
    ).rejects.toThrow(/duplicate key/);
  });

  it("notifications는 (user_id, type, target_id)로 두 번 보내지 않는다 (target_id가 없어도)", async () => {
    const uid = await t.createAuthUser("dup-noti@example.test");
    await t.sql(
      `insert into public.notifications (user_id, type, target_id) values ($1, 'welcome', null)`,
      [uid],
    );
    await expect(
      t.sql(
        `insert into public.notifications (user_id, type, target_id) values ($1, 'welcome', null)`,
        [uid],
      ),
    ).rejects.toThrow(/duplicate key/);
  });

  it("체크인 희망 직무는 최대 3개, 마음 상태는 1~5", async () => {
    const uid = await t.createAuthUser("ck@example.test");
    await t.sql(
      `insert into public.graduates (user_id, student_no) values ($1, 'S0000002')`,
      [uid],
    );
    await expect(
      t.sql(
        `insert into public.checkins (graduate_id, status, desired_jobs) values ($1, 'job_seeking', '{a,b,c,d}')`,
        [uid],
      ),
    ).rejects.toThrow(/check constraint/);
    await expect(
      t.sql(
        `insert into public.checkins (graduate_id, status, mood) values ($1, 'job_seeking', 6)`,
        [uid],
      ),
    ).rejects.toThrow(/check constraint/);
  });
});

describe("program_stats 뷰와 Realtime", () => {
  it("설계서 컬럼을 가진다", async () => {
    const rows = await t.sql<{ column_name: string }>(
      `select column_name from information_schema.columns where table_schema = 'public' and table_name = 'program_stats'`,
    );
    expect(rows.map((r) => r.column_name)).toEqual(
      expect.arrayContaining([
        "program_id",
        "wish_count",
        "applied_count",
        "confirmed_count",
        "waitlist_count",
        "capacity",
        "ratio",
      ]),
    );
  });

  it("바탕 테이블이 supabase_realtime 발행에 들어 있다", async () => {
    const rows = await t.sql<{ tablename: string }>(
      `select tablename from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' order by tablename`,
    );
    expect(rows.map((r) => r.tablename)).toEqual([
      "applications",
      "programs",
      "wishlists",
    ]);
  });
});

describe("settings 기본값", () => {
  it("설계서 숫자가 들어 있다", async () => {
    const rows = await t.sql<{ key: string; value: unknown }>(
      `select key, value from public.settings`,
    );
    const s = Object.fromEntries(rows.map((r) => [r.key, r.value]));
    expect(s["risk.weights"]).toEqual({
      unemployed_6m: 2,
      unemployed_12m: 3,
      no_response_60d: 2,
      mood_low: 3,
      resting: 2,
      no_counseling: 1,
    });
    expect(s["risk.thresholds"]).toEqual({ caution: 3, urgent: 6 });
    expect(s["selection.weights"]).toMatchObject({
      job_match_max: 40,
      eligibility_max: 20,
      unemployed_period_max: 20,
      unemployed_period_step_points: 5,
      recent_engagement_max: 20,
      recent_selective_penalty: -10,
    });
    expect(s["application.selective_limit"]).toBe(3);
    expect(s["application.confirm_hours"]).toBe(48);
    expect(s["application.cancel_deadline_days"]).toBe(3);
    expect(s["reminder.checkin_days"]).toBe(30);
    expect(typeof s["ai.daily_call_limit"]).toBe("number");
  });

  it("기능 스위치 기본값이 있다", async () => {
    const rows = await t.sql<{ name: string; enabled: boolean }>(
      `select name, enabled from public.feature_flags`,
    );
    expect(rows).toContainEqual({ name: "ai_summary", enabled: true });
    expect(rows).toContainEqual({ name: "kakao_alimtalk", enabled: false });
  });
});

describe("감사 로그는 추가만 된다", () => {
  let id: number;

  beforeAll(async () => {
    const [row] = await t.asService<{ id: number }>(
      `insert into public.audit_logs (actor_id, action, target_id) values (null, 'test_event', 'x') returning id`,
    );
    id = row.id;
  });

  it("service_role도 수정·삭제할 수 없다", async () => {
    await expect(
      t.asService(
        `update public.audit_logs set action = 'changed' where id = $1`,
        [id],
      ),
    ).rejects.toThrow(/permission denied/);
    await expect(
      t.asService(`delete from public.audit_logs where id = $1`, [id]),
    ).rejects.toThrow(/permission denied/);
    await expect(t.asService(`truncate public.audit_logs`)).rejects.toThrow(
      /permission denied/,
    );
  });

  it("테이블 소유자도 트리거에 막힌다", async () => {
    await expect(
      t.sql(`update public.audit_logs set action = 'changed' where id = $1`, [
        id,
      ]),
    ).rejects.toThrow("audit_logs_append_only");
    await expect(
      t.sql(`delete from public.audit_logs where id = $1`, [id]),
    ).rejects.toThrow("audit_logs_append_only");
    await expect(t.sql(`truncate public.audit_logs`)).rejects.toThrow(
      "audit_logs_append_only",
    );
    expect(
      await t.sql(`select action from public.audit_logs where id = $1`, [id]),
    ).toEqual([{ action: "test_event" }]);
  });

  it("log_audit은 상담사·관리자만 부를 수 있고 actor_id는 호출자로 고정된다", async () => {
    const c = await t.createAuthUser("audit-c@example.test");
    await t.sql(`update public.users set role = 'counselor' where id = $1`, [
      c,
    ]);
    const g = await t.createAuthUser("audit-g@example.test");
    await t.asUser(
      c,
      `select public.log_audit('export', 'report:dept', '{"reason":"월간 보고"}')`,
    );
    expect(
      await t.sql(
        `select actor_id, detail from public.audit_logs where action = 'export'`,
      ),
    ).toEqual([{ actor_id: c, detail: { reason: "월간 보고" } }]);
    await expect(
      t.asUser(g, `select public.log_audit('export')`),
    ).rejects.toThrow("forbidden");
  });
});
