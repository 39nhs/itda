"use client";

/**
 * 외부 지원 제도 카드와 자가진단. 답은 저장하지 않고 화면 안에서만 계산한다.
 * 결과는 "가능성이 있어요"까지만 쓰고, 최종 자격은 해당 기관이 판단한다고 함께 밝힌다.
 */
import { ExternalLink } from "lucide-react";
import Link from "next/link";
import { useId, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DESIRED_REGION } from "@/lib/codes";
import { formatKstDate } from "@/lib/datetime";
import { t } from "@/lib/i18n";
import { diagnose, type Answer, type Diagnosis } from "@/lib/policies";

export type PolicyCardItem = {
  id: string;
  name: string;
  agency: string;
  details: string | null;
  questions: { text: string; expect: "yes" | "no" }[];
  guideMode: string;
  regions: string[];
  lastCheckedAt: string;
  officialUrl: string;
  priority: boolean;
  stale: boolean;
};

const ANSWERS: Answer[] = ["yes", "no", "unsure"];

export function PolicyCards({ items }: { items: PolicyCardItem[] }) {
  return (
    <ul className="flex flex-col gap-4">
      {items.map((p) => (
        <li key={p.id}>
          <PolicyCard item={p} />
        </li>
      ))}
    </ul>
  );
}

function PolicyCard({ item }: { item: PolicyCardItem }) {
  const id = useId();
  const [answers, setAnswers] = useState<(Answer | null)[]>(() =>
    item.questions.map(() => null),
  );
  const [result, setResult] = useState<Diagnosis | null>(null);
  const titleId = `${id}-title`;

  return (
    <article
      aria-labelledby={titleId}
      className="flex flex-col gap-3 rounded-xl border bg-card p-4"
    >
      <div className="flex flex-wrap items-center gap-2">
        {item.priority && <Badge>{t("graduate.policies.priority")}</Badge>}
        <span className="text-sm text-muted-foreground">
          {t("graduate.policies.agency", { agency: item.agency })}
        </span>
      </div>
      <h2 id={titleId} className="text-lg leading-snug font-bold">
        {item.name}
      </h2>
      <p className="text-sm text-muted-foreground">
        {t("graduate.policies.regions", {
          regions:
            item.regions.length === 0
              ? t("graduate.policies.region.nationwide")
              : item.regions
                  .map((r) => DESIRED_REGION.label(r) ?? r)
                  .join(", "),
        })}
      </p>
      {item.details && (
        <p className="text-sm leading-relaxed whitespace-pre-line">
          {item.details}
        </p>
      )}
      <p className="text-sm">
        {t(
          `graduate.policies.mode.${item.guideMode}` as
            | "graduate.policies.mode.counselor_referral"
            | "graduate.policies.mode.recommend_badge"
            | "graduate.policies.mode.resting_priority"
            | "graduate.policies.mode.region_list",
        )}
      </p>

      <section
        aria-labelledby={`${id}-check`}
        className="flex flex-col gap-3 rounded-lg bg-muted p-3"
      >
        <h3 id={`${id}-check`} className="text-sm font-semibold">
          {t("graduate.policies.check.title")}
        </h3>
        {item.questions.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {t("graduate.policies.check.noQuestions")}
          </p>
        ) : (
          <form
            className="flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              setResult(diagnose(item.questions, answers));
            }}
          >
            {item.questions.map((q, i) => (
              <fieldset key={i} className="flex flex-col gap-2">
                <legend className="mb-1 text-sm">{q.text}</legend>
                <div className="flex flex-wrap gap-2">
                  {ANSWERS.map((a) => (
                    <label
                      key={a}
                      className="flex min-h-11 cursor-pointer items-center gap-2 rounded-md border bg-background px-3 text-sm has-[:checked]:border-primary has-[:checked]:bg-primary/5 has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/50"
                    >
                      <input
                        type="radio"
                        name={`${id}-q${i}`}
                        value={a}
                        checked={answers[i] === a}
                        onChange={() => {
                          setAnswers((prev) =>
                            prev.map((v, j) => (j === i ? a : v)),
                          );
                          setResult(null);
                        }}
                        className="size-4 accent-primary"
                      />
                      {t(`graduate.policies.check.${a}`)}
                    </label>
                  ))}
                </div>
              </fieldset>
            ))}
            <div className="flex flex-wrap items-center gap-3">
              <Button type="submit" variant="secondary">
                {t("graduate.policies.check.submit")}
              </Button>
              <span className="text-xs text-muted-foreground">
                {t("graduate.policies.check.notSaved")}
              </span>
            </div>
            <div aria-live="polite">
              {result && (
                <div className="flex flex-col gap-1 rounded-md border bg-background p-3">
                  <p className="font-semibold">
                    {t(`graduate.policies.result.${result}`)}
                  </p>
                  <p className="text-sm text-muted-foreground">
                    {t("graduate.policies.result.disclaimer", {
                      agency: item.agency,
                    })}
                  </p>
                </div>
              )}
            </div>
          </form>
        )}
      </section>

      {item.guideMode === "counselor_referral" && (
        <Button asChild size="lg" className="h-12 text-base">
          <Link href="/counsel?from=policies">
            {t("graduate.policies.mode.counselorButton")}
          </Link>
        </Button>
      )}

      <div className="flex flex-col gap-1">
        <a
          href={item.officialUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-11 w-fit items-center gap-1 rounded-md text-sm font-semibold text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          {t("graduate.policies.official")}
          <ExternalLink aria-hidden className="size-4" />
          <span className="sr-only">
            ({t("graduate.policies.officialNote")})
          </span>
        </a>
        <p className="text-xs text-muted-foreground">
          <time dateTime={item.lastCheckedAt}>
            {t("graduate.policies.lastChecked", {
              date: formatKstDate(`${item.lastCheckedAt}T00:00:00+09:00`),
            })}
          </time>
        </p>
        {item.stale && (
          <p className="text-xs text-muted-foreground">
            {t("graduate.policies.stale")}
          </p>
        )}
      </div>
    </article>
  );
}
