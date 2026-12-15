import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { JobDb } from "@/lib/jobs/db";
import { finishErasures, type ErasureBackend } from "@/lib/security/erasure";
import { createGraduate } from "./fixtures";
import { createTestDb, type TestDb } from "./harness";

/**
 * 탈퇴·파기 뒤 정리 (20261219004000): 올린 파일은 3~6개월 보관한 뒤 지우고, 실패하면 성공할 때까지 다시 한다.
 */

let t: TestDb;
let seq = 0;
/** 작업이 도는 시각 (지금부터 며칠 뒤) */
let daysLater = 0;

const db: JobDb = {
  async rpc<R>(fn: string, args: Record<string, unknown> = {}) {
    if (fn === "erasure_cleanups_due")
      return (await t.asService(
        `select * from public.erasure_cleanups_due($1, now() + make_interval(days => $2))`,
        [args.p_limit, daysLater],
      )) as R;
    await t.asService(`select public.record_erasure_cleanup($1, $2, $3, $4)`, [
      args.p_user_id,
      args.p_auth_done,
      args.p_files_done,
      args.p_error,
    ]);
    return null as R;
  },
  async insert() {},
};

async function purged(): Promise<string> {
  seq += 1;
  const id = await createGraduate(t, {
    email: `er-${seq}@example.test`,
    name: `가상 정리${seq}`,
    studentNo: `ER00000${seq}`,
    dept: "가상학과",
    counselorId: null,
  });
  await t.sql(`select public.anonymize_graduates(array[$1::uuid])`, [id]);
  return id;
}

/** 가짜 저장소: 사람마다 파일 두 개 */
function storage(ids: string[], over: Partial<ErasureBackend> = {}) {
  const files = new Set(
    ids.flatMap((id) => [`${id}/resumes/a.pdf`, `${id}/employment/b.jpg`]),
  );
  const auth: string[] = [];
  const backend: ErasureBackend = {
    async listFolder(prefix) {
      const names = new Map<string, boolean>();
      for (const f of files)
        if (f.startsWith(`${prefix}/`)) {
          const rest = f.slice(prefix.length + 1).split("/");
          names.set(rest[0], rest.length > 1);
        }
      return [...names].map(([name, isFolder]) => ({ name, isFolder }));
    },
    async removeFiles(paths) {
      paths.forEach((p) => files.delete(p));
      return { error: null };
    },
    async deleteAuthUser(id) {
      auth.push(id);
      return { error: null };
    },
    ...over,
  };
  return { backend, files, auth };
}

const setMonths = (n: number) =>
  t.sql(
    `update public.settings set value = to_jsonb($1::int) where key = 'retention.file_months'`,
    [n],
  );

beforeAll(async () => {
  t = await createTestDb();
});
afterAll(() => t.close());

describe("올린 파일 보관과 정리", () => {
  it("계정은 바로 지우고, 파일은 보관 기간이 끝나기 전에는 건드리지 않는다", async () => {
    const id = await purged();
    const s = storage([id]);
    daysLater = 0;
    expect(await finishErasures(db, s.backend)).toMatchObject({
      authDeleted: 1,
      filesDeleted: 0,
      failed: 0,
    });
    expect(s.files.size).toBe(2);
    daysLater = 170;
    expect(await finishErasures(db, s.backend)).toMatchObject({ processed: 0 });
    expect(s.files.size).toBe(2);

    daysLater = 190;
    expect(await finishErasures(db, s.backend)).toMatchObject({
      authDeleted: 0,
      filesDeleted: 2,
    });
    expect(s.files.size).toBe(0);
    expect(await finishErasures(db, s.backend)).toMatchObject({ processed: 0 });
  });

  it("저장소 목록을 읽지 못하면 끝난 것으로 치지 않고 다음에 다시 한다", async () => {
    const id = await purged();
    const broken = storage([id], {
      listFolder: async () => {
        throw new Error("list: timeout");
      },
    });
    daysLater = 190;
    expect(await finishErasures(db, broken.backend)).toMatchObject({
      filesDeleted: 0,
      failed: 1,
    });
    const [row] = await t.sql<{ last_error: string; done: boolean }>(
      `select last_error, files_deleted_at is not null as done from public.erasure_cleanups where user_id = $1`,
      [id],
    );
    expect(row).toEqual({ last_error: "list: timeout", done: false });

    const ok = storage([id]);
    expect(await finishErasures(db, ok.backend)).toMatchObject({
      filesDeleted: 2,
      failed: 0,
    });
  });

  it("한 사람이 실패해도 다른 사람은 정리한다", async () => {
    const [bad, good] = [await purged(), await purged()];
    const s = storage([bad, good]);
    const del = s.backend.deleteAuthUser;
    s.backend.deleteAuthUser = async (id) =>
      id === bad ? { error: "boom" } : del(id);
    daysLater = 0;
    expect(await finishErasures(db, s.backend)).toMatchObject({
      authDeleted: 1,
      failed: 1,
    });
    expect(s.auth).toEqual([good]);
  });

  it("보관 기간은 설정에서 읽되 3~6개월을 벗어나지 않는다", async () => {
    const months = async () =>
      (
        await t.sql<{ m: number }>(`select public.retention_file_months() as m`)
      )[0].m;
    for (const [set, want] of [
      [1, 3],
      [4, 4],
      [12, 6],
      [6, 6],
    ]) {
      await setMonths(set);
      expect(await months()).toBe(want);
    }
  });

  it("보존 기간 파기(purge_expired_data)도 파일 정리를 예약한다", async () => {
    seq += 1;
    const id = await createGraduate(t, {
      email: `er-${seq}@example.test`,
      name: "가상 만료",
      studentNo: `ER00000${seq}`,
      dept: "가상학과",
      counselorId: null,
    });
    await t.sql(`update public.users set is_active = false where id = $1`, [
      id,
    ]);
    await t.sql(`select public.purge_expired_data()`);
    expect(
      await t.sql(
        `select 1 from public.erasure_cleanups where user_id = $1 and files_deleted_at is null`,
        [id],
      ),
    ).toHaveLength(1);
  });

  it("졸업생과 로그인 전 사용자는 목록을 볼 수도, 결과를 적을 수도 없다", async () => {
    const uid = await t.createAuthUser("er-x@example.test");
    for (const sql of [
      `select * from public.erasure_cleanups`,
      `select * from public.erasure_cleanups_due(10)`,
      `select public.record_erasure_cleanup(gen_random_uuid(), true, true)`,
    ]) {
      await expect(t.asUser(uid, sql)).rejects.toThrow(/permission denied/);
      await expect(t.asAnon(sql)).rejects.toThrow(/permission denied/);
    }
  });
});
