import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "./harness";

/**
 * 파기는 한 번에 하나씩 (20261219007000). PGlite는 연결이 하나라 동시 실행을 재현하지 못하므로,
 * 세 함수가 다른 일보다 먼저 같은 잠금을 잡는지 본문으로 확인한다.
 */
let t: TestDb;
beforeAll(async () => {
  t = await createTestDb();
});
afterAll(() => t.close());

describe("파기 잠금", () => {
  it.each(["delete_my_account", "admin_delete_graduate", "purge_expired_data"])(
    "%s는 본문 맨 앞에서 erasure_lock을 부른다",
    async (name) => {
      const [{ src }] = await t.sql<{ src: string }>(
        `select prosrc as src from pg_proc where proname = $1 and pronamespace = 'public'::regnamespace`,
        [name],
      );
      const body = src.slice(src.indexOf("\nbegin\n") + 7).trimStart();
      expect(body).toMatch(/^-- [^\n]*\n\s*perform public\.erasure_lock\(\);/);
    },
  );

  it("잠금 함수는 로그인한 사용자가 직접 부를 수 없다", async () => {
    const uid = await t.createAuthUser("lock@example.test");
    await expect(t.asUser(uid, `select public.erasure_lock()`)).rejects.toThrow(
      /permission denied/,
    );
  });
});
