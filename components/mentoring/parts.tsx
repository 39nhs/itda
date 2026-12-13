/**
 * 동문 멘토링 화면 공용 조각 (서버 컴포넌트). 폼 제출은 components/staff-ops/action-form.tsx의 ActionForm을 쓴다.
 */
import Link from "next/link";
import { ActionForm, SubmitButton } from "@/components/staff-ops/action-form";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { JOB_CATEGORY } from "@/lib/codes";
import {
  formatKstDate,
  formatKstDateTime,
  toKstIsoString,
} from "@/lib/datetime";
import { t, type MessageKey } from "@/lib/i18n";
import {
  cancelRequestAction,
  chooseSlotAction,
  reportAction,
  reviewAction,
} from "@/lib/mentoring/actions";
import {
  REPORT_REASONS,
  REPORT_DETAIL_MAX,
  REVIEW_COMMENT_MAX,
  type MentorIndustry,
  type MentorRegion,
  type MentorTopic,
  type RequestState,
} from "@/lib/mentoring/codes";
import type { MentorCard, RequestView } from "@/lib/mentoring/parse";
import { cn } from "@/lib/utils";

export const inputClass =
  "w-full rounded-lg border border-input bg-transparent px-3 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30";
export const selectClass = `${inputClass} h-11`;

export function jobLabel(code: string | null): string {
  return (code && JOB_CATEGORY.label(code)) ?? "";
}
export function topicLabel(code: MentorTopic | null): string {
  return code ? t(`graduate.mentoring.topic.${code}` as MessageKey) : "";
}
export function industryLabel(code: MentorIndustry | null): string {
  return code ? t(`graduate.mentoring.industry.${code}` as MessageKey) : "";
}
export function regionLabel(code: MentorRegion | null): string {
  return code ? t(`graduate.mentoring.region.${code}` as MessageKey) : "";
}
export function yearsLabel(years: number | null): string {
  if (years === null) return "";
  return years === 0
    ? t("graduate.mentoring.card.yearsZero")
    : t("graduate.mentoring.card.years", { years });
}

function KstText({ value, dateOnly }: { value: string; dateOnly?: boolean }) {
  return (
    <time dateTime={toKstIsoString(value)}>
      {dateOnly ? formatKstDate(value) : formatKstDateTime(value)}
    </time>
  );
}

