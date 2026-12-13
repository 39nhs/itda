import type { Metadata } from "next";
import Link from "next/link";
import { randomUUID } from "node:crypto";
import { Suspense } from "react";
import { PartnerLoadError, PostingStatusBadge } from "@/components/partners/ui";
import {
  KstTime,
  OpsLoading,
  OpsNotice,
  OpsPageHeader,
  OpsSection,
  TabLinks,
  TableWrap,
} from "@/components/staff-ops/ui";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { requireRole } from "@/lib/auth";
import { formatKstDate } from "@/lib/datetime";
import { t } from "@/lib/i18n";
import {
  daysUntilLock,
  isResultOverdue,
  ratioText,
  type PartnerRow,
  type PostingSummary,
} from "@/lib/partners";
import {
  getPartnerRuleDays,
  listAdminPostings,
  listPartners,
} from "@/lib/partners/data";
import {
  InviteForm,
  PartnerForm,
  ReviewForms,
  UnlockButton,
} from "./partners-client";

const S = "staff.partners" as const;
const title = t(`${S}.title`);

export const metadata: Metadata = { title };

const TABS = ["partners", "users", "review", "postings"] as const;
type Tab = (typeof TABS)[number];

/**
 * 기업 파트너 관리 (관리자, 설계서 "기업·기관 파트너 포털", 확장 X11).
 * ?tab=partners(협약 기업) | users(담당자 초대·잠금) | review(공고 검토) | postings(공고·성과). ?edit=<기업 id>
 */
