import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ResultAppealsTable } from "@/components/exceptions/result-appeals-table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ConfirmDialog } from "@/components/staff-ops/confirm-dialog";
import {
  KstTime,
  OpsLoading,
  OpsNotice,
  OpsPageHeader,
  OpsSection,
  TabLinks,
  TableWrap,
  nativeSelectClass,
} from "@/components/staff-ops/ui";
import { requireRole, STAFF_ROLES, type CurrentUser } from "@/lib/auth";
import { DEGREE, GRADUATE_STATUS } from "@/lib/codes";
import { formatKstDate } from "@/lib/datetime";
import {
  applyRiskThresholdsAction,
  deleteGraduateAction,
  liftBlockAction,
  setResidenceAction,
} from "@/lib/exceptions/actions";
import {
  listApplicationBlocks,
  listResultAppeals,
  lookupGraduate,
  previewRiskThresholds,
  readAutoBlockConfig,
  readSettingValues,
  settingNumber,
  type GraduateLookup,
} from "@/lib/exceptions/data";
import { exceptionsErrorMessage } from "@/lib/exceptions/errors";
import { EXTERNAL_DELETE_REASON_CODES } from "@/lib/exceptions/external-delete";
import { t } from "@/lib/i18n";
import {
  RESIDENCE_STATUS_CODES,
  residenceLabel,
} from "@/lib/scoring/residence";

const title = t("staff.exceptions.title");

export const metadata: Metadata = { title };

type SearchParams = Record<string, string | string[] | undefined>;
type Tab = "appeals" | "graduates" | "risk" | "blocks";
const TABS: Tab[] = ["appeals", "graduates", "risk", "blocks"];
const ADMIN_TABS = new Set<Tab>(["risk", "blocks"]);

function one(v: string | string[] | undefined): string {
  return (Array.isArray(v) ? v[0] : v)?.trim() ?? "";
}

