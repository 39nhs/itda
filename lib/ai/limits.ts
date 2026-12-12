import "server-only";
import { PROMPT_VERSION } from "./prompts";

/**
 * 비용·호출 제한 (설계서 "AI 사용 설계 > 비용·호출 제한").
 * 한도 숫자는 settings에서 읽어 인자로 넘긴다. 코드에 박지 않는다.
 */

export interface DailyQuota {
  /** 오늘(KST) 이 사용자가 이미 한 호출 수. ai_calls에서 센다. */
  usedToday: number;
  /** settings의 사용자당 하루 호출 한도. */
  limit: number;
}

export interface DailyLimitCheck {
  allowed: boolean;
  remaining: number;
}

export function checkDailyLimit({
  usedToday,
  limit,
}: DailyQuota): DailyLimitCheck {
  const safeLimit = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : 0;
  const used = Number.isFinite(usedToday)
    ? Math.max(0, Math.floor(usedToday))
    : safeLimit;
  const remaining = Math.max(0, safeLimit - used);
  return { allowed: remaining > 0, remaining };
}

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * 한국 날짜 기준 "오늘"의 범위를 UTC로 돌려준다. ai_calls.created_at(UTC)를 셀 때
 * `created_at >= start and created_at < end`로 쓴다.
 */
export function kstDayRange(now: Date = new Date()): {
  start: Date;
  end: Date;
} {
  const kstMidnight =
    Math.floor((now.getTime() + KST_OFFSET_MS) / DAY_MS) * DAY_MS;
  const start = new Date(kstMidnight - KST_OFFSET_MS);
  return { start, end: new Date(start.getTime() + DAY_MS) };
}

export interface ReasonCacheKeyInput {
  graduateId: string;
  programId: string;
  /** 체크인 버전(최근 체크인 id나 제출 번호). 체크인을 다시 하면 새 문장을 만든다. */
  checkinVersion: string | number;
}

/**
 * 추천 이유 캐시 키. (졸업생, 프로그램, 체크인 버전) 조합당 한 번만 만든다.
 * 프롬프트 버전을 함께 넣어 프롬프트를 고치면 예전 문장을 다시 쓰지 않는다.
 */
export function recommendationReasonCacheKey(
  input: ReasonCacheKeyInput,
): string {
  const parts = [
    input.graduateId,
    input.programId,
    String(input.checkinVersion),
  ].map(encodeURIComponent);
  return `reco-reason:p${PROMPT_VERSION}:${parts.join(":")}`;
}