export default function StaffPartnersPage({
  searchParams,
}: PageProps<"/staff/partners">) {
  return (
    <div className="flex flex-col gap-6">
      <OpsPageHeader title={title} description={t(`${S}.description`)} />
      <Suspense fallback={<OpsLoading />}>
        <PartnersContent searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

function dateText(d: string): string {
  return formatKstDate(`${d}T00:00:00+09:00`);
}

async function PartnersContent({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireRole(["admin"], "/staff/partners");
  const sp = await searchParams;
  const tabParam = Array.isArray(sp.tab) ? sp.tab[0] : sp.tab;
  const tab: Tab = (TABS as readonly string[]).includes(tabParam ?? "")
    ? (tabParam as Tab)
    : "partners";
  const editParam = Array.isArray(sp.edit) ? sp.edit[0] : sp.edit;

  let partners: PartnerRow[];
  let postings: PostingSummary[];
  let rules: { resultDueDays: number; lockDays: number };
  try {
    [partners, postings, rules] = await Promise.all([
      listPartners(),
      listAdminPostings(null),
      getPartnerRuleDays(),
    ]);
  } catch (error) {
    return <PartnerLoadError error={error} staff />;
  }
  const pending = postings.filter((p) => p.status === "pending");
  const now = new Date();

  return (
    <div className="flex flex-col gap-6">
      <TabLinks
        label={t(`${S}.tabs.label`)}
        current={tab}
        items={TABS.map((v) => ({
          value: v,
          href: `/staff/partners?tab=${v}`,
          label:
            v === "review" && pending.length > 0
              ? `${t(`${S}.tabs.${v}`)} (${pending.length})`
              : t(`${S}.tabs.${v}`),
        }))}
      />
      {tab === "partners" ? (
        <PartnersTab partners={partners} editId={editParam ?? null} />
      ) : tab === "users" ? (
        <UsersTab partners={partners} lockDays={rules.lockDays} now={now} />
      ) : tab === "review" ? (
        <ReviewTab postings={pending} />
      ) : (
        <PostingsTab
          postings={postings}
          dueDays={rules.resultDueDays}
          now={now}
        />
      )}
    </div>
  );
}

function PartnersTab({
  partners,
  editId,
}: {
  partners: PartnerRow[];
  editId: string | null;
}) {
  const editing = partners.find((p) => p.id === editId) ?? null;
  return (
    <div className="flex flex-col gap-8">
      <OpsSection id="partners-list" title={t(`${S}.partners.listTitle`)}>
        {partners.length === 0 ? (
          <OpsNotice>{t(`${S}.partners.empty`)}</OpsNotice>
        ) : (
          <TableWrap>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead scope="col">
                    {t(`${S}.partners.col.name`)}
                  </TableHead>
                  <TableHead scope="col">
                    {t(`${S}.partners.col.agreement`)}
                  </TableHead>
                  <TableHead scope="col" className="text-right">
                    {t(`${S}.partners.col.users`)}
                  </TableHead>
                  <TableHead scope="col">
                    {t(`${S}.partners.col.postings`)}
                  </TableHead>
                  <TableHead scope="col">
                    {t(`${S}.partners.col.actions`)}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {partners.map((p) => (
                  <TableRow key={p.id}>
                    <TableHead scope="row" className="font-medium">
                      {p.name}
                    </TableHead>
                    <TableCell className="text-xs whitespace-nowrap">
                      {dateText(p.agreement_starts_on)} ~{" "}
                      {dateText(p.agreement_ends_on)}{" "}
                      <Badge
                        variant={p.agreement_active ? "default" : "outline"}
                      >
                        {p.agreement_active
                          ? t(`${S}.partners.active`)
                          : t(`${S}.partners.inactive`)}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {p.users.length}
                    </TableCell>
                    <TableCell className="tabular-nums">
                      {t(`${S}.partners.postingCounts`, p.postings)}
                    </TableCell>
                    <TableCell>
                      <Link
                        href={`/staff/partners?tab=partners&edit=${p.id}`}
                        className="text-sm font-medium text-primary underline-offset-4 hover:underline"
                      >
                        {t(`${S}.partners.edit`)}
                      </Link>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableWrap>
        )}
      </OpsSection>
      <OpsSection
        id="partner-form"
        title={
          editing
            ? t(`${S}.partners.editTitle`, { name: editing.name })
            : t(`${S}.partners.createTitle`)
        }
      >
        <PartnerForm partner={editing} newId={randomUUID()} />
      </OpsSection>
    </div>
  );
}

function UsersTab({
  partners,
  lockDays,
  now,
}: {
  partners: PartnerRow[];
  lockDays: number;
  now: Date;
}) {
  const rows = partners.flatMap((p) =>
    p.users.map((u) => ({ partner: p.name, ...u })),
  );
  return (
    <div className="flex flex-col gap-8">
      <OpsSection
        id="invite"
        title={t(`${S}.users.inviteTitle`)}
        description={t(`${S}.users.inviteDescription`)}
      >
        {partners.length === 0 ? (
          <OpsNotice>{t(`${S}.users.partnerNone`)}</OpsNotice>
        ) : (
          <InviteForm
            partners={partners.map((p) => ({ id: p.id, name: p.name }))}
          />
        )}
      </OpsSection>
      <OpsSection
        id="users-list"
        title={t(`${S}.users.listTitle`)}
        description={t(`${S}.users.description`, { days: lockDays })}
      >
        {rows.length === 0 ? (
          <OpsNotice>{t(`${S}.users.empty`)}</OpsNotice>
        ) : (
          <TableWrap>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead scope="col">{t(`${S}.users.col.name`)}</TableHead>
                  <TableHead scope="col">
                    {t(`${S}.users.col.partner`)}
                  </TableHead>
                  <TableHead scope="col">{t(`${S}.users.col.email`)}</TableHead>
                  <TableHead scope="col">
                    {t(`${S}.users.col.lastLogin`)}
                  </TableHead>
                  <TableHead scope="col">{t(`${S}.users.col.state`)}</TableHead>
                  <TableHead scope="col">
                    {t(`${S}.users.col.actions`)}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((u) => {
                  const locked = u.locked_at != null || !u.is_active;
                  const left = daysUntilLock(
                    u.last_login_at,
                    u.invited_at,
                    now,
                    lockDays,
                  );
                  const label = u.name ?? u.email ?? u.user_id;
                  return (
                    <TableRow key={u.user_id}>
                      <TableHead scope="row" className="font-medium">
                        {u.name ?? t("staff.ops.common.dash")}
                      </TableHead>
                      <TableCell className="text-sm">{u.partner}</TableCell>
                      <TableCell className="text-sm">{u.email}</TableCell>
                      <TableCell className="text-xs">
                        {u.last_login_at ? (
                          <KstTime value={u.last_login_at} short />
                        ) : (
                          t(`${S}.users.never`)
                        )}
                      </TableCell>
                      <TableCell className="text-xs">
                        {u.locked_at ? (
                          <Badge variant="destructive">
                            {t(`${S}.users.stateLocked`, {
                              at: formatKstDate(u.locked_at),
                            })}
                          </Badge>
                        ) : !u.is_active ? (
                          <Badge variant="outline">
                            {t(`${S}.users.stateInactive`)}
                          </Badge>
                        ) : (
                          <span className="flex flex-col">
                            <span>{t(`${S}.users.stateActive`)}</span>
                            <span className="text-muted-foreground">
                              {t(`${S}.users.lockIn`, {
                                days: Math.max(left, 0),
                              })}
                            </span>
                          </span>
                        )}
                      </TableCell>
                      <TableCell>
                        {locked ? (
                          <UnlockButton userId={u.user_id} label={label} />
                        ) : null}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </TableWrap>
        )}
      </OpsSection>
    </div>
  );
}

function Field({
  term,
  children,
}: {
  term: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-0.5 sm:flex-row sm:gap-3">
      <dt className="shrink-0 text-sm text-muted-foreground sm:w-28">{term}</dt>
      <dd className="text-sm whitespace-pre-line">{children}</dd>
    </div>
  );
}

function ReviewTab({ postings }: { postings: PostingSummary[] }) {
  const F = `${S}.review.fields` as const;
  return (
    <OpsSection id="review" title={t(`${S}.review.title`)}>
      {postings.length === 0 ? (
        <OpsNotice>{t(`${S}.review.empty`)}</OpsNotice>
      ) : (
        <ul className="flex flex-col gap-6">
          {postings.map((p) => (
            <li key={p.id}>
              <article
                aria-labelledby={`review-${p.id}`}
                className="flex flex-col gap-3 rounded-lg border p-4"
              >
                <header className="flex flex-wrap items-baseline justify-between gap-2">
                  <h3 id={`review-${p.id}`} className="font-semibold">
                    {p.partner_name} · {p.job_title}
                  </h3>
                  <span className="text-xs text-muted-foreground">
                    {t(`${S}.review.submittedAt`, { at: "" })}
                    <KstTime value={p.submitted_at} short />
                  </span>
                </header>
                <dl className="flex flex-col gap-1.5">
                  <Field term={t(`${F}.headcount`)}>
                    {t("partner.common.people", { count: p.headcount })}
                  </Field>
                  <Field term={t(`${F}.employmentType`)}>
                    {t(`partner.employmentType.${p.employment_type}`)}
                  </Field>
                  <Field term={t(`${F}.period`)}>
                    {p.starts_on ? dateText(p.starts_on) : "-"} ~{" "}
                    {p.ends_on ? dateText(p.ends_on) : "-"}
                  </Field>
                  <Field term={t(`${F}.location`)}>{p.location}</Field>
                  <Field term={t(`${F}.deadline`)}>
                    <KstTime value={p.deadline} />
                  </Field>
                  <Field term={t(`${F}.method`)}>
                    {t(`partner.selectionMethod.${p.selection_method}`)}
                  </Field>
                  {p.job_tags.length > 0 ? (
                    <Field term={t(`${F}.tags`)}>{p.job_tags.join(", ")}</Field>
                  ) : null}
                  {p.qualifications ? (
                    <Field term={t(`${F}.qualifications`)}>
                      {p.qualifications}
                    </Field>
                  ) : null}
                  {p.description ? (
                    <Field term={t(`${F}.description`)}>{p.description}</Field>
                  ) : null}
                </dl>
                <ReviewForms postingId={p.id} />
              </article>
            </li>
          ))}
        </ul>
      )}
    </OpsSection>
  );
}

function PostingsTab({
  postings,
  dueDays,
  now,
}: {
  postings: PostingSummary[];
  dueDays: number;
  now: Date;
}) {
  const C = `${S}.postings.col` as const;
  return (
    <OpsSection
      id="postings"
      title={t(`${S}.postings.title`)}
      description={t(`${S}.postings.description`, { days: dueDays })}
    >
      {postings.length === 0 ? (
        <OpsNotice>{t(`${S}.postings.empty`)}</OpsNotice>
      ) : (
        <TableWrap>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead scope="col">{t(`${C}.partner`)}</TableHead>
                <TableHead scope="col">{t(`${C}.job`)}</TableHead>
                <TableHead scope="col">{t(`${C}.status`)}</TableHead>
                <TableHead scope="col" className="text-right">
                  {t(`${C}.applied`)}
                </TableHead>
                <TableHead scope="col" className="text-right">
                  {t(`${C}.ratio`)}
                </TableHead>
                <TableHead scope="col" className="text-right">
                  {t(`${C}.consented`)}
                </TableHead>
                <TableHead scope="col" className="text-right">
                  {t(`${C}.docPass`)}
                </TableHead>
                <TableHead scope="col" className="text-right">
                  {t(`${C}.interview`)}
                </TableHead>
                <TableHead scope="col" className="text-right">
                  {t(`${C}.finalPass`)}
                </TableHead>
                <TableHead scope="col" className="text-right">
                  {t(`${C}.completed`)}
                </TableHead>
                <TableHead scope="col" className="text-right">
                  {t(`${C}.converted`)}
                </TableHead>
                <TableHead scope="col">{t(`${C}.due`)}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {postings.map((p) => {
                const s = p.stats;
                const num = (n: number | undefined) =>
                  s ? String(n ?? 0) : "-";
                return (
                  <TableRow key={p.id}>
                    <TableCell className="text-sm">{p.partner_name}</TableCell>
                    <TableHead scope="row" className="font-medium">
                      {p.program ? (
                        <Link
                          href={`/staff/selection/${p.program.id}`}
                          className="underline-offset-4 hover:underline"
                        >
                          {p.job_title}
                        </Link>
                      ) : (
                        p.job_title
                      )}
                    </TableHead>
                    <TableCell>
                      <PostingStatusBadge status={p.status} />
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {num(s?.applied)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {s
                        ? t("partner.common.ratio", {
                            ratio: ratioText(s.ratio),
                          })
                        : "-"}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {num(s?.consented)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {num(s?.doc_pass)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {num(s?.interview_confirmed)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {num(s?.final_pass)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {num(s?.completed)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {num(s?.converted)}
                    </TableCell>
                    <TableCell className="text-xs">
                      {p.program ? (
                        isResultOverdue(p, now) && s ? (
                          <Badge variant="destructive">
                            {t(`${S}.postings.overdue`, {
                              count: s.results_missing,
                            })}
                          </Badge>
                        ) : (
                          <KstTime value={p.program.result_due_at} short />
                        )
                      ) : (
                        "-"
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </TableWrap>
      )}
    </OpsSection>
  );
}
