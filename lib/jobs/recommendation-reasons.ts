import "server-only";
/**
 * refresh_recommendations의 2단계: 추천 이유 AI 문장 채우기 (계획서 "AI 처리 흐름", E14 추천 이유 캐시).
 *
 * 1. prepare_recommendation_reasons(RPC): 졸업생마다 상위 추천의 캐시 키를 만들고, 캐시된 문장은 DB가 바로 다시 넣는다.
 *    캐시에 없는 것만 돌려준다 (기능 스위치 ai_recommendation_reason이 꺼져 있으면 없음).
 * 2. lib/ai writeRecommendationReason으로 한 문장을 쓴다. 가명화·개인정보 검사·하루 한도·실패 시 템플릿은 lib/ai가 맡는다.
 * 3. AI 문장이면 save_recommendation_reason으로 저장·캐시. 실패하면 기존 문장(refresh_recommendations의 템플릿)을 그대로 두고,
 *    문장이 비어 있으면 lib/scoring 템플릿 문장을 넣는다(캐시하지 않음).
 * 4. AI 호출 기록(본문 제외)은 ai_calls에 남긴다.
 */
import {
  recommendationReasonCacheKey,
  writeRecommendationReason,
  type AiCallRecord,
  type AiDeps,
  type AiFailureReason,
} from "@/lib/ai";
import {
  matchedFactorLabels,
  RECOMMEND_DEFAULTS,
  recommendationReason,
  type CheckinNeed,
  type CheckinStage,
  type ItemKind,
  type RecommendFactor,
  type ScoredItem,
} from "@/lib/scoring";
import type { JobDb } from "./db";

/** prepare_recommendation_reasons 한 행 */
export interface ReasonCandidate {
  recommendation_id: string;
  graduate_id: string;
  item_id: string;
  cache_key: string;
  current_reason: string | null;
  desired_jobs: string[] | null;
  stage: string | null;
  needs: string[] | null;
  desired_region: string | null;
  desired_employment_type: string | null;
  program_title: string;
  program_type: string;
  job_tags: string[] | null;
  program_region: string | null;
  program_employment_type: string | null;
  ai_calls_today: number;
  ai_daily_limit: number;
}

// DB 코드(영문) → 설계서 문구(한국어). DB 코드는 20261214000100_core_tables.sql의 check 제약 주석을 따른다.
const STAGE_LABELS: Record<string, CheckinStage> = {
  exploring: "방향 탐색",
  documents: "서류 준비",
  applying: "지원 중",
  interviewing: "면접 진행 중",
  awaiting_result: "최종 결과 대기",
};
const NEED_LABELS: Record<string, CheckinNeed> = {
  counseling: "진로 상담",
  document_review: "서류 첨삭",
  interview_practice: "면접 연습",
  job_training: "직무 교육",
  job_info: "채용 정보",
  internship: "인턴십·일경험",
  wellbeing: "생활·심리 지원",
  unsure: "아직 모르겠어요",
};
const PROGRAM_TYPE_LABELS: Record<string, ItemKind> = {
  internship: "인턴십",
  field_practice: "현장실습",
  job_referral: "채용추천",
  training: "교육",
  camp: "캠프",
};

/** SQL이 만드는 캐시 키의 접두어. lib/ai recommendationReasonCacheKey와 같은 형식이 되게 거기서 뽑는다. */
export function reasonKeyPrefix(): string {
  const empty = recommendationReasonCacheKey({
    graduateId: "",
    programId: "",
    checkinVersion: "",
  });
  return empty.slice(0, -2); // 끝의 "::" (빈 프로그램 id·체크인 버전 자리)를 뺀다
}

