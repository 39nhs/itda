"use client";

/**
 * AI 1차 점검 (설계서: 희망 직무 기준으로 빠진 항목, 모호한 표현, 분량 초과 표시. 하루 5회, 가명화 후 전송).
 * 결과는 "참고 의견"이고 점수는 보여 주지 않는다. 규칙 점검은 AI 없이도 늘 보여 준다.
 * AI를 쓰지 못하면 상담 예약을 안내한다 (설계서 "AI 사용 설계 > 실패 시 상담 예약 안내").
 */
import Link from "next/link";
import { useState, useTransition } from "react";
import { Sparkles } from "lucide-react";
import {
  checkDocumentAction,
  type CheckResult,
} from "@/app/(graduate)/(tabs)/documents/actions";
import { FormMessage } from "@/components/support/form-message";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  aiCategoryLabel,
  paragraphLabel,
  ruleFindingText,
} from "@/lib/documents/labels";
import { t } from "@/lib/i18n";

export function CheckPanel({
  kind,
  id,
  disabled,
  disabledReason,
  limit,
  used,
  aiEnabled,
}: {
  kind: "resume" | "essay";
  id: string;
  /** 저장하지 않은 고침이 있거나 아직 저장 전이면 막는다 */
  disabled?: boolean;
  disabledReason?: string;
  limit: number;
  used: number;
  aiEnabled: boolean;
}) {
  const [pending, start] = useTransition();
  const [result, setResult] = useState<CheckResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [remaining, setRemaining] = useState(Math.max(limit - used, 0));

  const run = () =>
    start(async () => {
      setError(null);
      const r = await checkDocumentAction(kind, id);
      if (!r.ok) {
        setError(r.message);
        return;
      }
      setResult(r.data ?? null);
      if (r.data?.remaining != null) setRemaining(r.data.remaining);
    });

  return (
    <section
      aria-labelledby={`check-${id}`}
      className="flex flex-col gap-3 rounded-xl border p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2
          id={`check-${id}`}
          className="flex items-center gap-2 font-semibold"
        >
          <Sparkles aria-hidden className="size-4 text-primary" />
          {t("graduate.documents.check.title")}
        </h2>
        <span className="text-xs text-muted-foreground">
          {aiEnabled
            ? t("graduate.documents.check.remaining", { remaining, limit })
            : t("graduate.documents.check.aiOff")}
        </span>
      </div>
      <p className="text-sm text-muted-foreground">
        {t("graduate.documents.check.lead")}
      </p>
      <Button
        type="button"
        variant="outline"
        onClick={run}
        disabled={pending || disabled}
        className="w-fit"
      >
        {pending
          ? t("graduate.documents.check.running")
          : t("graduate.documents.check.run")}
      </Button>
      {disabled && disabledReason ? (
        <p className="text-xs text-muted-foreground">{disabledReason}</p>
      ) : null}
      {error ? <FormMessage tone="error">{error}</FormMessage> : null}
      {result ? <CheckResultView result={result} /> : null}
    </section>
  );
}

function CheckResultView({ result }: { result: CheckResult }) {
  const where = (p: number) =>
    p >= 0 && result.paragraphs[p]
      ? paragraphLabel(result.paragraphs[p])
      : t("graduate.documents.check.wholeDocument");
  return (
    <div className="flex flex-col gap-4" aria-live="polite">
      <div className="flex flex-col gap-2">
        <h3 className="text-sm font-semibold">
          {t("graduate.documents.check.rulesTitle")}
        </h3>
        {result.rules.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {t("graduate.documents.check.rulesNone")}
          </p>
        ) : (
          <ul className="flex list-disc flex-col gap-1 pl-5 text-sm">
            {result.rules.map((f, i) => (
              <li key={i}>{ruleFindingText(f, result.paragraphs)}</li>
            ))}
          </ul>
        )}
      </div>
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-sm font-semibold">
            {t("graduate.documents.check.aiTitle")}
          </h3>
          <Badge variant="outline">
            {result.isExample
              ? t("graduate.documents.check.example")
              : t("graduate.documents.common.aiWritten")}
          </Badge>
          <Badge variant="secondary">
            {t("graduate.documents.common.referenceOnly")}
          </Badge>
        </div>
        {result.ai ? (
          <ul className="flex flex-col gap-2">
            {result.ai.map((it, i) => (
              <li
                key={i}
                className="flex flex-col gap-1 rounded-lg bg-muted p-3 text-sm"
              >
                <span className="text-xs text-muted-foreground">
                  {aiCategoryLabel(it.category)} · {where(it.paragraph)}
                </span>
                <span>{it.note}</span>
                <span className="text-muted-foreground">{it.suggestion}</span>
              </li>
            ))}
          </ul>
        ) : (
          <FormMessage tone="info">
            {result.aiMessage ?? t("graduate.documents.check.aiFailed")}{" "}
            <Link
              href="/counsel"
              className="font-medium text-primary underline-offset-4 hover:underline"
            >
              {t("graduate.documents.check.counselLink")}
            </Link>
          </FormMessage>
        )}
        <p className="text-xs text-muted-foreground">
          {t("graduate.documents.check.disclaimer")}
        </p>
      </div>
    </div>
  );
}
