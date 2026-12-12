import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Badge } from "@/components/ui/badge";
import { LoadError } from "@/components/staff-ops/load-error";
import {
  KstTime,
  OpsLoading,
  OpsNotice,
  OpsPageHeader,
  OpsSection,
} from "@/components/staff-ops/ui";
import { requireRole } from "@/lib/auth";
import {
  APPLICATION_STATUS,
  APPROVAL_STATUS,
  CHECKIN_NEED,
  CHECKIN_STAGE,
  CHECKIN_STATUS,
  COUNSELING_CHANNEL,
  COUNSELING_STATUS,
  GRADUATE_STATUS,
  JOB_CATEGORY,
  NOTIFICATION_STATUS,
  RECOMMENDATION_ITEM_TYPE,
} from "@/lib/codes";
import { StaffOpsDataError } from "@/lib/data/staff-ops";
import { getGraduateView, type GraduateView } from "@/lib/data/ext-ops";
import { formatKstDate } from "@/lib/datetime";
import { t } from "@/lib/i18n";
import { TEMPLATES } from "@/lib/notify/templates";

const title = t("staff.extops.viewAs.pageTitle");

export const metadata: Metadata = { title };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * 졸업생 화면 보기 (관리자 기능 "대리 로그인" 대신, X14). 실제 세션을 바꾸지 않고, 시작 감사 로그(v)가 있어야 열린다.
 * 읽을 때마다 admin_graduate_view가 감사 로그를 남긴다. 이 화면에는 저장·변경 버튼이 없다.
 */
