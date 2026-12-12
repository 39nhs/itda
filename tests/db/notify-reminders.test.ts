import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createGraduate } from "./fixtures";
import { createTestDb, type TestDb } from "./harness";

/**
 * 체크인 리마인드 대상 (설계서 알림 정책): 마지막 체크인 30일 뒤(군 복무·해외 체류 90일, 휴식 60일),
 * 첫 리마인드 7일 뒤 무응답이면 재발송 1회만. 연락 빈도: 격주 14일, 필요할 때만이면 보내지 않음(임의).
 *
 * E4·E23 마이그레이션(graduates.next_checkin_at)이 합쳐진 DB에서는 그 값을 기준으로 고른다. 이 테스트는
 * 체크인을 직접 넣으므로, 그 컬럼이 있으면 E4의 compute_next_checkin_at으로 다시 계산해 두 경우 모두 같은 결과를 기대한다.
 */
describe("체크인 리마인드 대상", () => {
  let t: TestDb;
  let g30: string;
  let g90: string;
  let gNew: string;
  const NOW = "2027-01-31 01:00:00+00"; // 한국 시간 2027-01-31 10:00

  /** next_checkin_at이 있는 DB면 submit_checkin이 하듯 다시 계산한다 */
  const sync = async () => {
    const [{ has }] = await t.sql<{ has: boolean }>(
      `select exists (select 1 from information_schema.columns
                       where table_schema = 'public' and table_name = 'graduates' and column_name = 'next_checkin_at') as has`,
    );
    if (has)
      await t.sql(
        `update public.graduates set next_checkin_at = public.compute_next_checkin_at(user_id, status)`,
      );
  };

  const targets = async () => {
    await sync();
    return (
      await t.asService<{
        graduate_id: string;
        type: string;
        target_id: string;
        cycle_days: number;
      }>(
        `select graduate_id, type, target_id, cycle_days from public.checkin_reminder_targets($1)
          order by graduate_id, type`,
        [NOW],
      )
    ).map((r) => ({ ...r }));
  };

  const checkin = async (uid: string, status: string, at: string) =>
    (
      await t.sql<{ id: string }>(
        `insert into public.checkins (graduate_id, status, created_at) values ($1, $2, $3) returning id`,
        [uid, status, at],
      )
    )[0].id;

  beforeAll(async () => {
    t = await createTestDb();
    const mk = (n: number) =>
      createGraduate(t, {
        email: `rem-${n}@example.test`,
        name: `테스트 리마인드${n}`,
        studentNo: `R000000${n}`,
        dept: "가상학과",
        counselorId: null,
      });
    g30 = await mk(1);
    g90 = await mk(2);
    gNew = await mk(3);
    // 테스트 데이터 준비용: E23 상태 전이표 검사를 이 세션에서 끈다 (없는 설정이면 무시됨)
    await t.sql(
      `select set_config('itda.skip_status_transition_check', 'on', false)`,
    );
  });
  afterAll(() => t.close());

  beforeEach(async () => {
    await t.sql(`delete from public.notifications`);
    await t.sql(`delete from public.checkins`);
    // 가입한 지 오래되지 않은 사람(gNew)은 체크인 없이도 대상이 아니게 한다
    await t.sql(
      `update public.graduates set created_at = '2027-01-20', status = 'active',
              contact_prefs = '{"channel": "email", "frequency": "monthly"}'`,
    );
  });

  it("마지막 체크인 30일이 지난 사람만 대상이다 (29일은 아님)", async () => {
    const id = await checkin(g30, "job_seeking", "2027-01-01 00:00:00+00"); // 30일+1시간 전
    await checkin(g90, "job_seeking", "2027-01-02 02:00:00+00"); // 29일 전
    expect(await targets()).toEqual([
      {
        graduate_id: g30,
        type: "checkin_reminder",
        target_id: `checkin_reminder:${id}`,
        cycle_days: 30,
      },
    ]);
  });

  it("군 복무·해외 체류면 90일, 휴식이면 60일 주기다", async () => {
    await checkin(g30, "military", "2026-12-01 00:00:00+00"); // 61일 전 → 아직
    await checkin(g90, "abroad", "2026-11-01 00:00:00+00"); // 91일 전 → 대상
    await checkin(gNew, "resting", "2026-12-01 00:00:00+00"); // 61일 전 → 대상(60일)
    const rows = await targets();
    const byUser = Object.fromEntries(
      rows.map((r) => [r.graduate_id, r.cycle_days]),
    );
    expect(byUser).toEqual({ [g90]: 90, [gNew]: 60 });
  });

  it("체크인이 없으면 가입 시각부터 센다", async () => {
    await t.sql(
      `update public.graduates set created_at = '2026-12-20' where user_id = $1`,
      [gNew],
    );
    expect(await targets()).toEqual([
      {
        graduate_id: gNew,
        type: "checkin_reminder",
        target_id: "checkin_reminder:signup",
        cycle_days: 30,
      },
    ]);
  });

  it("취업·종결 상태와 비활성 계정은 대상이 아니다", async () => {
    await checkin(g30, "job_seeking", "2026-12-01 00:00:00+00");
    await checkin(g90, "job_seeking", "2026-12-01 00:00:00+00");
    await checkin(gNew, "job_seeking", "2026-12-01 00:00:00+00");
    await t.sql(
      `update public.graduates set status = 'employed' where user_id = $1`,
      [g30],
    );
    await t.sql(
      `update public.graduates set status = 'closed' where user_id = $1`,
      [g90],
    );
    await t.sql(`update public.users set is_active = false where id = $1`, [
      gNew,
    ]);
    try {
      expect(await targets()).toEqual([]);
    } finally {
      await t.sql(`update public.users set is_active = true where id = $1`, [
        gNew,
      ]);
    }
  });

  it("같은 회차에는 한 번만 예약하고, 보낸 지 7일이 지나도 체크인이 없으면 재발송 1회만", async () => {
    const id = await checkin(g30, "job_seeking", "2026-12-01 00:00:00+00");
    const enqueue = async () => {
      await sync();
      return (
        await t.asService<{ n: number }>(
          `select public.enqueue_checkin_reminders($1) as n`,
          [NOW],
        )
      )[0].n;
    };

    expect(await enqueue()).toBe(1);
    expect(await enqueue()).toBe(0); // 이미 예약됨

    // 아직 보내지 않았으면(pending) 재발송 대상이 아니다
    expect(await targets()).toEqual([]);

    // 6일 전에 보냄 → 아직
    await t.sql(
      `update public.notifications set status = 'sent', sent_at = '2027-01-25 02:00:00+00' where type = 'checkin_reminder'`,
    );
    expect(await targets()).toEqual([]);

    // 8일 전에 보냄 → 재발송 대상
    await t.sql(
      `update public.notifications set sent_at = '2027-01-23 00:00:00+00' where type = 'checkin_reminder'`,
    );
    expect(await targets()).toEqual([
      {
        graduate_id: g30,
        type: "checkin_reminder_resend",
        target_id: `checkin_reminder:${id}`,
        cycle_days: 30,
      },
    ]);
    expect(await enqueue()).toBe(1);
    expect(await enqueue()).toBe(0); // 재발송은 1회만
    const rows = await t.sql<{ type: string }>(
      `select type from public.notifications order by type`,
    );
    expect(rows.map((r) => r.type)).toEqual([
      "checkin_reminder",
      "checkin_reminder_resend",
    ]);
  });

  it("새로 체크인하면 새 회차가 시작돼 이전 회차의 재발송은 나가지 않는다", async () => {
    await checkin(g30, "job_seeking", "2026-12-01 00:00:00+00");
    await sync();
    await t.asService(`select public.enqueue_checkin_reminders($1)`, [NOW]);
    await t.sql(
      `update public.notifications set status = 'sent', sent_at = '2027-01-01 00:00:00+00' where type = 'checkin_reminder'`,
    );
    await checkin(g30, "job_seeking", "2027-01-20 00:00:00+00");
    expect(await targets()).toEqual([]);
  });

  it("연락 빈도: 격주면 14일 뒤, 필요할 때만이면 정기 리마인드를 보내지 않는다", async () => {
    await checkin(g30, "job_seeking", "2027-01-15 00:00:00+00"); // 16일 전
    await checkin(g90, "job_seeking", "2026-12-01 00:00:00+00"); // 61일 전
    await t.sql(
      `update public.graduates set contact_prefs = '{"channel": "email", "frequency": "biweekly"}' where user_id = $1`,
      [g30],
    );
    await t.sql(
      `update public.graduates set contact_prefs = '{"channel": "email", "frequency": "as_needed"}' where user_id = $1`,
      [g90],
    );
    const rows = (await targets()).filter((r) => r.graduate_id !== gNew);
    expect(rows.map((r) => [r.graduate_id, r.cycle_days])).toEqual([[g30, 14]]);
  });

  it("주기 숫자는 settings에서 읽는다", async () => {
    await t.sql(
      `update public.settings set value = '10' where key = 'reminder.checkin_days'`,
    );
    try {
      await checkin(g30, "job_seeking", "2027-01-20 00:00:00+00"); // 11일 전
      const mine = (await targets()).filter((r) => r.graduate_id === g30);
      expect(mine.map((r) => r.cycle_days)).toEqual([10]);
    } finally {
      await t.sql(
        `update public.settings set value = '30' where key = 'reminder.checkin_days'`,
      );
    }
  });
});
