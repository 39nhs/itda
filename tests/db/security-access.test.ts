import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildAuditedCsv, recordExport } from "@/lib/security/export";
import { SecurityRpcError } from "@/lib/security/rpc";
import { seedWorld, type World } from "./fixtures";
import { errorOf } from "./graduate-helpers";
import { createTestDb, type TestDb } from "./harness";
import { userRpc } from "./rpc-adapter";

/**
 * 보안 기능 "내보내기 통제", "감사 로그"(추가만),
 * "파일 업로드"(증빙 파일 비공개 저장소).
 */
describe("내보내기 기록 (record_export) + CSV 머리", () => {
  let t: TestDb;
  let w: World;
  beforeAll(async () => {
    t = await createTestDb();
    w = await seedWorld(t);
  });
  afterAll(() => t.close());

  it("관리자가 사유와 함께 내보내면 감사 로그(export)에 사유·행 수·조건이 남는다", async () => {
    const res = await recordExport(userRpc(t, w.admin), {
      kind: "dept_status",
      reason: "  학과 회의 자료  ",
      rowCount: 12,
      params: { from: "2027-01-01", to: "2027-03-31" },
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.record).toMatchObject({
      exportedBy: w.admin,
      exportedByName: "관리자 가나",
    });
    const [log] = await t.sql<{
      id: number;
      actor_id: string;
      target_id: string;
      detail: Record<string, unknown>;
    }>(
      `select id, actor_id, target_id, detail from public.audit_logs where action = 'export'`,
    );
    expect(log).toMatchObject({
      id: res.record.auditId,
      actor_id: w.admin,
      target_id: "dept_status",
      detail: {
        reason: "학과 회의 자료",
        row_count: 12,
        params: { from: "2027-01-01", to: "2027-03-31" },
      },
    });

    const csv = buildAuditedCsv({
      title: "학과별 현황",
      columns: [{ label: "학과", value: (r: { dept: string }) => r.dept }],
      rows: [{ dept: "가상학과" }],
      meta: res.record,
    });
    expect(csv).toContain("# 내보낸 사람: 관리자 가나");
    expect(csv).toContain(`# 감사 로그 번호: ${res.record.auditId}`);
    expect(csv).toMatch(
      /# 내보낸 시각: \d{4}년 \d{1,2}월 \d{1,2}일 \(.\) \d{2}:\d{2} KST/,
    );
  });

  it("사유가 없거나 HTML이면 거절한다 (화면 검사와 DB 검사 둘 다)", async () => {
    expect(
      await recordExport(userRpc(t, w.admin), {
        kind: "dept_status",
        reason: " ",
      }),
    ).toEqual({
      ok: false,
      code: "invalid_input",
      fields: { reason: "required" },
    });
    expect(
      (
        await errorOf(
          t.asUser(w.admin, `select public.record_export('dept_status', '  ')`),
        )
      ).detail,
    ).toBe("reason_required");
    expect(
      (
        await errorOf(
          t.asUser(w.admin, `select public.record_export('dept_status', null)`),
        )
      ).detail,
    ).toBe("reason_required");
    expect(
      (
        await errorOf(
          t.asUser(
            w.admin,
            `select public.record_export('dept_status', '<script>x</script>')`,
          ),
        )
      ).detail,
    ).toBe("reason_html");
    expect(
      (
        await errorOf(
          t.asUser(w.admin, `select public.record_export('Bad Kind', '사유')`),
        )
      ).detail,
    ).toBe("kind");
  });

  it("관리자만 내보낼 수 있다 (상담사·졸업생은 forbidden)", async () => {
    for (const who of [w.c1, w.gradA]) {
      const err = await recordExport(userRpc(t, who), {
        kind: "dept_status",
        reason: "확인용",
      }).catch((e) => e);
      expect(err).toBeInstanceOf(SecurityRpcError);
      expect(err.code).toBe("forbidden");
    }
    await expect(
      t.asAnon(`select public.record_export('dept_status', '사유')`),
    ).rejects.toThrow(/permission denied/);
  });
});

describe("감사 로그는 추가만 된다 (확인)", () => {
  let t: TestDb;
  let w: World;
  beforeAll(async () => {
    t = await createTestDb();
    w = await seedWorld(t);
    await t.asUser(w.c1, `select public.reveal_graduate_contact($1)`, [
      w.gradA,
    ]);
  });
  afterAll(() => t.close());

  it("이 작업이 남긴 기록도 관리자·service_role·소유자 누구도 고치거나 지울 수 없다", async () => {
    const [{ id }] = await t.sql<{ id: number }>(
      `select id from public.audit_logs where action = 'contact_viewed'`,
    );
    await expect(
      t.asUser(
        w.admin,
        `update public.audit_logs set action = 'x' where id = $1`,
        [id],
      ),
    ).rejects.toThrow(/permission denied/);
    await expect(
      t.asUser(w.admin, `delete from public.audit_logs where id = $1`, [id]),
    ).rejects.toThrow(/permission denied/);
    await expect(
      t.asService(`delete from public.audit_logs where id = $1`, [id]),
    ).rejects.toThrow(/permission denied/);
    await expect(
      t.sql(`update public.audit_logs set detail = '{}' where id = $1`, [id]),
    ).rejects.toThrow("audit_logs_append_only");
    await expect(
      t.sql(`delete from public.audit_logs where id = $1`, [id]),
    ).rejects.toThrow("audit_logs_append_only");
    await expect(
      t.asUser(
        w.c1,
        `insert into public.audit_logs (actor_id, action) values ($1, 'fake')`,
        [w.c1],
      ),
    ).rejects.toThrow(/permission denied/);
    expect(
      await t.sql(
        `select 1 from public.audit_logs where id = $1 and action = 'contact_viewed'`,
        [id],
      ),
    ).toHaveLength(1);
  });
});

describe("증빙 파일 저장소 (버킷 proofs): 상담사 읽기 정책", () => {
  let t: TestDb;
  let w: World;
  const fileId = "0f0e0d0c-0b0a-4909-8807-060504030201";
  const pathOf = (uid: string, kind = "employment", id = fileId, ext = "pdf") =>
    `${uid}/${kind}/${id}.${ext}`;
  const appealPath = () =>
    pathOf(w.gradA, "appeals", "1f0e0d0c-0b0a-4909-8807-060504030201", "jpg");

  beforeAll(async () => {
    t = await createTestDb();
    w = await seedWorld(t);
    // 졸업생 브라우저가 본인 폴더에 올린 것과 같다 (정책 proofs_insert_own)
    for (const p of [
      pathOf(w.gradA),
      appealPath(),
      `${w.gradA}/misc/free-name.pdf`,
    ]) {
      await t.asUser(
        w.gradA,
        `insert into storage.objects (bucket_id, name, owner) values ('proofs', $1, $2)`,
        [p, w.gradA],
      );
    }
  });
  afterAll(() => t.close());

  const canSee = async (uid: string, name: string) =>
    (
      await t.asUser(
        uid,
        `select 1 from storage.objects where bucket_id = 'proofs' and name = $1`,
        [name],
      )
    ).length === 1;

  it("버킷은 비공개, 10MB, PDF·이미지만 (20261216003000 설정 확인)", async () => {
    const [b] = await t.sql<{
      public: boolean;
      file_size_limit: string;
      allowed_mime_types: string[];
    }>(
      `select public, file_size_limit::text, allowed_mime_types from storage.buckets where id = 'proofs'`,
    );
    expect(b.public).toBe(false);
    expect(b.file_size_limit).toBe(String(10 * 1024 * 1024));
    expect(b.allowed_mime_types).toEqual(
      expect.arrayContaining(["application/pdf", "image/jpeg", "image/png"]),
    );
    expect(
      b.allowed_mime_types.every(
        (m) => m === "application/pdf" || m.startsWith("image/"),
      ),
    ).toBe(true);
  });

  it("취업 증빙: 본인·담당 상담사만 읽는다", async () => {
    const p = pathOf(w.gradA);
    expect(await canSee(w.gradA, p)).toBe(true);
    expect(await canSee(w.c1, p)).toBe(true); // 담당
    expect(await canSee(w.c2, p)).toBe(false); // 운영 상담사(이의 신청과 무관)
    expect(await canSee(w.c3, p)).toBe(false); // 다른 상담사
    expect(await canSee(w.gradB, p)).toBe(false); // 다른 졸업생
    expect(await canSee(w.admin, p)).toBe(false); // 관리자는 담당이 아니다
    expect(
      await t.asAnon(`select 1 from storage.objects where name = $1`, [p]),
    ).toEqual([]);
  });

  it("정해진 모양(<uid>/employment|appeals/<id>.<확장자>)이 아닌 경로는 담당 상담사도 못 읽는다", async () => {
    expect(await canSee(w.gradA, `${w.gradA}/misc/free-name.pdf`)).toBe(true);
    expect(await canSee(w.c1, `${w.gradA}/misc/free-name.pdf`)).toBe(false);
  });

  it("이의 신청 증빙: 그 이의 신청을 다루는 운영 상담사·관리자도 읽는다", async () => {
    const p = appealPath();
    expect(await canSee(w.c2, p)).toBe(false);
    // gradA의 P1(운영 상담사 c2) 신청에서 생긴 불참 제한에 이의 신청 + 증빙
    const [{ id: pen }] = await t.sql<{ id: string }>(
      `insert into public.penalties (graduate_id, reason, application_id) values ($1, 'no_show', $2) returning id`,
      [w.gradA, w.appA],
    );
    await t.asUser(
      w.gradA,
      `select public.submit_appeal($1, '사정이 있었어요', $2)`,
      [pen, p],
    );
    expect(await canSee(w.c1, p)).toBe(true); // 담당
    expect(await canSee(w.c2, p)).toBe(true); // 운영 상담사
    expect(await canSee(w.admin, p)).toBe(true); // 불참 제한을 다루는 관리자
    expect(await canSee(w.c3, p)).toBe(false);
    expect(await canSee(w.gradB, p)).toBe(false);
  });

  it("상담사도 졸업생 폴더에 올리거나 고치거나 지울 수 없다", async () => {
    await expect(
      t.asUser(
        w.c1,
        `insert into storage.objects (bucket_id, name) values ('proofs', $1)`,
        [pathOf(w.gradA, "employment", "2f0e0d0c-0b0a-4909-8807-060504030201")],
      ),
    ).rejects.toThrow(/row-level security/);
    const p = pathOf(w.gradA);
    expect(
      await t.asUser(
        w.c1,
        `update storage.objects set name = name || 'x' where name = $1 returning 1`,
        [p],
      ),
    ).toEqual([]);
    expect(
      await t.asUser(
        w.c1,
        `delete from storage.objects where name = $1 returning 1`,
        [p],
      ),
    ).toEqual([]);
    expect(await canSee(w.gradA, p)).toBe(true);
  });
});
