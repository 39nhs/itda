import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import {
  CancelForm,
  MentoringNav,
  MentoringNotice,
  Questions,
  ReportForm,
  ReviewForm,
  SessionInfo,
  StateBadge,
  inputClass,
  selectClass,
  stateText,
  topicLabel,
} from "@/components/mentoring/parts";
import { ActionForm, SubmitButton } from "@/components/staff-ops/action-form";
import {
  SupportLoadError,
  SupportPageHeader,
  SupportSection,
  SupportSkeleton,
} from "@/components/support/page-parts";
import { Button } from "@/components/ui/button";
import { requireRole } from "@/lib/auth";
import { JOB_CATEGORY } from "@/lib/codes";
import { getMentoringStatus, getMyRequests } from "@/lib/data/mentoring";
import { formatKstDate, toKstIsoString } from "@/lib/datetime";
import { t, type MessageKey } from "@/lib/i18n";
import {
  proposeSlotsAction,
  respondRequestAction,
  saveMentorProfileAction,
  setAcceptingAction,
} from "@/lib/mentoring/actions";
import {
  INTRO_MAX,
  MENTOR_INDUSTRIES,
  MENTOR_REGIONS,
  MENTOR_TOPICS,
} from "@/lib/mentoring/codes";
import type {
  MentoringLimits,
  MentoringStatus,
  RequestView,
} from "@/lib/mentoring/parse";
import { recentQuarters } from "@/lib/mentoring/quarter";

const title = t("graduate.mentoring.me.title");

export const metadata: Metadata = { title };

/**
 * 멘토로 참여하기: 멘토 등록(프로필·금지 사항 동의) → 재직 확인 대기 → 받은 신청 수락·시간 제시·후기,
 * 분기별 활동 확인서. 자격: 이 시스템에서 취업 확인된 동문 또는 팀이 초대한 동문.
 */
export default function MentorMePage() {
  return (
    <div className="flex flex-col gap-6">
      <SupportPageHeader
        title={title}
        intro={t("graduate.mentoring.me.intro")}
      />
      <Suspense fallback={<SupportSkeleton rows={4} />}>
        <MeContent />
      </Suspense>
    </div>
  );
}

type Enabled = Extract<MentoringStatus, { enabled: true }>;

async function MeContent() {
  await connection();
  await requireRole(["graduate"], "/mentoring/me");
  let status: MentoringStatus;
  let incoming: RequestView[] = [];
  try {
    status = await getMentoringStatus();
    if (status.enabled && status.mentor)
      incoming = (await getMyRequests()).asMentor;
  } catch {
    return <SupportLoadError messageKey="graduate.mentoring.loadError" />;
  }
  if (!status.enabled)
    return (
      <MentoringNotice>{t("graduate.mentoring.disabled")}</MentoringNotice>
    );

  const nav = (
    <MentoringNav
      current="me"
      activeRequests={status.activeRequests}
      maxActive={status.limits.maxActive}
    />
  );

  if (!status.mentor && status.eligibility === null) {
    return (
      <>
        {nav}
        <MentoringNotice>
          {t("graduate.mentoring.me.notEligible")}
        </MentoringNotice>
        <Button asChild variant="outline" className="h-11 w-fit">
          <Link href="/employment">
            {t("graduate.mentoring.me.reportEmployment")}
          </Link>
        </Button>
      </>
    );
  }

  const m = status.mentor;
  return (
    <>
      {nav}
      {m ? <StatusBox status={status} /> : null}

      {m?.status === "approved" ? (
        <SupportSection
          id="mentor-incoming"
          title={t("graduate.mentoring.me.requestsTitle")}
        >
          {incoming.length === 0 ? (
            <MentoringNotice>
              {t("graduate.mentoring.me.requestsEmpty")}
            </MentoringNotice>
          ) : (
            <ul className="flex flex-col gap-4">
              {incoming.map((r) => (
                <IncomingItem key={r.id} r={r} limits={status.limits} />
              ))}
            </ul>
          )}
          <p className="text-xs text-muted-foreground">
            {t("graduate.mentoring.timezone")}
          </p>
        </SupportSection>
      ) : null}

      <SupportSection
        id="mentor-profile"
        title={t("graduate.mentoring.me.profileTitle")}
        description={t("graduate.mentoring.me.profileHint")}
      >
        {m?.status === "suspended" ? (
          <MentoringNotice>
            {t("graduate.mentoring.me.statusBody.suspended")}
          </MentoringNotice>
        ) : (
          <ProfileForm status={status} />
        )}
      </SupportSection>

      {m && (m.status === "approved" || m.status === "suspended") ? (
        <SupportSection
          id="mentor-certificate"
          title={t("graduate.mentoring.me.certificateTitle")}
          description={t("graduate.mentoring.me.certificateDescription")}
        >
          <ul className="flex flex-wrap gap-2">
            {recentQuarters(new Date(), 4).map((q) => (
              <li key={`${q.year}-${q.quarter}`}>
                <Button asChild variant="outline" className="h-11">
                  <Link
                    href={`/mentoring/me/certificate?y=${q.year}&q=${q.quarter}`}
                  >
                    {t("graduate.mentoring.me.certificateLink", q)}
                  </Link>
                </Button>
              </li>
            ))}
          </ul>
        </SupportSection>
      ) : null}
    </>
  );
}

