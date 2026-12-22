"use client";

/**
 * 오류·404 화면의 공통 몸통. error.tsx(각 영역)와 not-found.tsx가 쓴다.
 *
 * - 졸업생 영역은 레이아웃의 LocaleBoundary 안이라 화면 언어(useT)를 따르고, 그 밖은 한국어다.
 * - 원래 오류 메시지는 보여 주지 않는다. 문의할 때 서버 기록과 맞춰 볼 수 있게 오류 번호(digest)만 보여 준다.
 * - 서버 오류 기록은 instrumentation.ts가 하므로 여기서는 브라우저 콘솔에만 남긴다.
 */
import Link from "next/link";
import { useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import { useT } from "@/lib/i18n-client";
import { errorDigest } from "@/lib/ops/error-digest";

const boxClass = "flex flex-col items-start gap-4 py-10";
const titleClass =
  "text-2xl leading-snug font-bold tracking-tight text-balance outline-none";

export function ErrorView({
  error,
  retry,
  homeHref,
}: {
  error: unknown;
  retry: () => void;
  homeHref: string;
}) {
  const t = useT();
  const titleRef = useRef<HTMLHeadingElement>(null);
  const digest = errorDigest(error);

  useEffect(() => {
    console.error(error);
    // 화면이 통째로 바뀌므로 화면 읽기 프로그램이 제목부터 읽게 한다
    titleRef.current?.focus();
  }, [error]);

  return (
    <section className={boxClass}>
      <h1 ref={titleRef} tabIndex={-1} className={titleClass}>
        {t("common.errorPage.title")}
      </h1>
      <p className="leading-relaxed text-muted-foreground">
        {t("common.errorPage.description")}
      </p>
      <div className="flex flex-wrap gap-3">
        <Button type="button" className="h-11 px-4" onClick={() => retry()}>
          {t("common.errorPage.retry")}
        </Button>
        <Button asChild variant="outline" className="h-11 px-4">
          <Link href={homeHref}>{t("common.errorPage.back")}</Link>
        </Button>
      </div>
      {digest && (
        <p className="text-sm text-muted-foreground">
          {t("common.errorPage.code", { code: digest })}
        </p>
      )}
    </section>
  );
}

export function NotFoundView({ homeHref }: { homeHref: string }) {
  const t = useT();
  return (
    <section className={boxClass}>
      <h1 className={titleClass}>{t("common.notFoundPage.title")}</h1>
      <p className="leading-relaxed text-muted-foreground">
        {t("common.notFoundPage.description")}
      </p>
      <Button asChild className="h-11 px-4">
        <Link href={homeHref}>{t("common.notFoundPage.back")}</Link>
      </Button>
    </section>
  );
}
