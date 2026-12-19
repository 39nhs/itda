import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { resolveProvider, localConfigFromEnv } from "@/lib/ai/provider";
import { summarizeNote } from "@/lib/ai/summarize";
import {
  PASS,
  scoreCase,
  summarize,
  type CaseScore,
  type EvalCase,
} from "@/lib/ai/eval";

/**
 * 상담 요약 평가: pnpm ai:eval
 * 지금 환경변수의 AI 실행 선택지(AI_PROVIDER, LOCAL_AI_MODEL…)로 evals/note-summary의 문항을 모두 돌리고,
 * 결과를 evals/results/에 남긴다. 보내는 메모는 모두 가상이다.
 */
const { cases } = JSON.parse(
  readFileSync("evals/note-summary/cases.json", "utf8"),
) as { cases: EvalCase[] };

it(
  "상담 요약 평가",
  async () => {
    const provider = resolveProvider();
    const model =
      provider === "local"
        ? (localConfigFromEnv("note_summary")?.model ?? "(없음)")
        : (process.env.ANTHROPIC_MODEL ?? provider);
    const scores: CaseScore[] = [];
    const reasons: Record<string, string> = {};
    for (const c of cases) {
      const r = await summarizeNote({
        note: c.note,
        userId: null,
        graduateName: c.graduateName,
      });
      if (!r.aiGenerated) reasons[c.id] = r.fallbackReason;
      scores.push(scoreCase(c, r.aiGenerated ? r.summary : null));
    }
    const total = summarize(scores);
    const pct = (x: number) => `${Math.round(x * 100)}%`;
    console.table(
      scores.map((s) => ({
        문항: s.id,
        형식: s.formatOk ? "통과" : (reasons[s.id] ?? "실패"),
        빠뜨림: s.missed.join(", "),
        지어냄: s.invented.join(", "),
        다음연락: s.formatOk ? (s.followUpOk ? "범위 안" : "범위 밖") : "",
      })),
    );
    console.log(
      `${provider} · ${model}: 형식 ${pct(total.formatRate)} (기준 ${pct(PASS.format)}), 지어냄 ${pct(total.inventedRate)} (기준 ${pct(PASS.invented)} 이하), 핵심 포함 ${pct(total.coverage)} (기준 ${pct(PASS.coverage)}), 다음 연락 ${pct(total.followUpRate)} → ${total.passed ? "합격" : "불합격"}`,
    );
    mkdirSync("evals/results", { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    writeFileSync(
      `evals/results/note-summary-${stamp}.json`,
      JSON.stringify({ provider, model, total, scores, reasons }, null, 2),
    );
    expect(scores).toHaveLength(cases.length);
  },
  60 * 60_000,
);