function StatusBox({ status }: { status: Enabled }) {
  const m = status.mentor!;
  return (
    <section
      aria-labelledby="mentor-status"
      className="flex flex-col gap-2 rounded-xl bg-muted/40 p-4"
    >
      <h2 id="mentor-status" className="font-semibold">
        {t(`graduate.mentoring.me.status.${m.status}` as MessageKey)}
      </h2>
      <p className="text-sm">
        {t(`graduate.mentoring.me.statusBody.${m.status}` as MessageKey, {
          used: status.monthUsed,
          limit: m.monthlyLimit,
        })}
      </p>
      {m.status === "invited" ? (
        <p className="text-sm">{t("graduate.mentoring.me.invited")}</p>
      ) : null}
      {m.status === "rejected" && m.reviewNote ? (
        <p className="text-sm text-muted-foreground">
          {t("graduate.mentoring.me.rejectNote", { note: m.reviewNote })}
        </p>
      ) : null}
      {m.status === "approved" ? (
        <ActionForm
          action={setAcceptingAction}
          className="flex-row flex-wrap items-center"
        >
          <span className="text-sm font-medium">
            {m.accepting
              ? t("graduate.mentoring.me.accepting.on")
              : t("graduate.mentoring.me.accepting.off")}
          </span>
          <input
            type="hidden"
            name="accepting"
            value={m.accepting ? "off" : "on"}
          />
          <SubmitButton variant="outline" className="h-11">
            {m.accepting
              ? t("graduate.mentoring.me.accepting.pause")
              : t("graduate.mentoring.me.accepting.resume")}
          </SubmitButton>
        </ActionForm>
      ) : null}
    </section>
  );
}