/** 규칙 점수의 일치 요소를 DB 행에서 다시 만든다 (AI 프롬프트의 일치 항목, 템플릿 문장에 씀). */
export function scoredItemFromCandidate(c: ReasonCandidate): ScoredItem {
  const kind: ItemKind = PROGRAM_TYPE_LABELS[c.program_type] ?? "교육";
  const factors: RecommendFactor[] = [];
  const tags = c.job_tags ?? [];
  const jobs = (c.desired_jobs ?? []).filter((j) => tags.includes(j));
  if (jobs.length > 0)
    factors.push({ code: "job_match", points: 1, values: jobs });
  const stage = c.stage ? STAGE_LABELS[c.stage] : undefined;
  if (stage && RECOMMEND_DEFAULTS.stageKinds[stage]?.includes(kind))
    factors.push({ code: "stage", points: 1, values: [stage] });
  const needs = (c.needs ?? [])
    .map((n) => NEED_LABELS[n])
    .filter((n): n is CheckinNeed => !!n)
    .filter((n) => RECOMMEND_DEFAULTS.needKinds[n]?.includes(kind));
  if (needs.length > 0)
    factors.push({ code: "need", points: 1, values: needs });
  if (c.program_region === "online") {
    factors.push({
      code: "region",
      points: 1,
      values: [RECOMMEND_DEFAULTS.onlineRegion],
    });
  } else if (
    c.desired_region === "any" ||
    (c.desired_region != null && c.desired_region === c.program_region)
  ) {
    factors.push({ code: "region", points: 1, values: [] });
  }
  if (
    c.desired_employment_type === "any" ||
    (c.desired_employment_type != null &&
      c.desired_employment_type === c.program_employment_type)
  ) {
    factors.push({ code: "employment_type", points: 1, values: [] });
  }
  return {
    item_type: "program",
    item_id: c.item_id,
    kind,
    title: c.program_title,
    score: factors.length,
    factors,
    deadline_ms: null,
    created_at_ms: null,
  };
}

export interface FillReasonsResult {
  candidates: number;
  aiWritten: number;
  templateWritten: number;
  kept: number;
  failures: Partial<Record<AiFailureReason, number>>;
}

export async function fillRecommendationReasons(deps: {
  db: JobDb;
  ai?: AiDeps;
  limit?: number | null;
}): Promise<FillReasonsResult> {
  const rows =
    (await deps.db.rpc<ReasonCandidate[]>("prepare_recommendation_reasons", {
      p_key_prefix: reasonKeyPrefix(),
      p_limit: deps.limit ?? null,
    })) ?? [];

  const result: FillReasonsResult = {
    candidates: rows.length,
    aiWritten: 0,
    templateWritten: 0,
    kept: 0,
    failures: {},
  };
  const calledThisRun = new Map<string, number>();

  const onCall = async (record: AiCallRecord) => {
    if (record.userId)
      calledThisRun.set(
        record.userId,
        (calledThisRun.get(record.userId) ?? 0) + 1,
      );
    await deps.db.insert("ai_calls", {
      user_id: record.userId,
      purpose: record.purpose,
      tokens_in: record.tokensIn,
      tokens_out: record.tokensOut,
      created_at: record.createdAt.toISOString(),
    });
  };

  for (const row of rows) {
    const item = scoredItemFromCandidate(row);
    const template = recommendationReason(item);
    const stage = row.stage ? STAGE_LABELS[row.stage] : undefined;
    const res = await writeRecommendationReason(
      {
        jobs: row.desired_jobs ?? [],
        stage: stage ?? "",
        needs: (row.needs ?? [])
          .map((n) => NEED_LABELS[n])
          .filter((n): n is CheckinNeed => !!n),
        programTitle: row.program_title,
        programType: item.kind,
        matchedFactors: matchedFactorLabels(item),
        fallbackText: row.current_reason ?? template,
        userId: row.graduate_id,
        quota: {
          usedToday:
            row.ai_calls_today + (calledThisRun.get(row.graduate_id) ?? 0),
          limit: row.ai_daily_limit,
        },
      },
      { ...deps.ai, onCall },
    );

    if (res.aiGenerated) {
      await deps.db.rpc("save_recommendation_reason", {
        p_recommendation_id: row.recommendation_id,
        p_reason: res.text,
        p_cache_key: row.cache_key,
        p_model: res.model,
      });
      result.aiWritten += 1;
      continue;
    }

    result.failures[res.fallbackReason] =
      (result.failures[res.fallbackReason] ?? 0) + 1;
    if (!row.current_reason) {
      await deps.db.rpc("save_recommendation_reason", {
        p_recommendation_id: row.recommendation_id,
        p_reason: template,
      });
      result.templateWritten += 1;
    } else {
      result.kept += 1;
    }
  }

  return result;
}
