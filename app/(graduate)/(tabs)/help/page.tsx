import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { FaqAssistant } from "@/components/ext-ai/faq-assistant";
import { InstitutionContact } from "@/components/institution/institution-parts";
import {
  SupportPageHeader,
  SupportSkeleton,
} from "@/components/support/page-parts";
import { getRuleNumbers } from "@/lib/data/support";
import { koT } from "@/lib/i18n";
import { getT } from "@/lib/i18n-server";
import { buildFaqItems } from "@/lib/support/faq";

export const metadata: Metadata = { title: koT("graduate.pages.help.title") };

/** 도움말 (설계서 "졸업생 FAQ" 12문항). 로그인 없이 볼 수 있다. */
export default async function HelpPage() {
  const t = await getT();
  return (
    <div className="flex flex-col gap-6">
      <SupportPageHeader
        title={t("graduate.pages.help.title")}
        intro={t("graduate.support.help.intro")}
      />
      <FaqAssistant />
      <Suspense fallback={<SupportSkeleton rows={6} t={t} />}>
        <FaqList />
      </Suspense>
      <p className="text-sm text-muted-foreground">
        {t("graduate.support.help.askCounsel")}{" "}
        <Link
          href="/counsel"
          className="font-medium text-primary underline-offset-4 hover:underline"
        >
          {t("graduate.support.help.askCounselLink")}
        </Link>
      </p>
      <InstitutionContact />
    </div>
  );
}

/** 숫자(48시간, 3개, 3일)는 요청마다 규칙 설정값에서 읽는다. 관리자가 바꾸면 바로 반영된다. */
async function FaqList() {
  await connection();
  const t = await getT();
  const items = buildFaqItems(await getRuleNumbers(), undefined, t);
  return (
    <div className="flex flex-col divide-y rounded-xl ring-1 ring-foreground/10">
      {items.map((item) => (
        <details key={item.id} id={`faq-${item.id}`} className="group px-4">
          <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 py-3 font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/50 [&::-webkit-details-marker]:hidden">
            <span>{item.question}</span>
            <span
              aria-hidden
              className="text-muted-foreground transition-transform group-open:rotate-45"
            >
              +
            </span>
          </summary>
          <div className="flex flex-col gap-2 pb-4 text-muted-foreground">
            <p>{item.answer}</p>
            {item.link ? (
              <Link
                href={item.link.href}
                className="font-medium text-primary underline-offset-4 hover:underline"
              >
                {item.link.label}
              </Link>
            ) : null}
          </div>
        </details>
      ))}
    </div>
  );
}