/** 멘토 요약 (직무 · 업종(회사) · 연차 / 학과 · 지역 / 주제) */
export function MentorSummary({
  mentor,
  className,
}: {
  mentor: MentorCard;
  className?: string;
}) {
  const company = mentor.company
    ? `${mentor.company} (${industryLabel(mentor.industry)})`
    : t("graduate.mentoring.card.industryOnly", {
        industry: industryLabel(mentor.industry),
      });
  return (
    <div className={cn("flex flex-col gap-1 text-sm", className)}>
      <p className="font-medium">
        {[jobLabel(mentor.job), yearsLabel(mentor.years)]
          .filter(Boolean)
          .join(" · ")}
      </p>
      <p className="text-muted-foreground">{company}</p>
      <p className="text-muted-foreground">
        {[mentor.dept, regionLabel(mentor.region)].filter(Boolean).join(" · ")}
      </p>
      {mentor.topics.length > 0 ? (
        <ul
          className="flex flex-wrap gap-1"
          aria-label={t("graduate.mentoring.profile.topics")}
        >
          {mentor.topics.map((tp) => (
            <li key={tp}>
              <Badge variant="secondary">{topicLabel(tp)}</Badge>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/** 신청 상태 한 줄 */
export function stateText(r: RequestView): string {
  const key = `graduate.mentoring.state.${r.state}` as MessageKey;
  if (r.state === "pending")
    return t(key, { date: formatKstDateTime(r.expiresAt) });
  if (r.state === "scheduled" && r.scheduledAt)
    return t(key, { date: formatKstDateTime(r.scheduledAt) });
  return t(key);
}

export function StateBadge({ state }: { state: RequestState }) {
  const tone =
    state === "stopped" ||
    state === "declined" ||
    state === "expired" ||
    state === "cancelled"
      ? "outline"
      : state === "done"
        ? "secondary"
        : "default";
  return (
    <Badge variant={tone}>
      {t(`staff.mentoring.state.${state}` as MessageKey)}
    </Badge>
  );
}

/** 질문 3개 */
export function Questions({ r }: { r: RequestView }) {
  return (
    <details className="text-sm">
      <summary className="cursor-pointer text-muted-foreground">
        {t("graduate.mentoring.requests.questions")} · {topicLabel(r.topic)}
      </summary>
      <ol className="mt-2 list-decimal space-y-1 pl-5">
        {r.questions.map((q, i) => (
          <li key={i}>{q}</li>
        ))}
      </ol>
    </details>
  );
}

/** 일정이 잡힌 뒤 화상 링크 */
export function SessionInfo({
  r,
  minutes,
}: {
  r: RequestView;
  minutes: number;
}) {
  if (!r.scheduledAt || (r.state !== "scheduled" && r.state !== "done"))
    return null;
  return (
    <div className="flex flex-col gap-2 rounded-lg bg-muted/40 p-3 text-sm">
      <p>
        <KstText value={r.scheduledAt} /> ·{" "}
        {t("graduate.mentoring.session.minutes", { minutes })}
      </p>
      {r.state === "scheduled" ? (
        r.videoUrl ? (
          <Button asChild size="lg" className="h-11 w-fit">
            <a href={r.videoUrl} target="_blank" rel="noopener noreferrer">
              {t("graduate.mentoring.session.video")}
            </a>
          </Button>
        ) : (
          <p className="text-muted-foreground">
            {t("graduate.mentoring.session.videoPending")}
          </p>
        )
      ) : null}
    </div>
  );
}

/** 멘티가 시간 고르기 */
export function ChooseSlotForm({ r }: { r: RequestView }) {
  const now = new Date();
  const slots = r.slots.filter((s) => Date.parse(s) > now.getTime());
  return (
    <ActionForm
      action={chooseSlotAction}
      aria-label={t("graduate.mentoring.slots.chooseTitle")}
    >
      <input type="hidden" name="request_id" value={r.id} />
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium">
          {t("graduate.mentoring.slots.chooseTitle")}
        </legend>
        {slots.map((s) => (
          <label
            key={s}
            className="flex min-h-11 items-center gap-2 rounded-lg border px-3 text-sm has-[:checked]:border-primary"
          >
            <input
              type="radio"
              name="slot"
              value={s}
              required
              className="size-4 accent-primary"
            />
            <KstText value={s} />
          </label>
        ))}
      </fieldset>
      <SubmitButton size="lg" className="h-11 w-fit">
        {t("graduate.mentoring.slots.choose")}
      </SubmitButton>
    </ActionForm>
  );
}

export function CancelForm({ r }: { r: RequestView }) {
  return (
    <ActionForm action={cancelRequestAction}>
      <input type="hidden" name="request_id" value={r.id} />
      <SubmitButton variant="outline" className="h-11 w-fit">
        {t("graduate.mentoring.cancel.button")}
      </SubmitButton>
    </ActionForm>
  );
}

/** 후기: 3문항 별점 + 한 줄. role에 따라 문항이 다르다 */
export function ReviewForm({ r }: { r: RequestView }) {
  const qs =
    r.role === "mentee"
      ? (["menteeQ1", "menteeQ2", "menteeQ3"] as const)
      : (["mentorQ1", "mentorQ2", "mentorQ3"] as const);
  return (
    <ActionForm
      action={reviewAction}
      aria-label={t("graduate.mentoring.review.title")}
    >
      <input type="hidden" name="request_id" value={r.id} />
      <p className="text-sm font-medium">
        {t("graduate.mentoring.review.title")}
      </p>
      <p className="text-xs text-muted-foreground">
        {t("graduate.mentoring.review.description")}
      </p>
      {qs.map((q, i) => (
        <fieldset key={q} className="flex flex-col gap-1">
          <legend className="text-sm">
            {t(`graduate.mentoring.review.${q}`)}
          </legend>
          <div className="flex flex-wrap gap-1">
            {[1, 2, 3, 4, 5].map((n) => (
              <label
                key={n}
                className="flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-lg border text-sm has-[:checked]:border-primary has-[:checked]:bg-primary/10 has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/50"
              >
                <input
                  type="radio"
                  name={`r${i + 1}`}
                  value={n}
                  required
                  className="sr-only"
                />
                <span aria-hidden>{n}</span>
                <span className="sr-only">
                  {t("graduate.mentoring.review.star", { n })}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      ))}
      <label className="flex flex-col gap-1 text-sm">
        {t("graduate.mentoring.review.comment")}
        <input
          name="comment"
          maxLength={REVIEW_COMMENT_MAX}
          className={`${inputClass} h-11`}
        />
      </label>
      <SubmitButton size="lg" className="h-11 w-fit">
        {t("graduate.mentoring.review.submit")}
      </SubmitButton>
    </ActionForm>
  );
}

/** 신고 (대화 화면·후기에서). 접어 두고 열어서 보낸다 */
export function ReportForm({
  r,
  source,
}: {
  r: RequestView;
  source: "conversation" | "review";
}) {
  if (r.reported)
    return (
      <p className="text-xs text-muted-foreground">
        {t("graduate.mentoring.report.sent")}
      </p>
    );
  return (
    <details className="text-sm">
      <summary className="cursor-pointer text-muted-foreground underline-offset-4 hover:underline">
        {t("graduate.mentoring.report.open")}
      </summary>
      <ActionForm
        action={reportAction}
        className="mt-2 rounded-lg border p-3"
        aria-label={t("graduate.mentoring.report.title")}
      >
        <input type="hidden" name="request_id" value={r.id} />
        <input type="hidden" name="source" value={source} />
        <p className="text-xs text-muted-foreground">
          {t("graduate.mentoring.report.description")}
        </p>
        <label className="flex flex-col gap-1">
          {t("graduate.mentoring.report.reason")}
          <select
            name="reason"
            required
            className={selectClass}
            defaultValue=""
          >
            <option value="" disabled>
              {t("graduate.mentoring.form.choose")}
            </option>
            {REPORT_REASONS.map((x) => (
              <option key={x} value={x}>
                {t(`graduate.mentoring.report.reasons.${x}`)}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          {t("graduate.mentoring.report.detail")}
          <textarea
            name="detail"
            maxLength={REPORT_DETAIL_MAX}
            rows={3}
            className={inputClass}
          />
        </label>
        <SubmitButton variant="destructive" className="h-11 w-fit">
          {t("graduate.mentoring.report.submit")}
        </SubmitButton>
      </ActionForm>
    </details>
  );
}

/** 멘토링 화면 위쪽 이동 링크 */
export function MentoringNav({
  current,
  activeRequests,
  maxActive,
}: {
  current: "list" | "requests" | "me";
  activeRequests: number;
  maxActive: number;
}) {
  const items = [
    {
      href: "/mentoring",
      key: "list" as const,
      label: t("graduate.mentoring.nav.list"),
    },
    {
      href: "/mentoring/requests",
      key: "requests" as const,
      label: t("graduate.mentoring.nav.requests", {
        count: activeRequests,
        max: maxActive,
      }),
    },
    {
      href: "/mentoring/me",
      key: "me" as const,
      label: t("graduate.mentoring.nav.me"),
    },
  ];
  return (
    <nav aria-label={t("graduate.mentoring.title")}>
      <ul className="flex flex-wrap gap-2">
        {items.map((it) => (
          <li key={it.key}>
            <Link
              href={it.href}
              aria-current={current === it.key ? "page" : undefined}
              className={cn(
                "inline-flex min-h-11 items-center rounded-full border px-4 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                current === it.key
                  ? "border-primary bg-primary/10 font-semibold text-primary"
                  : "text-muted-foreground",
              )}
            >
              {it.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

export function MentoringNotice({ children }: { children: React.ReactNode }) {
  return (
    <p className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">
      {children}
    </p>
  );
}
