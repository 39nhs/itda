import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import {
  KstTime,
  OpsLoading,
  OpsNotice,
  OpsPageHeader,
  OpsSection,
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
import { listJobRuns, type JobRunRow } from "@/lib/data/staff-ops";
import { t, type MessageKey } from "@/lib/i18n";
import {
  getIntegrationSwitches,
  type IntegrationSwitches,
} from "@/lib/integrations/data";
import {
  integrationEnvStatus,
  type AdapterMode,
  type IntegrationEnvStatus,
} from "@/lib/integrations/status";
import { isJobName } from "@/lib/jobs/registry";
import { ALIMTALK_TEMPLATES } from "@/lib/notify/channels/alimtalk-templates";
import { requireStaffMfa } from "@/lib/security/mfa";

const title = t("staff.integrations.title");

export const metadata: Metadata = { title };

const ADAPTER_LABEL: Record<AdapterMode, MessageKey> = {
  fake: "staff.integrations.adapterFake",
  real: "staff.integrations.adapterReal",
  stub: "staff.integrations.adapterStub",
  none: "staff.integrations.adapterNone",
};

/**
 * 연동 상태 (관리자, 확장 X2·X9·X10). 외부 연동마다 기능 스위치·환경 설정·어댑터·예약 작업 상태를 한 표로.
 * 환경변수 값은 보여 주지 않고 있는지만. 스위치를 켜고 끄는 일은 시스템 화면의 기능 스위치에서 한다.
 * 메뉴(staff-sidebar-nav)에는 기능 스위치 integrations_page가 켜졌을 때만 보인다.
 */
export default function Page() {
  return (
    <div className="flex flex-col gap-6">
      <OpsPageHeader
        title={title}
        description={t("staff.integrations.description")}
      />
      <Suspense fallback={<OpsLoading />}>
        <IntegrationsContent />
      </Suspense>
    </div>
  );
}

type Row = IntegrationEnvStatus & {
  switchOn: boolean;
  registered: boolean;
  lastRun: JobRunRow | null;
};

async function IntegrationsContent() {
  await requireRole(["admin"], "/staff/integrations");
  await requireStaffMfa({ recent: true, next: "/staff/integrations" });

  let switches: IntegrationSwitches;
  let rows: Row[];
  try {
    switches = await getIntegrationSwitches();
    rows = await Promise.all(
      integrationEnvStatus().map(async (s) => {
        const registered = s.jobName !== null && isJobName(s.jobName);
        const runs =
          registered && s.jobName ? await listJobRuns(s.jobName, false) : [];
        return {
          ...s,
          switchOn:
            switches[s.switchName as keyof IntegrationSwitches] ?? false,
          registered,
          lastRun: runs[0] ?? null,
        };
      }),
    );
  } catch {
    return (
      <OpsNotice tone="error">{t("staff.integrations.loadError")}</OpsNotice>
    );
  }

  return (
    <div className="flex flex-col gap-8">
      <OpsSection
        id="integrations-status"
        title={title}
        description={t("staff.integrations.switchHint")}
        actions={
          <Link
            href="/staff/system"
            className="text-sm font-medium text-primary underline-offset-4 hover:underline"
          >
            {t("staff.integrations.columns.switch")}
          </Link>
        }
      >
        <TableWrap>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead scope="col">
                  {t("staff.integrations.columns.name")}
                </TableHead>
                <TableHead scope="col">
                  {t("staff.integrations.columns.switch")}
                </TableHead>
                <TableHead scope="col">
                  {t("staff.integrations.columns.env")}
                </TableHead>
                <TableHead scope="col">
                  {t("staff.integrations.columns.adapter")}
                </TableHead>
                <TableHead scope="col">
                  {t("staff.integrations.columns.job")}
                </TableHead>
                <TableHead scope="col">
                  {t("staff.integrations.columns.lastRun")}
                </TableHead>
                <TableHead scope="col">
                  {t("staff.integrations.columns.doc")}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id}>
                  <TableHead scope="row" className="font-medium">
                    {t(`staff.integrations.items.${r.id}`)}
                  </TableHead>
                  <TableCell>
                    <Badge variant={r.switchOn ? "default" : "outline"}>
                      {r.switchOn
                        ? t("staff.integrations.switchOn")
                        : t("staff.integrations.switchOff")}
                    </Badge>
                    <span className="ml-2 font-mono text-xs text-muted-foreground">
                      {r.switchName}
                    </span>
                  </TableCell>
                  <TableCell>
                    {r.envReady
                      ? t("staff.integrations.envReady")
                      : t("staff.integrations.envMissing")}
                  </TableCell>
                  <TableCell className="text-xs">
                    {t(ADAPTER_LABEL[r.adapter])}
                  </TableCell>
                  <TableCell className="text-xs">
                    {r.jobName ? (
                      <>
                        <span className="font-mono">{r.jobName}</span>
                        {r.registered ? null : (
                          <Badge variant="secondary" className="ml-2">
                            {t("staff.integrations.jobNotRegistered")}
                          </Badge>
                        )}
                      </>
                    ) : (
                      t("staff.ops.common.dash")
                    )}
                  </TableCell>
                  <TableCell className="text-xs">
                    <LastRun row={r} />
                  </TableCell>
                  <TableCell className="font-mono text-xs">
                    {t(`staff.integrations.docs.${r.id}`)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableWrap>
      </OpsSection>

      <OpsSection
        id="integrations-alimtalk-templates"
        title={t("staff.integrations.templates.title")}
        description={t("staff.integrations.templates.description")}
      >
        <TableWrap>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead scope="col">
                  {t("staff.integrations.templates.type")}
                </TableHead>
                <TableHead scope="col">
                  {t("staff.integrations.templates.code")}
                </TableHead>
                <TableHead scope="col">
                  {t("staff.integrations.templates.draft")}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {Object.entries(ALIMTALK_TEMPLATES).map(([type, tpl]) => (
                <TableRow key={type}>
                  <TableHead scope="row" className="font-mono text-xs">
                    {type}
                  </TableHead>
                  <TableCell className="font-mono text-xs">
                    {tpl.templateCode ?? (
                      <Badge variant="outline">
                        {t("staff.integrations.templates.pending")}
                      </Badge>
                    )}
                  </TableCell>
                  <TableCell className="text-xs whitespace-pre-line">
                    {t(tpl.draftKey)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableWrap>
      </OpsSection>

      <OpsSection
        id="integrations-policies"
        title={t("staff.integrations.policies.title")}
        description={t("staff.integrations.policies.description")}
      >
        <Link
          href="/staff/policies"
          className="w-fit text-sm font-medium text-primary underline-offset-4 hover:underline"
        >
          {t("staff.integrations.policies.link")}
        </Link>
      </OpsSection>
    </div>
  );
}

function LastRun({ row }: { row: Row }) {
  if (!row.jobName) return <>{t("staff.ops.common.dash")}</>;
  if (!row.registered || !row.lastRun)
    return <>{t("staff.integrations.neverRun")}</>;
  const run = row.lastRun;
  return (
    <span className={run.error ? "text-destructive" : undefined}>
      <KstTime value={run.finished_at ?? run.started_at} short />{" "}
      {run.error
        ? t("staff.integrations.lastRunError")
        : t("staff.integrations.lastRunOk", { count: run.processed_count })}
    </span>
  );
}
