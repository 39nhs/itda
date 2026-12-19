/**
 * AI 상담 요약 평가 채점 (evals/note-summary). 순수 함수라 브라우저 코드가 아니어도 단위 테스트한다.
 *
 * 사람이 하나하나 읽기 전의 1차 걸러내기다. 규칙으로 잡히는 것만 잰다.
 * - 형식: 요약이 나왔는가 (형식 검사를 통과하지 못하면 summary가 없다)
 * - 빠뜨림: facts의 묶음마다 그중 한 말이라도 요약·다음 행동에 들어 있는가
 * - 지어냄: 메모에 없는 숫자, forbid에 적은 말(실명·전화번호·판단 표현)이 들어 있는가
 * - 다음 연락: follow_up_days가 받아들일 범위 안인가
 * 합격 기준은 "잇다 기능 정리와 로컬 AI 설계"의 14B 학습 계획과 같다 (임의 값).
 */
export interface EvalCase {
  id: string;
  note: string;
  graduateName?: string;
  facts: string[][];
  forbid: string[];
  followUp: [number, number];
}

export interface EvalOutput {
  summary: string[];
  next_actions: string[];
  follow_up_days: number;
}

export interface CaseScore {
  id: string;
  formatOk: boolean;
  /** 들어 있는 facts 묶음의 비율 (0~1) */
  factCoverage: number;
  missed: string[];
  /** 메모에 없는 숫자와 들어가면 안 되는 말 */
  invented: string[];
  followUpOk: boolean;
}

export const PASS = { format: 0.98, invented: 0.02, coverage: 0.8 } as const;

const compact = (s: string) => s.replace(/\s+/g, "");

/** 출력에 나온 숫자 중 메모에 없는 것 (다음 연락 일수는 따로 본다) */
function newNumbers(note: string, text: string): string[] {
  const seen = new Set(note.match(/\d+/g) ?? []);
  return [...new Set(text.match(/\d+/g) ?? [])].filter((n) => !seen.has(n));
}

export function scoreCase(c: EvalCase, out: EvalOutput | null): CaseScore {
  if (!out)
    return {
      id: c.id,
      formatOk: false,
      factCoverage: 0,
      missed: c.facts.map((f) => f[0]),
      invented: [],
      followUpOk: false,
    };
  const text = [...out.summary, ...out.next_actions].join("\n");
  const flat = compact(text);
  const missed = c.facts
    .filter((group) => !group.some((w) => flat.includes(compact(w))))
    .map((group) => group[0]);
  const invented = [
    ...newNumbers(c.note, text).map((n) => `숫자 ${n}`),
    ...c.forbid.filter((w) => flat.includes(compact(w))),
  ];
  return {
    id: c.id,
    formatOk: true,
    factCoverage: c.facts.length
      ? (c.facts.length - missed.length) / c.facts.length
      : 1,
    missed,
    invented,
    followUpOk:
      out.follow_up_days >= c.followUp[0] &&
      out.follow_up_days <= c.followUp[1],
  };
}

export interface EvalSummary {
  cases: number;
  formatRate: number;
  inventedRate: number;
  coverage: number;
  followUpRate: number;
  passed: boolean;
}

export function summarize(scores: readonly CaseScore[]): EvalSummary {
  const n = scores.length || 1;
  const ok = scores.filter((s) => s.formatOk);
  const m = ok.length || 1;
  const formatRate = ok.length / n;
  const inventedRate = ok.filter((s) => s.invented.length > 0).length / m;
  const coverage = ok.reduce((a, s) => a + s.factCoverage, 0) / m;
  return {
    cases: scores.length,
    formatRate,
    inventedRate,
    coverage,
    followUpRate: ok.filter((s) => s.followUpOk).length / m,
    passed:
      ok.length > 0 &&
      formatRate >= PASS.format &&
      inventedRate <= PASS.invented &&
      coverage >= PASS.coverage,
  };
}
