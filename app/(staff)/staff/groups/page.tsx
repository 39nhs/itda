import type { Metadata } from "next";
import { connection } from "next/server";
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
import type { StaffGroup } from "@/lib/community";
import { getStaffGroups } from "@/lib/data/community";
import { t } from "@/lib/i18n";

const title = t("staff.community.groups.title");

export const metadata: Metadata = { title };

/**
 * 스터디 그룹 (상담사·관리자, 확장 X7). 설계서 "상담사 역할: 그룹 목록과 활동 수만 보고 대화 내용은 보지 않음".
 * 멤버 이름, 한 줄 진행 상황, 메신저 주소는 RPC(staff_study_groups)가 돌려주지 않는다.
 */
export default function Page() {
  return (
    <div className="flex flex-col gap-6">
      <OpsPageHeader
        title={title}
        description={t("staff.community.groups.description")}
      />
      <Suspense fallback={<OpsLoading />}>
        <GroupsContent />
      </Suspense>
    </div>
  );
}

const STATUS_VARIANT = {
  active: "default",
  dormant: "secondary",
  disbanded: "outline",
} as const;

async function GroupsContent() {
  await connection();
  await requireRole(["counselor", "admin"], "/staff/groups");
  let groups: StaffGroup[];
  try {
    groups = await getStaffGroups();
  } catch {
    return <OpsNotice tone="error">{t("staff.community.loadError")}</OpsNotice>;
  }
  const count = (s: StaffGroup["status"]) =>
    groups.filter((g) => g.status === s).length;

  return (
    <OpsSection
      id="staff-groups"
      title={title}
      description={t("staff.community.groups.summary", {
        active: count("active"),
        dormant: count("dormant"),
        disbanded: count("disbanded"),
      })}
    >
      {groups.length === 0 ? (
        <OpsNotice>{t("staff.community.groups.empty")}</OpsNotice>
      ) : (
        <TableWrap>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead scope="col">
                  {t("staff.community.groups.col.name")}
                </TableHead>
                <TableHead scope="col">
                  {t("staff.community.groups.col.kind")}
                </TableHead>
                <TableHead scope="col">
                  {t("staff.community.groups.col.visibility")}
                </TableHead>
                <TableHead scope="col">
                  {t("staff.community.groups.col.status")}
                </TableHead>
                <TableHead scope="col" className="text-right">
                  {t("staff.community.groups.col.members")}
                </TableHead>
                <TableHead scope="col" className="text-right">
                  {t("staff.community.groups.col.pending")}
                </TableHead>
                <TableHead scope="col" className="text-right">
                  {t("staff.community.groups.col.attendance4w")}
                </TableHead>
                <TableHead scope="col" className="text-right">
                  {t("staff.community.groups.col.attendanceTotal")}
                </TableHead>
                <TableHead scope="col">
                  {t("staff.community.groups.col.lastAttendance")}
                </TableHead>
                <TableHead scope="col">
                  {t("staff.community.groups.col.createdAt")}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {groups.map((g) => (
                <TableRow key={g.id}>
                  <TableHead scope="row" className="font-medium">
                    {g.name}
                  </TableHead>
                  <TableCell className="text-xs">
                    {t(`graduate.community.kind.${g.kind}`)}
                  </TableCell>
                  <TableCell className="text-xs">
                    {t(`staff.community.groups.visibility.${g.visibility}`)}
                  </TableCell>
                  <TableCell>
                    <Badge variant={STATUS_VARIANT[g.status]}>
                      {t(`staff.community.groups.status.${g.status}`)}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {t("staff.community.groups.members", {
                      count: g.member_count,
                      capacity: g.capacity,
                    })}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {g.pending_count}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {g.attendance_4w}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {g.attendance_total}
                  </TableCell>
                  <TableCell className="text-xs">
                    <KstTime value={g.last_attendance_at} short />
                  </TableCell>
                  <TableCell className="text-xs">
                    <KstTime value={g.created_at} short />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableWrap>
      )}
    </OpsSection>
  );
}
