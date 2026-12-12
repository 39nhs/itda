/**
 * 고용24 채용공고 수집 작업 본문 (확장 X10). 예약 작업 이름(임의): collect_work24_postings — 등록은 PR 설명의 표.
 *
 * 1. 기능 스위치 work24_jobs가 꺼져 있으면 아무것도 하지 않는다 (integration_switches RPC)
 * 2. source.fetchPostings → normalizePosting → 같은 회차 중복 제거(source_url)
 * 3. upsert_external_job_postings(RPC): 새 주소는 넣고, 있는 주소는 바뀐 것만 고친다 (멱등)
 * 국민취업지원제도 같은 정부 지원 제도는 여기서 가져오지 않는다. 외부 지원사업(policies) 화면의 관리자 입력을 그대로 쓴다.
 */
import type { JobDb } from "@/lib/jobs/db";
import { dedupeBySourceUrl, normalizePosting } from "./normalize";
import type { JobPostingSource } from "./types";

/** 한 번에 가져올 최대 건수 (임의 값) */
export const WORK24_FETCH_LIMIT = 200;

export interface CollectDeps {
  db: JobDb;
  source: JobPostingSource | null;
  limit?: number;
}

export interface CollectResult {
  processed: number;
  detail: Record<string, unknown>;
  error?: string | null;
}

type UpsertResult = {
  inserted: number;
  updated: number;
  unchanged: number;
  errors: { row: number; code: string }[];
};

export async function collectWork24Postings(
  deps: CollectDeps,
): Promise<CollectResult> {
  const switches =
    (await deps.db.rpc<Record<string, boolean>>("integration_switches", {})) ??
    {};
  if (switches.work24_jobs !== true)
    return { processed: 0, detail: { skipped: "switch_off" } };
  if (!deps.source)
    return {
      processed: 0,
      detail: { skipped: "not_configured" },
      error: "not_configured: WORK24_SOURCE",
    };

  const fetched = await deps.source.fetchPostings({
    limit: deps.limit ?? WORK24_FETCH_LIMIT,
  });
  const rejected: Record<string, number> = {};
  const normalized = [];
  for (const ext of fetched) {
    const r = normalizePosting(ext);
    if (r.ok) normalized.push(r.row);
    else rejected[r.reason] = (rejected[r.reason] ?? 0) + 1;
  }
  const { rows, duplicates } = dedupeBySourceUrl(normalized);

  const result =
    rows.length > 0
      ? await deps.db.rpc<UpsertResult>("upsert_external_job_postings", {
          p_source: "work24",
          p_rows: rows,
        })
      : { inserted: 0, updated: 0, unchanged: 0, errors: [] };

  return {
    processed: fetched.length,
    detail: {
      source: deps.source.kind,
      fetched: fetched.length,
      rejected,
      duplicates,
      inserted: result?.inserted ?? 0,
      updated: result?.updated ?? 0,
      unchanged: result?.unchanged ?? 0,
      dbErrors: result?.errors?.length ?? 0,
    },
  };
}
