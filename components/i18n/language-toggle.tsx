"use client";

import { Languages } from "lucide-react";
import { useTransition } from "react";
import { setLocaleAction } from "@/lib/actions/locale";
import { useLocale, useT } from "@/lib/i18n-client";
import { LOCALES, type Locale } from "@/lib/locale";
import { cn } from "@/lib/utils";

/** 언어 이름은 그 언어로 적는다 (어느 화면에서도 자기 언어를 찾을 수 있게). */
const NATIVE_NAME: Record<Locale, string> = { ko: "한국어", en: "English" };

/**
 * 화면 언어 토글 (한국어 / English). 졸업생 설정 화면과 가입 전 화면 머리에 둔다.
 * 고르면 쿠키를 바꾸고 화면을 다시 그린다. `compact`는 머리 막대용 작은 모양.
 */
export function LanguageToggle({ compact = false }: { compact?: boolean }) {
  const current = useLocale();
  const t = useT();
  const [pending, startTransition] = useTransition();

  return (
    <div
      role="group"
      aria-label={t("graduate.locale.label")}
      className={cn("flex items-center gap-2", compact && "gap-1")}
    >
      {!compact && (
        <Languages aria-hidden className="size-4 text-muted-foreground" />
      )}
      {LOCALES.map((locale) => {
        const active = locale === current;
        return (
          <button
            key={locale}
            type="button"
            lang={locale}
            aria-pressed={active}
            disabled={pending}
            onClick={() => {
              if (active) return;
              startTransition(async () => {
                await setLocaleAction(locale);
              });
            }}
            className={cn(
              "rounded-md border px-3 text-sm font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-60",
              compact ? "h-9" : "h-11",
              active
                ? "border-primary bg-primary text-primary-foreground"
                : "bg-background hover:bg-muted",
            )}
          >
            {NATIVE_NAME[locale]}
          </button>
        );
      })}
    </div>
  );
}
