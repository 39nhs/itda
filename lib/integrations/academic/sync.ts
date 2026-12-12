/**
 * 학사 명단 자동 반영 작업 본문 (확장 X9). 예약 작업 이름(임의): sync_academic_roster — 등록은 PR 설명의 표.
 *
 * 1. 기능 스위치 academic_roster_sync가 꺼져 있으면 아무것도 하지 않는다 (integration_switches RPC)
 * 2. source.pull()로 새 묶음을 읽는다
 * 3. 묶음마다 import_roster_rows(명단 업로드와 같은 DB 함수)를 부른다. 행 오류 번호는 원본 줄 번호로 바꿔 남긴다
 * 4. source.ack()로 처리 결과를 알린다 (다시 읽지 않게)
 * 한 묶음이 실패해도 나머지는 계속한다. 같은 파일을 두 번 넣어도 import_roster_rows가 학번으로 덮어써 결과가 같다(멱등).
 * 졸업 예정자도 같은 명단으로 넣는다 (졸업일이 미래인 행). 재학생 구분(X3 import_roster_with_kind)은 쓰지 않는다 (임의 판단).
 */
import type { JobDb } from "@/lib/jobs/db";
import type { AcademicRosterSource, RosterImportResult } from "./types";

export interface AcademicSyncDeps {
  db: JobDb;
  source: AcademicRosterSource | null;
}

export interface AcademicSyncResult {
  processed: number;
  detail: Record<string, unknown>;
  error?: string | null;
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export async function syncAcademicRoster(
  deps: AcademicSyncDeps,
): Promise<AcademicSyncResult> {
  const switches =
    (await deps.db.rpc<Record<string, boolean>>("integration_switches", {})) ??
    {};
  if (switches.academic_roster_sync !== true)
    return { processed: 0, detail: { skipped: "switch_off" } };
  if (!deps.source)
    return {
      processed: 0,
      detail: { skipped: "not_configured" },
      error: "not_configured: ACADEMIC_ROSTER_SOURCE",
    };

  const { batches, invalid } = await deps.source.pull();
  const files: Record<string, unknown>[] = [];
  let rows = 0;
  let failed = 0;

  for (const bad of invalid) {
    failed += 1;
    files.push({ id: bad.id, error: bad.error });
    await deps.source.ack(bad.id, { ok: false, error: bad.error });
  }

  for (const batch of batches) {
    try {
      const raw = await deps.db.rpc<RosterImportResult>("import_roster_rows", {
        p_rows: batch.rows.map((r) => ({
          student_no: r.student_no,
          name: r.name,
          birth: r.birth,
          dept: r.dept,
          degree: r.degree,
          grad_date: r.grad_date,
          email: r.email,
        })),
      });
      const result: RosterImportResult = {
        inserted: Number(raw?.inserted ?? 0),
        updated: Number(raw?.updated ?? 0),
        // DB가 돌려준 행 번호(1부터)를 원본 파일의 줄 번호로
        errors: (raw?.errors ?? []).map((e) => ({
          ...e,
          row: batch.lines[e.row - 1] ?? e.row,
        })),
      };
      rows += batch.rows.length;
      files.push({
        id: batch.id,
        inserted: result.inserted,
        updated: result.updated,
        errors: result.errors.length,
      });
      await deps.source.ack(batch.id, { ok: true, result });
    } catch (error) {
      failed += 1;
      files.push({ id: batch.id, error: message(error) });
      await deps.source.ack(batch.id, { ok: false, error: message(error) });
    }
  }

  return {
    processed: rows,
    detail: { source: deps.source.kind, files },
    error: failed > 0 ? `failed_batches: ${failed}` : null,
  };
}
