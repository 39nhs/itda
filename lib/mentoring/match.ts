/**
 * 멘토 추천 점수 (설계서 "매칭 추천": 같은 직무 +3, 같은 학과 +2, 같은 지역 +1, 이번 달 남은 대화가 있는 멘토만).
 *
 * DB의 public.mentor_match_score·mentor_recommendations와 같은 규칙이다.
 * tests/db/ext-mentoring.test.ts가 같은 입력에서 두 결과(순서·점수)가 같은지 확인한다. 바꾸면 두 곳을 같이 고친다.
 *
 * - 같은 직무: 멘토 직무가 멘티의 최근 체크인 희망 직무(최대 3개)에 있다.
 * - 같은 학과: 멘토 출신 학과 = 멘티 학과 (앞뒤 공백 무시, 빈 값은 다름).
 * - 같은 지역: 멘토 근무 지역 = 멘티 희망 지역. 희망 지역 "무관(any)"은 같은 지역으로 보지 않는다 (임의).
 * - 정렬: 점수 높은 순 → 남은 대화 많은 순 → 멘토 id 순.
 */

export type MatchWeights = { job: number; dept: number; region: number };

export const DEFAULT_WEIGHTS: MatchWeights = { job: 3, dept: 2, region: 1 };

export type MenteeProfile = {
  desiredJobs: readonly string[];
  dept: string | null;
  region: string | null;
};

export type MentorCandidate = {
  id: string;
  job: string | null;
  dept: string | null;
  region: string | null;
  monthlyLimit: number;
  monthUsed: number;
};

export type MatchResult = {
  id: string;
  score: number;
  remaining: number;
  matches: { job: boolean; dept: boolean; region: boolean };
};

function sameDept(a: string | null, b: string | null): boolean {
  if (a === null || b === null) return false;
  const x = a.trim();
  return x !== "" && x === b.trim();
}

export function matchFlags(
  mentee: MenteeProfile,
  mentor: Pick<MentorCandidate, "job" | "dept" | "region">,
): MatchResult["matches"] {
  return {
    job: mentor.job !== null && mentee.desiredJobs.includes(mentor.job),
    dept: sameDept(mentor.dept, mentee.dept),
    region:
      mentor.region !== null &&
      mentee.region !== null &&
      mentee.region !== "any" &&
      mentor.region === mentee.region,
  };
}

export function scoreMentor(
  mentee: MenteeProfile,
  mentor: Pick<MentorCandidate, "job" | "dept" | "region">,
  weights: MatchWeights = DEFAULT_WEIGHTS,
): number {
  const m = matchFlags(mentee, mentor);
  return (
    (m.job ? weights.job : 0) +
    (m.dept ? weights.dept : 0) +
    (m.region ? weights.region : 0)
  );
}

/** 남은 대화가 있는 멘토만 골라 점수 순으로 */
export function recommendMentors(
  mentee: MenteeProfile,
  mentors: readonly MentorCandidate[],
  options: { weights?: MatchWeights; limit?: number } = {},
): MatchResult[] {
  const weights = options.weights ?? DEFAULT_WEIGHTS;
  const out = mentors
    .map((m) => ({
      id: m.id,
      score: scoreMentor(mentee, m, weights),
      remaining: m.monthlyLimit - m.monthUsed,
      matches: matchFlags(mentee, m),
    }))
    .filter((r) => r.remaining > 0)
    .sort(
      (a, b) =>
        b.score - a.score ||
        b.remaining - a.remaining ||
        (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    );
  return options.limit === undefined ? out : out.slice(0, options.limit);
}

/** settings mentoring.match_weights 값 읽기. 모양이 다르면 기본값 */
export function parseWeights(v: unknown): MatchWeights {
  if (!v || typeof v !== "object" || Array.isArray(v)) return DEFAULT_WEIGHTS;
  const o = v as Record<string, unknown>;
  const n = (x: unknown, d: number) =>
    typeof x === "number" && Number.isFinite(x) ? x : d;
  return {
    job: n(o.job, DEFAULT_WEIGHTS.job),
    dept: n(o.dept, DEFAULT_WEIGHTS.dept),
    region: n(o.region, DEFAULT_WEIGHTS.region),
  };
}