/** 예외 처리 (확장 X15): 선발 결과 이의 신청, 졸업생 찾기(체류 자격·외부 요청 삭제), 긴급 기준점, 신청 자동 차단 */
export default function Page({ searchParams }: PageProps<"/staff/exceptions">) {
  return (
    <div className="flex flex-col gap-6">
      <OpsPageHeader
        title={title}
        description={t("staff.exceptions.description")}
      />
      <Suspense fallback={<OpsLoading />}>
        <Content searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Content({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const user = await requireRole(STAFF_ROLES, "/staff/exceptions");
  const sp = await searchParams;
  const tabParam = one(sp.tab) as Tab;
  const tab: Tab = TABS.includes(tabParam) ? tabParam : "appeals";
  const isAdmin = user.role === "admin";
  const visible = TABS.filter((v) => isAdmin || !ADMIN_TABS.has(v));

  return (
    <>
      <TabLinks
        label={t("staff.exceptions.tabs.label")}
        current={tab}
        items={visible.map((value) => ({
          value,
          href:
            value === "appeals"
              ? "/staff/exceptions"
              : `/staff/exceptions?tab=${value}`,
          label: t(`staff.exceptions.tabs.${value}`),
        }))}
      />
      {ADMIN_TABS.has(tab) && !isAdmin ? (
        <OpsNotice tone="error">{t("staff.exceptions.adminOnly")}</OpsNotice>
      ) : null}
      {tab === "appeals" ? <AppealsTab all={one(sp.all) === "1"} /> : null}
      {tab === "graduates" ? (
        <GraduatesTab user={user} studentNo={one(sp.student_no)} />
      ) : null}
      {tab === "risk" && isAdmin ? (
        <RiskTab caution={one(sp.caution)} urgent={one(sp.urgent)} />
      ) : null}
      {tab === "blocks" && isAdmin ? (
        <BlocksTab all={one(sp.all) === "1"} />
      ) : null}
    </>
  );
}

async function load<T>(
  read: () => Promise<T>,
): Promise<{ ok: true; data: T } | { ok: false; error: unknown }> {
  try {
    return { ok: true, data: await read() };
  } catch (error) {
    return { ok: false, error };
  }
}

function ToggleLink({
  href,
  children,
}: {
  href: string;
  children: React.ReactNode;
}) {
  return (
    <Link
      href={href}
      className="text-sm text-primary underline-offset-4 hover:underline"
    >
      {children}
    </Link>
  );
}

// ─────────────── 선발 결과 이의 신청 ───────────────

async function AppealsTab({ all }: { all: boolean }) {
  const [res, settings] = await Promise.all([
    load(() => listResultAppeals(null, all ? null : "pending")),
    readSettingValues(["appeal.result_answer_days"]),
  ]);
  const days = settingNumber(settings, "appeal.result_answer_days");
  return (
    <OpsSection
      id="appeals"
      title={t("staff.exceptions.appeals.title")}
      description={
        days != null
          ? t("staff.exceptions.appeals.description", { days })
          : t("staff.exceptions.appeals.descriptionNoNumber")
      }
      actions={
        <ToggleLink
          href={all ? "/staff/exceptions" : "/staff/exceptions?all=1"}
        >
          {all
            ? t("staff.exceptions.appeals.showPending")
            : t("staff.exceptions.appeals.showAll")}
        </ToggleLink>
      }
    >
      {res.ok ? (
        <ResultAppealsTable appeals={res.data} showProgram />
      ) : (
        <OpsNotice tone="error">{exceptionsErrorMessage(res.error)}</OpsNotice>
      )}
      <p className="text-xs text-muted-foreground">
        {t("staff.exceptions.common.kstNote")}
      </p>
    </OpsSection>
  );
}

// ─────────────── 졸업생 찾기: 체류 자격·외부 요청 삭제 ───────────────

async function GraduatesTab({
  user,
  studentNo,
}: {
  user: CurrentUser;
  studentNo: string;
}) {
  const G = "staff.exceptions.graduates";
  const res = studentNo ? await load(() => lookupGraduate(studentNo)) : null;
  return (
    <OpsSection
      id="graduates"
      title={t(`${G}.title`)}
      description={t(`${G}.description`)}
    >
      <form
        action="/staff/exceptions"
        method="get"
        className="flex flex-wrap items-end gap-2"
      >
        <input type="hidden" name="tab" value="graduates" />
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="lookup-student-no">{t(`${G}.studentNo`)}</Label>
          <Input
            id="lookup-student-no"
            name="student_no"
            defaultValue={studentNo}
            required
            maxLength={40}
            autoComplete="off"
            className="w-48"
          />
        </div>
        <Button type="submit" variant="outline">
          {t(`${G}.search`)}
        </Button>
      </form>
      {res === null ? null : !res.ok ? (
        <OpsNotice tone="error">{exceptionsErrorMessage(res.error)}</OpsNotice>
      ) : res.data === null ? (
        <OpsNotice>{t(`${G}.notFound`)}</OpsNotice>
      ) : (
        <GraduateCard g={res.data} isAdmin={user.role === "admin"} />
      )}
    </OpsSection>
  );
}

function GraduateCard({ g, isAdmin }: { g: GraduateLookup; isAdmin: boolean }) {
  const G = "staff.exceptions.graduates";
  const dash = t("staff.exceptions.common.dash");
  const name = g.name ?? dash;
  return (
    <div className="flex flex-col gap-4 rounded-lg border p-4">
      <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2 lg:grid-cols-4">
        <Item label={t(`${G}.name`)}>{name}</Item>
        <Item label={t(`${G}.dept`)}>
          {g.dept ?? dash}
          {g.degree ? ` · ${DEGREE.label(g.degree) ?? g.degree}` : null}
        </Item>
        <Item label={t(`${G}.gradDate`)}>
          {g.gradDate ? formatKstDate(g.gradDate) : dash}
          {g.beforeGraduation ? (
            <Badge variant="secondary" className="ml-2">
              {t(`${G}.preGraduation`)}
            </Badge>
          ) : null}
        </Item>
        <Item label={t(`${G}.status`)}>
          {GRADUATE_STATUS.label(g.status) ?? g.status}
        </Item>
      </dl>
      {g.beforeGraduation ? (
        <p className="text-sm text-muted-foreground">
          {t(`${G}.preGraduationHint`)}
        </p>
      ) : null}

      <section
        aria-labelledby="residence-title"
        className="flex flex-col gap-2"
      >
        <h3 id="residence-title" className="font-semibold">
          {t(`${G}.residence.title`)}
        </h3>
        <p className="text-sm text-muted-foreground">
          {t(`${G}.residence.description`)}
        </p>
        <ConfirmDialog
          trigger={`${t(`${G}.residence.label`)}: ${
            g.residenceStatus
              ? residenceLabel(g.residenceStatus)
              : t(`${G}.residence.none`)
          }`}
          title={`${name} ${t(`${G}.residence.title`)}`}
          confirmLabel={t(`${G}.residence.save`)}
          action={setResidenceAction}
          hidden={{ graduate_id: g.graduateId }}
        >
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="residence-status">
              {t(`${G}.residence.label`)}
            </Label>
            <select
              id="residence-status"
              name="residence_status"
              className={nativeSelectClass}
              defaultValue={g.residenceStatus ?? ""}
            >
              <option value="">{t(`${G}.residence.none`)}</option>
              {RESIDENCE_STATUS_CODES.map((c) => (
                <option key={c} value={c}>
                  {residenceLabel(c)}
                </option>
              ))}
            </select>
          </div>
        </ConfirmDialog>
      </section>

      {isAdmin && g.canDelete ? (
        <section
          aria-labelledby="external-delete-title"
          className="flex flex-col gap-2"
        >
          <h3 id="external-delete-title" className="font-semibold">
            {t(`${G}.delete.title`)}
          </h3>
          <p className="text-sm text-muted-foreground">
            {t(`${G}.delete.description`)}
          </p>
          <div>
            <ConfirmDialog
              trigger={t(`${G}.delete.button`)}
              triggerVariant="destructive"
              title={t(`${G}.delete.confirmTitle`, { name })}
              description={t(`${G}.delete.confirmBody`)}
              confirmLabel={t(`${G}.delete.confirm`)}
              confirmVariant="destructive"
              action={deleteGraduateAction}
              hidden={{ graduate_id: g.graduateId }}
              reasonLabel={t(`${G}.delete.reason`)}
            >
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="delete-reason-code">
                  {t(`${G}.delete.reasonCode`)}
                </Label>
                <select
                  id="delete-reason-code"
                  name="reason_code"
                  className={nativeSelectClass}
                  defaultValue="deceased"
                >
                  {EXTERNAL_DELETE_REASON_CODES.map((c) => (
                    <option key={c} value={c}>
                      {t(`${G}.delete.codes.${c}`)}
                    </option>
                  ))}
                </select>
              </div>
            </ConfirmDialog>
          </div>
        </section>
      ) : null}
    </div>
  );
}

function Item({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-muted-foreground">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

// ─────────────── 위험도 긴급 기준점 ───────────────

function parseThreshold(v: string): number | null {
  return /^\d{1,3}$/.test(v) ? Number(v) : null;
}

async function RiskTab({
  caution,
  urgent,
}: {
  caution: string;
  urgent: string;
}) {
  const R = "staff.exceptions.risk";
  const c = parseThreshold(caution);
  const u = parseThreshold(urgent);
  const invalid =
    (caution !== "" || urgent !== "") &&
    (c == null || u == null || c < 1 || u <= c || u > 100);
  const res = await load(() =>
    previewRiskThresholds(invalid ? null : c, invalid ? null : u),
  );
  if (!res.ok)
    return (
      <OpsNotice tone="error">{exceptionsErrorMessage(res.error)}</OpsNotice>
    );
  const p = res.data;
  const levels = ["watch", "caution", "urgent"] as const;
  return (
    <OpsSection
      id="risk"
      title={t(`${R}.title`)}
      description={t(`${R}.description`)}
    >
      <p className="text-sm font-medium">{t(`${R}.current`, p.current)}</p>
      <form
        action="/staff/exceptions"
        method="get"
        className="flex flex-wrap items-end gap-2"
      >
        <input type="hidden" name="tab" value="risk" />
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="risk-caution">{t(`${R}.caution`)}</Label>
          <Input
            id="risk-caution"
            name="caution"
            type="number"
            min={1}
            max={99}
            defaultValue={p.proposed.caution}
            className="w-28"
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="risk-urgent">{t(`${R}.urgent`)}</Label>
          <Input
            id="risk-urgent"
            name="urgent"
            type="number"
            min={2}
            max={100}
            defaultValue={p.proposed.urgent}
            className="w-28"
          />
        </div>
        <Button type="submit" variant="outline">
          {t(`${R}.preview`)}
        </Button>
      </form>
      {invalid ? <OpsNotice tone="error">{t(`${R}.invalid`)}</OpsNotice> : null}

      <h3 className="font-semibold">
        {t(`${R}.previewTitle`, { total: p.total })}
      </h3>
      <TableWrap>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead scope="col">{t(`${R}.level`)}</TableHead>
              <TableHead scope="col" className="text-right">
                {t(`${R}.now`)}
              </TableHead>
              <TableHead scope="col" className="text-right">
                {t(`${R}.after`)}
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {levels.map((l) => (
              <TableRow key={l}>
                <TableHead scope="row">{t(`${R}.levels.${l}`)}</TableHead>
                <TableCell className="text-right tabular-nums">
                  {p.countsNow[l]}
                </TableCell>
                <TableCell className="text-right font-semibold tabular-nums">
                  {p.countsNew[l]}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableWrap>
      <p className="text-xs text-muted-foreground">{t(`${R}.crisisNote`)}</p>
      {p.scores.length > 0 ? (
        <div className="flex flex-col gap-1">
          <h3 className="text-sm font-semibold">{t(`${R}.scores`)}</h3>
          <p className="text-sm text-muted-foreground">
            {p.scores.map((s) => t(`${R}.scoreItem`, s)).join(" · ")}
          </p>
        </div>
      ) : null}
      {!invalid ? (
        <div>
          <ConfirmDialog
            trigger={t(`${R}.apply`)}
            triggerVariant="default"
            title={t(`${R}.applyTitle`)}
            description={t(`${R}.applyBody`, p.proposed)}
            confirmLabel={t(`${R}.apply`)}
            action={applyRiskThresholdsAction}
            hidden={{
              caution: String(p.proposed.caution),
              urgent: String(p.proposed.urgent),
            }}
          />
        </div>
      ) : null}
    </OpsSection>
  );
}

// ─────────────── 신청 자동 차단 ───────────────

async function BlocksTab({ all }: { all: boolean }) {
  const B = "staff.exceptions.blocks";
  const [res, cfg] = await Promise.all([
    load(() => listApplicationBlocks(!all)),
    readAutoBlockConfig(),
  ]);
  const dash = t("staff.exceptions.common.dash");
  return (
    <OpsSection
      id="blocks"
      title={t(`${B}.title`)}
      description={
        cfg
          ? t(`${B}.description`, {
              window: cfg.windowMinutes,
              min: cfg.minEvents,
              minutes: cfg.blockMinutes,
            })
          : t(`${B}.descriptionNoNumber`)
      }
      actions={
        <ToggleLink
          href={
            all
              ? "/staff/exceptions?tab=blocks"
              : "/staff/exceptions?tab=blocks&all=1"
          }
        >
          {all ? t(`${B}.showActive`) : t(`${B}.showAll`)}
        </ToggleLink>
      }
    >
      {!res.ok ? (
        <OpsNotice tone="error">{exceptionsErrorMessage(res.error)}</OpsNotice>
      ) : res.data.length === 0 ? (
        <OpsNotice>{t(`${B}.empty`)}</OpsNotice>
      ) : (
        <TableWrap>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead scope="col">{t(`${B}.col.name`)}</TableHead>
                <TableHead scope="col">{t(`${B}.col.studentNo`)}</TableHead>
                <TableHead scope="col" className="text-right">
                  {t(`${B}.col.events`)}
                </TableHead>
                <TableHead scope="col">{t(`${B}.col.from`)}</TableHead>
                <TableHead scope="col">{t(`${B}.col.until`)}</TableHead>
                <TableHead scope="col">{t(`${B}.col.state`)}</TableHead>
                <TableHead scope="col">{t(`${B}.col.actions`)}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {res.data.map((b) => {
                const name = b.userName ?? dash;
                return (
                  <TableRow key={b.id}>
                    <TableHead scope="row" className="font-medium">
                      {name}
                    </TableHead>
                    <TableCell>{b.studentNo ?? dash}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {b.eventCount}
                    </TableCell>
                    <TableCell className="text-xs">
                      <KstTime value={b.blockedFrom} short />
                    </TableCell>
                    <TableCell className="text-xs">
                      <KstTime value={b.blockedUntil} short />
                    </TableCell>
                    <TableCell>
                      <Badge variant={b.active ? "destructive" : "outline"}>
                        {b.active
                          ? t(`${B}.active`)
                          : b.liftedAt
                            ? t(`${B}.lifted`)
                            : t(`${B}.expired`)}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      {b.active ? (
                        <ConfirmDialog
                          trigger={t(`${B}.lift`)}
                          title={t(`${B}.liftTitle`, { name })}
                          description={t(`${B}.liftBody`)}
                          confirmLabel={t(`${B}.lift`)}
                          action={liftBlockAction}
                          hidden={{ block_id: b.id }}
                          reasonLabel={t("staff.exceptions.common.reasonLabel")}
                        />
                      ) : (
                        <span className="text-sm text-muted-foreground">
                          {b.liftReason ?? dash}
                        </span>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </TableWrap>
      )}
      <p className="text-xs text-muted-foreground">
        {t("staff.exceptions.common.kstNote")}
      </p>
    </OpsSection>
  );
}
