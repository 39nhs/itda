import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import {
  MentoringNotice,
  industryLabel,
  jobLabel,
  topicLabel,
} from "@/components/mentoring/parts";
import { PrintButton } from "@/components/mentoring/print-button";
import {
  SupportLoadError,
  SupportSkeleton,
} from "@/components/support/page-parts";
import { Button } from "@/components/ui/button";
import { requireRole } from "@/lib/auth";
import { getCertificate, getMentoringStatus } from "@/lib/data/mentoring";
import { formatKstDate } from "@/lib/datetime";
import { t } from "@/lib/i18n";
import { parseQuarterParams } from "@/lib/mentoring/quarter";

const title = t("graduate.mentoring.certificate.title");

export const metadata: Metadata = { title };

/**
 * 멘토링 활동 확인서 (분기, 인쇄용). ?y=2027&q=1. 하단 탭 없는 화면에 두어 그대로 인쇄한다.
 * 대화를 마친 일정만 세고 멘티 정보는 넣지 않는다 (RPC mentor_activity_certificate).
 */
export default function CertificatePage({
  searchParams,
}: PageProps<"/mentoring/me/certificate">) {
  return (
    <Suspense fallback={<SupportSkeleton rows={4} />}>
      <CertificateContent searchParams={searchParams} />
    </Suspense>
  );
}

function first(v: string | string[] | undefined): string | undefined {
  return Array.isArray(v) ? v[0] : v;
}

async function CertificateContent({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await connection();
  await requireRole(["graduate"], "/mentoring/me");
  const sp = await searchParams;
  const back = (
    <Button asChild variant="outline" className="h-11 w-fit print:hidden">
      <Link href="/mentoring/me">
        {t("graduate.mentoring.certificate.back")}
      </Link>
    </Button>
  );
  const q = parseQuarterParams(first(sp.y), first(sp.q), new Date());
  if (!q)
    return (
      <div className="flex flex-col gap-4">
        <MentoringNotice>
          {t("graduate.mentoring.certificate.invalid")}
        </MentoringNotice>
        {back}
      </div>
    );

  let enabled: boolean;
  let cert;
  try {
    enabled = (await getMentoringStatus()).enabled;
    cert = enabled ? await getCertificate(q.year, q.quarter) : null;
  } catch {
    return <SupportLoadError messageKey="graduate.mentoring.loadError" />;
  }
  if (!enabled)
    return (
      <MentoringNotice>{t("graduate.mentoring.disabled")}</MentoringNotice>
    );
  if (!cert || cert.count === 0)
    return (
      <div className="flex flex-col gap-4">
        <MentoringNotice>
          {t("graduate.mentoring.certificate.empty")}
        </MentoringNotice>
        {back}
      </div>
    );

  const rows: [string, string][] = [
    [t("graduate.mentoring.certificate.name"), cert.mentor.name ?? ""],
    [t("graduate.mentoring.certificate.dept"), cert.mentor.dept ?? ""],
    [t("graduate.mentoring.certificate.job"), jobLabel(cert.mentor.job)],
    [
      t("graduate.mentoring.certificate.company"),
      cert.mentor.company ?? industryLabel(cert.mentor.industry),
    ],
    [
      t("graduate.mentoring.certificate.period"),
      t("graduate.mentoring.certificate.periodValue", {
        start: formatKstDate(cert.periodStart),
        end: formatKstDate(cert.periodEnd),
      }),
    ],
    [
      t("graduate.mentoring.certificate.count"),
      t("graduate.mentoring.certificate.countValue", {
        count: cert.count,
        minutes: cert.totalMinutes,
      }),
    ],
  ];

  return (
    <article className="mx-auto flex max-w-2xl flex-col gap-6 rounded-xl border p-6 print:border-0 print:p-0">
      <header className="flex flex-col items-center gap-2 text-center">
        <h1 className="text-2xl font-bold tracking-widest">{title}</h1>
        <p className="text-xs text-muted-foreground">
          {t("graduate.mentoring.certificate.no", { no: cert.certificateNo })}
        </p>
      </header>
      <dl className="grid grid-cols-[8rem_1fr] gap-x-4 gap-y-2 text-sm">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="font-medium">{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      <section aria-labelledby="cert-sessions" className="flex flex-col gap-2">
        <h2 id="cert-sessions" className="text-sm font-semibold">
          {t("graduate.mentoring.certificate.sessions")}
        </h2>
        <ol className="list-decimal space-y-1 pl-5 text-sm">
          {cert.sessions.map((s, i) => (
            <li key={i}>
              {t("graduate.mentoring.certificate.sessionRow", {
                date: formatKstDate(s.date),
                topic: topicLabel(s.topic),
                minutes: s.minutes,
              })}
            </li>
          ))}
        </ol>
      </section>
      <p className="text-sm leading-relaxed">
        {t("graduate.mentoring.certificate.statement")}
      </p>
      <footer className="flex flex-col items-center gap-1 text-sm">
        <p>
          {t("graduate.mentoring.certificate.issuedAt", {
            date: formatKstDate(cert.issuedAt),
          })}
        </p>
        <p className="font-semibold">
          {t("graduate.mentoring.certificate.issuer")}
        </p>
      </footer>
      <div className="flex flex-wrap gap-2 print:hidden">
        <PrintButton label={t("graduate.mentoring.certificate.print")} />
        {back}
      </div>
    </article>
  );
}
