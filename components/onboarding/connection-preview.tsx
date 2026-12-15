import { Check, MessageCircle } from "lucide-react";
import type { T } from "@/lib/i18n";

/**
 * 랜딩의 그림: 졸업생의 체크인 답 → 이어지는 선 → 상담사의 연락.
 * 실제 화면의 말투와 모양을 줄인 예시다. 화면 읽기 프로그램에는 한 문장으로 알린다.
 */
export function ConnectionPreview({ t }: { t: T }) {
  const p = (k: "question" | "answer" | "counselor" | "message" | "next") =>
    t(`graduate.landing.preview.${k}`);
  return (
    <div
      role="img"
      aria-label={t("graduate.landing.preview.label")}
      className="relative mx-auto w-full max-w-sm rounded-3xl bg-secondary p-5"
    >
      <div className="rounded-2xl border bg-card p-4 shadow-sm">
        <p className="text-sm font-semibold">{p("question")}</p>
        <div className="mt-3 flex gap-2">
          {[1, 2, 3, 4, 5].map((n) => (
            <span
              key={n}
              className={
                n === 2
                  ? "flex h-10 flex-1 items-center justify-center rounded-lg bg-primary text-sm font-bold text-primary-foreground"
                  : "flex h-10 flex-1 items-center justify-center rounded-lg border text-sm text-muted-foreground"
              }
            >
              {n}
            </span>
          ))}
        </div>
        <p className="mt-3 flex items-center gap-1.5 text-sm text-muted-foreground">
          <Check className="size-4 text-thread-strong" />
          {p("answer")}
        </p>
      </div>
      <svg viewBox="0 0 320 64" className="block h-16 w-full" fill="none">
        <path
          d="M60 0C60 40 260 24 260 64"
          stroke="var(--thread)"
          strokeWidth="4"
          strokeLinecap="round"
        />
      </svg>
      <div className="rounded-2xl border bg-card p-4 shadow-sm">
        <p className="flex items-center gap-2 text-sm font-semibold">
          <span className="flex size-8 items-center justify-center rounded-full bg-thread/15 text-thread-strong">
            <MessageCircle className="size-4" />
          </span>
          {p("counselor")}
        </p>
        <p className="mt-2 text-sm leading-relaxed">{p("message")}</p>
        <p className="mt-3 inline-flex rounded-full bg-thread/15 px-3 py-1 text-xs font-semibold text-thread-strong">
          {p("next")}
        </p>
      </div>
    </div>
  );
}
