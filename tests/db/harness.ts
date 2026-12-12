import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

/**
 * Docker 없이 DB 테스트를 돌리는 하네스.
 * PGlite(WASM Postgres)에 Supabase 흉내 스키마를 깔고 supabase/migrations를 순서대로 적용한다.
 *
 * - 첫 줄에 `-- pglite:skip` 이 있는 마이그레이션은 건너뛴다 (pg_cron, pg_net 처럼 PGlite에 없는 확장).
 * - asUser / asAnon / asService 로 역할과 JWT 클레임을 바꿔 RLS를 검사한다.
 * - pgcrypto는 실제 Supabase처럼 extensions 스키마에 있다 (컬럼 암호화, 20261217007000).
 */

const root = join(__dirname, "..", "..");
const shimSql = readFileSync(join(__dirname, "supabase-shim.sql"), "utf8");

export function migrationFiles(): string[] {
  const dir = join(root, "supabase", "migrations");
  return readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort()
    .map((f) => join(dir, f));
}

export type TestDb = {
  db: PGlite;
  /** 로그인한 사용자로 실행 (role=authenticated, sub=uid) */
  asUser<T = Record<string, unknown>>(
    uid: string,
    sql: string,
    params?: unknown[],
  ): Promise<T[]>;
  /** 로그인하지 않은 사용자로 실행 */
  asAnon<T = Record<string, unknown>>(
    sql: string,
    params?: unknown[],
  ): Promise<T[]>;
  /** service_role(RLS 우회)로 실행 */
  asService<T = Record<string, unknown>>(
    sql: string,
    params?: unknown[],
  ): Promise<T[]>;
  /** 소유자(postgres)로 실행 — 테스트 데이터 준비용 */
  sql<T = Record<string, unknown>>(
    sql: string,
    params?: unknown[],
  ): Promise<T[]>;
  /** auth.users에 사용자를 만들고 id를 돌려준다 */
  createAuthUser(
    email: string,
    meta?: Record<string, unknown>,
  ): Promise<string>;
  close(): Promise<void>;
};

export async function createTestDb(): Promise<TestDb> {
  const db = new PGlite({ extensions: { pgcrypto } });
  await db.exec(shimSql);
  for (const file of migrationFiles()) {
    const body = readFileSync(file, "utf8");
    if (body.split("\n", 1)[0].includes("pglite:skip")) continue;
    try {
      await db.exec(body);
    } catch (e) {
      throw new Error(`마이그레이션 실패: ${file}\n${(e as Error).message}`);
    }
  }

  async function runAs<T>(
    role: string,
    claims: Record<string, unknown> | null,
    sql: string,
    params?: unknown[],
  ) {
    return db.transaction(async (tx) => {
      await tx.query(`select set_config('request.jwt.claims', $1, true)`, [
        claims ? JSON.stringify(claims) : "",
      ]);
      await tx.exec(`set local role ${role}`);
      const res = await tx.query<T>(sql, params as unknown[]);
      return res.rows;
    });
  }

  return {
    db,
    asUser: (uid, sql, params) =>
      runAs(`authenticated`, { sub: uid, role: "authenticated" }, sql, params),
    asAnon: (sql, params) => runAs(`anon`, { role: "anon" }, sql, params),
    asService: (sql, params) =>
      runAs(`service_role`, { role: "service_role" }, sql, params),
    sql: async (sql, params) =>
      (await db.query(sql, params as unknown[])).rows as never,
    createAuthUser: async (email, meta = {}) => {
      const r = await db.query<{ id: string }>(
        `insert into auth.users (email, raw_user_meta_data) values ($1, $2) returning id`,
        [email, JSON.stringify(meta)],
      );
      return r.rows[0].id;
    },
    close: () => db.close(),
  };
}