function ProfileForm({ status }: { status: Enabled }) {
  const m = status.mentor;
  const max = status.limits.monthlyLimitMax;
  const company = m?.companyName ?? status.employment?.company ?? "";
  return (
    <ActionForm
      action={saveMentorProfileAction}
      aria-label={t("graduate.mentoring.me.profileTitle")}
    >
      <input type="hidden" name="limit_max" value={max} />
      {status.dept ? (
        <p className="text-sm text-muted-foreground">
          {t("graduate.mentoring.form.dept", { dept: status.dept })}
        </p>
      ) : null}
      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium">{t("graduate.mentoring.form.job")}</span>
        <select
          name="job"
          required
          defaultValue={m?.job ?? ""}
          className={selectClass}
        >
          <option value="" disabled>
            {t("graduate.mentoring.form.choose")}
          </option>
          {JOB_CATEGORY.options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium">
          {t("graduate.mentoring.form.industry")}
        </span>
        <select
          name="industry"
          required
          defaultValue={m?.industry ?? ""}
          className={selectClass}
        >
          <option value="" disabled>
            {t("graduate.mentoring.form.choose")}
          </option>
          {MENTOR_INDUSTRIES.map((x) => (
            <option key={x} value={x}>
              {t(`graduate.mentoring.industry.${x}`)}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium">
          {t("graduate.mentoring.form.companyName")}
        </span>
        <input
          name="company_name"
          required
          maxLength={100}
          defaultValue={company}
          className={`${inputClass} h-11`}
        />
      </label>
      <fieldset className="flex flex-col gap-1 text-sm">
        <legend className="mb-1 font-medium">
          {t("graduate.mentoring.form.companyPublic")}
        </legend>
        <div className="flex flex-wrap gap-2">
          {(["no", "yes"] as const).map((v) => (
            <label
              key={v}
              className="flex min-h-11 items-center gap-2 rounded-lg border px-3 has-[:checked]:border-primary"
            >
              <input
                type="radio"
                name="company_public"
                value={v}
                required
                defaultChecked={(m?.companyPublic ?? false) === (v === "yes")}
                className="size-4 accent-primary"
              />
              {v === "yes"
                ? t("graduate.mentoring.form.companyPublicYes")
                : t("graduate.mentoring.form.companyPublicNo")}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">
            {t("graduate.mentoring.form.years")}
          </span>
          <input
            name="years"
            type="number"
            inputMode="numeric"
            min={0}
            max={40}
            required
            defaultValue={m?.years ?? ""}
            className={`${inputClass} h-11`}
          />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">
            {t("graduate.mentoring.form.region")}
          </span>
          <select
            name="region"
            required
            defaultValue={m?.region ?? ""}
            className={selectClass}
          >
            <option value="" disabled>
              {t("graduate.mentoring.form.choose")}
            </option>
            {MENTOR_REGIONS.map((x) => (
              <option key={x} value={x}>
                {t(`graduate.mentoring.region.${x}`)}
              </option>
            ))}
          </select>
        </label>
      </div>
      <fieldset className="flex flex-col gap-1 text-sm">
        <legend className="mb-1 font-medium">
          {t("graduate.mentoring.form.topics")}
        </legend>
        <div className="flex flex-wrap gap-2">
          {MENTOR_TOPICS.map((tp) => (
            <label
              key={tp}
              className="flex min-h-11 items-center gap-2 rounded-lg border px-3 has-[:checked]:border-primary"
            >
              <input
                type="checkbox"
                name="topics"
                value={tp}
                defaultChecked={m?.topics.includes(tp) ?? false}
                className="size-4 accent-primary"
              />
              {topicLabel(tp)}
            </label>
          ))}
        </div>
      </fieldset>
      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium">
          {t("graduate.mentoring.form.monthlyLimit", { max })}
        </span>
        <input
          name="monthly_limit"
          type="number"
          inputMode="numeric"
          min={1}
          max={max}
          required
          defaultValue={m?.monthlyLimit ?? 2}
          className={`${inputClass} h-11 w-32`}
        />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium">
          {t("graduate.mentoring.form.intro")}
        </span>
        <input
          name="intro"
          maxLength={INTRO_MAX}
          defaultValue={m?.intro ?? ""}
          className={`${inputClass} h-11`}
        />
      </label>
      <fieldset className="flex flex-col gap-2 rounded-lg border p-3 text-sm">
        <legend className="px-1 font-medium">
          {t("graduate.mentoring.form.rulesTitle")}
        </legend>
        <ul className="list-disc space-y-1 pl-5">
          <li>{t("graduate.mentoring.form.rules1")}</li>
          <li>{t("graduate.mentoring.form.rules2")}</li>
          <li>{t("graduate.mentoring.form.rules3")}</li>
        </ul>
        <label className="flex min-h-11 items-center gap-2">
          <input
            type="checkbox"
            name="agree_rules"
            required
            defaultChecked={m !== null}
            className="size-4 accent-primary"
          />
          {t("graduate.mentoring.form.agree")}
        </label>
      </fieldset>
      <SubmitButton
        size="lg"
        className="h-11 w-fit"
        pendingLabel={t("graduate.mentoring.form.submitting")}
      >
        {t("graduate.mentoring.form.submit")}
      </SubmitButton>
    </ActionForm>
  );
}

/** datetime-local 기본값: 지금 + lead시간 뒤 정시 (한국 시간) */
function defaultSlot(leadHours: number, plusDays: number): string {
  const d = new Date(Date.now() + leadHours * 3600_000 + plusDays * 86400_000);
  d.setUTCMinutes(0, 0, 0);
  d.setUTCHours(d.getUTCHours() + 1);
  return toKstIsoString(d).slice(0, 16);
}

function IncomingItem({
  r,
  limits,
}: {
  r: RequestView;
  limits: MentoringLimits;
}) {
  return (
    <li className="flex flex-col gap-3 rounded-xl p-4 ring-1 ring-foreground/10">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-semibold">
          {t("graduate.mentoring.me.from", {
            name: r.mentee?.displayName ?? "",
            dept: r.mentee?.dept ?? "-",
          })}
        </span>
        <StateBadge state={r.state} />
      </div>
      {r.mentee && r.mentee.desiredJobs.length > 0 ? (
        <p className="text-xs text-muted-foreground">
          {t("graduate.mentoring.me.desiredJobs", {
            jobs: r.mentee.desiredJobs
              .map((j) => JOB_CATEGORY.label(j) ?? j)
              .join(", "),
          })}
        </p>
      ) : null}
      <p className="text-sm">{stateText(r)}</p>
      <p className="text-xs text-muted-foreground">
        {t("graduate.mentoring.requests.sentAt", {
          date: formatKstDate(r.createdAt),
        })}
      </p>
      <Questions r={r} />

      {r.state === "pending" ? (
        <div className="flex flex-wrap gap-2">
          <ActionForm action={respondRequestAction}>
            <input type="hidden" name="request_id" value={r.id} />
            <input type="hidden" name="accept" value="yes" />
            <input type="hidden" name="slot_count" value={limits.slotCount} />
            <SubmitButton className="h-11">
              {t("graduate.mentoring.respond.accept")}
            </SubmitButton>
          </ActionForm>
          <ActionForm action={respondRequestAction}>
            <input type="hidden" name="request_id" value={r.id} />
            <input type="hidden" name="accept" value="no" />
            <SubmitButton variant="outline" className="h-11">
              {t("graduate.mentoring.respond.decline")}
            </SubmitButton>
          </ActionForm>
        </div>
      ) : null}

      {r.state === "accepted" || r.state === "choosing" ? (
        <details open={r.state === "accepted"} className="text-sm">
          <summary className="cursor-pointer font-medium">
            {r.state === "accepted"
              ? t("graduate.mentoring.propose.title", {
                  count: limits.slotCount,
                })
              : `${t("graduate.mentoring.propose.waiting")} · ${t("graduate.mentoring.propose.redo")}`}
          </summary>
          <ActionForm action={proposeSlotsAction} className="mt-2">
            <input type="hidden" name="request_id" value={r.id} />
            <input type="hidden" name="slot_count" value={limits.slotCount} />
            <input
              type="hidden"
              name="lead_hours"
              value={limits.slotLeadHours}
            />
            <input
              type="hidden"
              name="window_days"
              value={limits.slotWindowDays}
            />
            <p className="text-xs text-muted-foreground">
              {t("graduate.mentoring.propose.description", {
                lead: limits.slotLeadHours,
                days: limits.slotWindowDays,
                minutes: limits.sessionMinutes,
              })}
            </p>
            {Array.from({ length: limits.slotCount }, (_, i) => (
              <label key={i} className="flex flex-col gap-1">
                {t("graduate.mentoring.propose.slot", { n: i + 1 })}
                <input
                  type="datetime-local"
                  name={`slot${i + 1}`}
                  required
                  step={600}
                  defaultValue={
                    r.slots[i]
                      ? toKstIsoString(r.slots[i]).slice(0, 16)
                      : defaultSlot(limits.slotLeadHours, i + 1)
                  }
                  className={`${inputClass} h-11`}
                />
              </label>
            ))}
            <SubmitButton className="h-11 w-fit">
              {t("graduate.mentoring.propose.submit")}
            </SubmitButton>
          </ActionForm>
        </details>
      ) : null}

      <SessionInfo r={r} minutes={limits.sessionMinutes} />
      {r.state === "done" && r.canReview ? <ReviewForm r={r} /> : null}
      {r.state === "done" && r.myReviewed ? (
        <p className="text-xs text-muted-foreground">
          {t("graduate.mentoring.review.sent")}
        </p>
      ) : null}
      {r.state === "accepted" ||
      r.state === "choosing" ||
      r.state === "scheduled" ? (
        <CancelForm r={r} />
      ) : null}
      {r.state === "pending" ||
      r.state === "accepted" ||
      r.state === "choosing" ||
      r.state === "scheduled" ? (
        <ReportForm r={r} source="conversation" />
      ) : null}
      {r.state === "done" ? <ReportForm r={r} source="review" /> : null}
    </li>
  );
}
