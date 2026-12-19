import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "./harness";
import { JOB_NAMES } from "@/lib/jobs/registry";

describe("예약 작업 목록 (확장 작업 합침)", () => {
  let t: TestDb;
  beforeAll(async () => {
    t = await createTestDb();
  });
  afterAll(() => t.close());

  it("서버 실행기가 아는 작업은 모두 DB job_kind도 안다", async () => {
    for (const name of JOB_NAMES) {
      const [row] = await t.sql<{ kind: string | null }>(
        `select public.job_kind($1) as kind`,
        [name],
      );
      expect(row.kind, name).not.toBeNull();
    }
  });

  it("확장 작업 3개가 SQL 작업으로 등록돼 있다", async () => {
    for (const name of [
      "purge_expired_invites",
      "students_lifecycle",
      "policies_review_check",
    ]) {
      const [row] = await t.sql<{ kind: string }>(
        `select public.job_kind($1) as kind`,
        [name],
      );
      expect(row.kind).toBe("sql");
    }
  });
});
