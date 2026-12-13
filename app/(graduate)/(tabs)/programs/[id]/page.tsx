import { ChevronLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import {
  jobLabel,
  programTypeLabel,
  regionLabel,
  selectionTypeLabel,
} from "@/lib/programs/labels";
import { InterviewQuestions } from "@/components/ext-ai/interview-questions";
import { ProgramDetailLive } from "@/components/programs/program-detail-live";
import { ListSkeleton } from "@/components/programs/skeletons";
import { ProgramReviews } from "@/components/surveys/program-reviews";
import { PartnerApplySection } from "@/components/partners/partner-apply-section";
import { requireRole } from "@/lib/auth";
import { getProgramDetail } from "@/lib/data/programs";
import { formatKstDate, formatKstDateTime } from "@/lib/datetime";
import { isUuid } from "@/lib/security/validation";
import { koT, type MessageKey } from "@/lib/i18n";
import { getT } from "@/lib/i18n-server";
import { cancelDeadline } from "@/lib/programs/applications";
import { selectionWeightsOrDefault, scoreRuleRows } from "@/lib/programs/rules";
import { eligibilityRuleTexts } from "@/lib/programs/view";
import { formatRatio } from "@/lib/scoring/competition";

export const metadata: Metadata = {
  title: koT("graduate.pages.programDetail.title"),
};

type Params = Promise<{ id: string }>;

/** 프로그램 상세: 일정, 자격, 선발 방식, 선발 점수 공개 규칙, 지난 회차 경쟁률·커트라인, 추천 이유, 담기·신청 버튼 */
export default async function ProgramDetailPage({
  params,
}: {
  params: Params;
}) {
  const t = await getT();
  return (
    <div className="flex flex-col gap-5">
      <Link
        href="/programs"
        className="inline-flex h-11 w-fit items-center gap-1 rounded-lg pr-3 text-sm font-medium text-primary outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <ChevronLeft aria-hidden className="size-4" />
        {t("graduate.programs.detail.back")}
      </Link>
      <Suspense fallback={<ListSkeleton count={2} t={t} />}>
        <DetailContent params={params} />
      </Suspense>
    </div>
  );
}

function Section({
  id,
  heading,
  children,
}: {
  id: string;
  heading: string;
  children: React.ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <h2 id={id} className="text-base font-semibold">
        {heading}
      </h2>
      {children}
    </section>
  );
}

function Row({ term, children }: { term: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 sm:flex-row sm:gap-3">
      <dt className="shrink-0 text-sm text-muted-foreground sm:w-28">{term}</dt>
      <dd className="text-sm">{children}</dd>
    </div>
  );
}

async function DetailContent({ params }: { params: Params }) {
  await connection();
  const { id } = await params;
  const user = await requireRole(
    ["graduate"],
    `/programs/${encodeURIComponent(id)}`,
  );
  if (!isUuid(id)) notFound();
  const data = await getProgramDetail(user.id, id);
  if (!data) notFound();
  const t = await getT();

  const { card, prevProgram, rules } = data;
  const { program, stats, recommendation } = card;
  const notSet = t("graduate.programs.detail.notSet");
  const when = (v: string | null) =>
    v ? formatKstDateTime(v, t.locale) : notSet;
  const eligibilityTexts = eligibilityRuleTexts(program.eligibility, t);
  const separator = t("graduate.programs.eligibility.separator");
  const selective = program.selection_type !== "first_come";
  const freeCancelUntil = cancelDeadline(program, rules.cancelDeadlineDays);

  return (
    <article aria-labelledby="program-title" className="flex flex-col gap-6">
      <header className="flex flex-col gap-2">
        <p className="text-sm text-muted-foreground">
          {programTypeLabel(program.type)} ·{" "}
          {selectionTypeLabel(program.selection_type)}
        </p>
        <h1 id="program-title" className="text-2xl font-bold tracking-tight">
          {program.title}
        </h1>
        {program.org_name ? (
          <p className="text-muted-foreground">
            {t("graduate.programs.detail.orgName", { org: program.org_name })}
          </p>
        ) : null}
        {program.job_tags.length > 0 ? (
          <ul
            aria-label={t("graduate.programs.detail.jobTags")}
            className="flex flex-wrap gap-1.5"
          >
            {program.job_tags.map((tag) => (
              <li
                key={tag}
                className="rounded-full bg-muted px-2.5 py-0.5 text-xs"
              >
                {jobLabel(tag)}
              </li>
            ))}
          </ul>
        ) : null}
      </header>

      <ProgramDetailLive card={card} serverNow={data.serverNow} />

      {/* 확장 X11: 기업 공고면 기업 정보 제공 동의·면접 시간·결과 */}
      <Suspense fallback={null}>
        <PartnerApplySection programId={program.id} />
      </Suspense>

      {recommendation?.reason ? (
        <Section
          id="recommend-title"
          heading={t("graduate.programs.detail.recommendTitle")}
        >
          <p className="text-sm">{recommendation.reason}</p>
          {recommendation.reason_source === "ai" ? (
            <p className="text-xs text-muted-foreground">
              {t("graduate.programs.detail.aiNote")}
            </p>
          ) : null}
        </Section>
      ) : null}

      {program.description ? (
        <Section
          id="description-title"
          heading={t("graduate.programs.detail.descriptionTitle")}
        >
          <p className="text-sm whitespace-pre-line">{program.description}</p>
        </Section>
      ) : null}

      <InterviewQuestions programId={program.id} />

      <Section
        id="schedule-title"
        heading={t("graduate.programs.detail.scheduleTitle")}
      >
        <dl className="flex flex-col gap-2">
          {program.wish_opens_at ? (
            <Row term={t("graduate.programs.detail.wishOpens")}>
              {when(program.wish_opens_at)}
            </Row>
          ) : null}
          <Row term={t("graduate.programs.detail.applyOpens")}>
            {when(program.apply_opens_at)}
          </Row>
          <Row term={t("graduate.programs.detail.applyCloses")}>
            {when(program.apply_closes_at)}
          </Row>
          <Row term={t("graduate.programs.detail.period")}>
            {program.starts_at
              ? t("graduate.programs.detail.periodValue", {
                  start: formatKstDate(program.starts_at, t.locale),
                  end: formatKstDate(
                    program.ends_at ?? program.starts_at,
                    t.locale,
                  ),
                })
              : notSet}
          </Row>
          {freeCancelUntil != null ? (
            <Row term={t("graduate.programs.detail.cancelDeadline")}>
              {formatKstDateTime(freeCancelUntil, t.locale)}
            </Row>
          ) : null}
          {program.location ? (
            <Row term={t("graduate.programs.detail.location")}>
              {program.location}
            </Row>
          ) : null}
          {program.region ? (
            <Row term={t("graduate.programs.detail.region")}>
              {regionLabel(program.region)}
            </Row>
          ) : null}
        </dl>
        <p className="text-xs text-muted-foreground">
          {t("common.timezoneNote")}
        </p>
      </Section>

      <Section
        id="eligibility-title"
        heading={t("graduate.programs.eligibility.title")}
      >
        {eligibilityTexts.length === 0 ? (
          <p className="text-sm">{t("graduate.programs.eligibility.none")}</p>
        ) : (
          <ul className="list-disc pl-5 text-sm">
            {eligibilityTexts.map((text) => (
              <li key={text}>{text}</li>
            ))}
          </ul>
        )}
        {eligibilityTexts.length > 0 ? (
          <p
            className={
              card.ineligibleReasons.length > 0
                ? "text-sm text-destructive"
                : "text-sm text-muted-foreground"
            }
          >
            {card.ineligibleReasons.length > 0
              ? t("graduate.programs.eligibility.notMine", {
                  reasons: card.ineligibleReasons.join(separator),
                })
              : t("graduate.programs.eligibility.mine")}
          </p>
        ) : null}
      </Section>

      <Section
        id="selection-title"
        heading={t("graduate.programs.detail.selectionTitle")}
      >
        <p className="text-sm font-medium">
          {selectionTypeLabel(program.selection_type)}
        </p>
        <p className="text-sm">
          {t(
            `graduate.programs.detail.selectionDesc.${program.selection_type}` as MessageKey,
          )}
        </p>
        <ul className="list-disc pl-5 text-sm">
          <li>
            {t("graduate.programs.detail.capacity", {
              capacity: program.capacity,
            })}
          </li>
          {program.waitlist_limit != null ? (
            <li>
              {t("graduate.programs.detail.waitlistLimit", {
                limit: program.waitlist_limit,
              })}
            </li>
          ) : null}
          {program.confirm_hours > 0 ? (
            <li>
              {t("graduate.programs.detail.confirmRule", {
                hours: program.confirm_hours,
              })}
            </li>
          ) : null}
        </ul>
      </Section>

      {selective ? (
        <Section
          id="score-rule-title"
          heading={t("graduate.programs.detail.scoreRuleTitle")}
        >
          <p className="text-sm">
            {t("graduate.programs.detail.scoreRuleLead")}
          </p>
          <table className="w-full text-sm">
            <caption className="sr-only">
              {t("graduate.programs.detail.scoreRuleTitle")}
            </caption>
            <tbody>
              {scoreRuleRows(
                selectionWeightsOrDefault(rules.selectionWeights),
                t,
              ).map((row) => (
                <tr key={row.label} className="border-b last:border-b-0">
                  <th scope="row" className="py-2 pr-2 text-left font-normal">
                    {row.label}
                  </th>
                  <td className="py-2 text-right whitespace-nowrap tabular-nums">
                    {row.points}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="text-xs text-muted-foreground">
            {t("graduate.programs.detail.scoreRulePrivacy")}
          </p>
        </Section>
      ) : null}

      <Section
        id="prev-title"
        heading={t("graduate.programs.detail.prevTitle")}
      >
        {stats.prev_program_id ? (
          <ul className="flex flex-col gap-1 text-sm">
            {prevProgram ? (
              <li className="text-muted-foreground">
                {t("graduate.programs.detail.prevProgram", {
                  title: prevProgram.title,
                  date: formatKstDate(prevProgram.apply_opens_at, t.locale),
                })}
              </li>
            ) : null}
            {stats.prev_ratio != null ? (
              <li>
                {t("graduate.programs.detail.prevRatio", {
                  ratio: formatRatio(stats.prev_ratio),
                })}
              </li>
            ) : null}
            {stats.prev_cutoff_score != null ? (
              <li>
                {t("graduate.programs.detail.prevCutoff", {
                  score: stats.prev_cutoff_score,
                })}
              </li>
            ) : null}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">
            {t("graduate.programs.detail.prevNone")}
          </p>
        )}
      </Section>

      <Suspense fallback={null}>
        <ProgramReviews programId={program.id} />
      </Suspense>
    </article>
  );
}