export default function Page({
  params,
  searchParams,
}: PageProps<"/staff/system/view-as/[id]">) {
  return (
    <div className="flex flex-col gap-6">
      <OpsPageHeader title={title}>
        <Link
          href="/staff/system?tab=advanced&section=viewAs"
          className="text-sm text-primary underline-offset-4 hover:underline"
        >
          {t("staff.extops.viewAs.back")}
        </Link>
      </OpsPageHeader>
      <Suspense fallback={<OpsLoading />}>
        <ViewContent params={params} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

function label(
  table: { label(code: string): string | undefined },
  code: string | null | undefined,
): string {
  if (!code) return t("staff.extops.common.dash");
  return table.label(code) ?? code;
}

async function ViewContent({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  await requireRole(["admin"], "/staff/system");
  const sp = await searchParams;
  const raw = Array.isArray(sp.v) ? sp.v[0] : sp.v;
  const viewId = Number(raw);
  if (!UUID.test(id) || !Number.isInteger(viewId) || viewId <= 0)
    return (
      <OpsNotice tone="error">{t("staff.extops.common.viewExpired")}</OpsNotice>
    );
  let data: GraduateView;
  try {
    data = await getGraduateView(id, viewId);
  } catch (error) {
    if (error instanceof StaffOpsDataError && error.code === "view_expired")
      return (
        <OpsNotice tone="error">
          {t("staff.extops.common.viewExpired")}
        </OpsNotice>
      );
    return <LoadError error={error} />;
  }
  return <GraduateViewBody data={data} />;
}

function Empty() {
  return (
    <p className="text-sm text-muted-foreground">
      {t("staff.extops.viewAs.empty")}
    </p>
  );
}

function Field({
  name,
  children,
}: {
  name: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex gap-3 text-sm">
      <dt className="w-28 shrink-0 text-muted-foreground">{name}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function GraduateViewBody({ data }: { data: GraduateView }) {
  const p = data.profile;
  const c = data.latest_checkin;
  const f = (k: Parameters<typeof fieldKey>[0]) => t(fieldKey(k));
  return (
    <div className="flex flex-col gap-6">
      <div
        role="note"
        className="flex flex-col gap-1 rounded-lg border border-primary/40 bg-primary/5 px-4 py-3 text-sm"
      >
        <strong>{t("staff.extops.viewAs.readOnly")}</strong>
        <span className="text-muted-foreground">
          {t("staff.extops.viewAs.started", {
            time: formatKstDate(data.started_at),
            reason: data.reason ?? t("staff.extops.common.dash"),
          })}
        </span>
      </div>

      <OpsSection
        id="va-profile"
        title={t("staff.extops.viewAs.sections.profile")}
      >
        {p ? (
          <dl className="flex flex-col gap-1.5">
            <Field name={f("name")}>
              {p.name ?? t("staff.extops.common.dash")}
            </Field>
            <Field name={f("dept")}>
              {p.dept ?? t("staff.extops.common.dash")}
            </Field>
            <Field name={f("status")}>{label(GRADUATE_STATUS, p.status)}</Field>
            <Field name={f("approval")}>
              {label(APPROVAL_STATUS, p.approval_status)}
            </Field>
            <Field name={f("nextCheckin")}>
              <KstTime value={p.next_checkin_at} short />
            </Field>
          </dl>
        ) : (
          <Empty />
        )}
      </OpsSection>

      <OpsSection
        id="va-checkin"
        title={t("staff.extops.viewAs.sections.checkin")}
      >
        {c ? (
          <dl className="flex flex-col gap-1.5">
            <Field name={f("checkinStatus")}>
              {label(CHECKIN_STATUS, c.status)}
            </Field>
            <Field name={f("stage")}>{label(CHECKIN_STAGE, c.stage)}</Field>
            <Field name={f("desiredJobs")}>
              {c.desired_jobs.map((j) => label(JOB_CATEGORY, j)).join(", ") ||
                t("staff.extops.common.dash")}
            </Field>
            <Field name={f("needs")}>
              {c.needs.map((n) => label(CHECKIN_NEED, n)).join(", ") ||
                t("staff.extops.common.dash")}
            </Field>
            <Field name={f("createdAt")}>
              <KstTime value={c.created_at} short />
            </Field>
          </dl>
        ) : (
          <Empty />
        )}
      </OpsSection>

      <OpsSection
        id="va-applications"
        title={t("staff.extops.viewAs.sections.applications")}
      >
        {data.applications.length === 0 ? (
          <Empty />
        ) : (
          <ul className="flex flex-col gap-2">
            {data.applications.map((a, i) => (
              <li
                key={i}
                className="flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-sm"
              >
                <span className="font-medium">{a.program_title}</span>
                <Badge variant="outline">
                  {label(APPLICATION_STATUS, a.status)}
                </Badge>
                {a.waitlist_no ? (
                  <span className="text-xs">
                    {t("staff.extops.viewAs.fields.waitlist", {
                      no: a.waitlist_no,
                    })}
                  </span>
                ) : null}
                {a.confirm_due_at ? (
                  <span className="text-xs text-primary">
                    {t("staff.extops.viewAs.fields.confirmDue", {
                      time: formatKstDate(a.confirm_due_at),
                    })}
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </OpsSection>

      <OpsSection
        id="va-wish"
        title={t("staff.extops.viewAs.sections.wishlists")}
      >
        {data.wishlists.length === 0 ? (
          <Empty />
        ) : (
          <ul className="flex flex-col gap-1 text-sm">
            {data.wishlists.map((w, i) => (
              <li key={i}>
                {w.program_title}
                {w.apply_opens_at ? (
                  <span className="ml-2 text-xs text-muted-foreground">
                    <KstTime value={w.apply_opens_at} short />
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </OpsSection>

      <OpsSection
        id="va-reco"
        title={t("staff.extops.viewAs.sections.recommendations")}
      >
        {data.recommendations.length === 0 ? (
          <Empty />
        ) : (
          <ul className="flex flex-col gap-2 text-sm">
            {data.recommendations.map((r, i) => (
              <li
                key={i}
                className="flex flex-col gap-0.5 rounded-lg border px-3 py-2"
              >
                <span className="font-medium">
                  {r.title ?? t("staff.extops.common.dash")}{" "}
                  <span className="text-xs text-muted-foreground">
                    {label(RECOMMENDATION_ITEM_TYPE, r.item_type)}
                  </span>
                </span>
                {r.reason ? (
                  <span className="text-muted-foreground">{r.reason}</span>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </OpsSection>

      <OpsSection
        id="va-counsel"
        title={t("staff.extops.viewAs.sections.counseling")}
      >
        {data.counseling.length === 0 ? (
          <Empty />
        ) : (
          <ul className="flex flex-col gap-1 text-sm">
            {data.counseling.map((s, i) => (
              <li key={i} className="flex flex-wrap gap-2">
                <KstTime value={s.scheduled_at} short />
                <span>{label(COUNSELING_CHANNEL, s.channel)}</span>
                <Badge variant="outline">
                  {label(COUNSELING_STATUS, s.status)}
                </Badge>
              </li>
            ))}
          </ul>
        )}
      </OpsSection>

      <OpsSection
        id="va-employment"
        title={t("staff.extops.viewAs.sections.employments")}
      >
        {data.employments.length === 0 ? (
          <Empty />
        ) : (
          <ul className="flex flex-col gap-1 text-sm">
            {data.employments.map((e, i) => (
              <li key={i} className="flex flex-wrap gap-2">
                <span className="font-medium">{e.company}</span>
                <span>{e.job_title ?? ""}</span>
                <Badge variant="outline">
                  {e.verified
                    ? t("staff.extops.viewAs.fields.verified")
                    : t("staff.extops.viewAs.fields.unverified")}
                </Badge>
              </li>
            ))}
          </ul>
        )}
      </OpsSection>

      <OpsSection
        id="va-notifications"
        title={t("staff.extops.viewAs.sections.notifications")}
      >
        {data.notifications.length === 0 ? (
          <Empty />
        ) : (
          <ul className="flex flex-col gap-1 text-sm">
            {data.notifications.map((n, i) => (
              <li key={i} className="flex flex-wrap items-center gap-2">
                <KstTime value={n.created_at} short className="text-xs" />
                <span>
                  {Object.hasOwn(TEMPLATES, n.type)
                    ? TEMPLATES[n.type].event
                    : n.type}
                </span>
                <Badge variant="outline">
                  {label(NOTIFICATION_STATUS, n.status)}
                </Badge>
                <span className="text-xs text-muted-foreground">
                  {n.read_at
                    ? t("staff.extops.viewAs.fields.read")
                    : t("staff.extops.viewAs.fields.unread")}
                </span>
              </li>
            ))}
          </ul>
        )}
      </OpsSection>
    </div>
  );
}

function fieldKey(
  k:
    | "name"
    | "dept"
    | "status"
    | "approval"
    | "nextCheckin"
    | "checkinStatus"
    | "stage"
    | "desiredJobs"
    | "needs"
    | "createdAt",
) {
  return `staff.extops.viewAs.fields.${k}` as const;
}
