/** 선발 결과 이의 신청 표 (상담사·관리자). 선발 관리 화면과 예외 처리 화면이 같이 쓴다. */
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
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
  OpsNotice,
  TableWrap,
  nativeSelectClass,
} from "@/components/staff-ops/ui";
import { APPLICATION_STATUS } from "@/lib/codes";
import { answerResultAppealAction } from "@/lib/exceptions/actions";
import type { StaffResultAppeal } from "@/lib/exceptions/data";
import { t } from "@/lib/i18n";

const A = "staff.exceptions.appeals";

export function ResultAppealsTable({
  appeals,
  showProgram,
}: {
  appeals: StaffResultAppeal[];
  showProgram: boolean;
}) {
  if (appeals.length === 0) return <OpsNotice>{t(`${A}.empty`)}</OpsNotice>;
  return (
    <TableWrap>
      <Table>
        <TableHeader>
          <TableRow>
            {showProgram ? (
              <TableHead scope="col">{t(`${A}.col.program`)}</TableHead>
            ) : null}
            <TableHead scope="col">{t(`${A}.col.name`)}</TableHead>
            <TableHead scope="col">{t(`${A}.col.result`)}</TableHead>
            <TableHead scope="col">{t(`${A}.col.reason`)}</TableHead>
            <TableHead scope="col">{t(`${A}.col.due`)}</TableHead>
            <TableHead scope="col">{t(`${A}.col.status`)}</TableHead>
            <TableHead scope="col">{t(`${A}.col.actions`)}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {appeals.map((a) => {
            const name = a.graduateName ?? t("staff.exceptions.common.dash");
            return (
              <TableRow key={a.appealId}>
                {showProgram ? (
                  <TableCell>
                    <Link
                      href={`/staff/selection/${a.programId}`}
                      className="text-primary underline-offset-4 hover:underline"
                    >
                      {a.programTitle}
                    </Link>
                  </TableCell>
                ) : null}
                <TableHead scope="row" className="font-medium">
                  {name}
                </TableHead>
                <TableCell className="whitespace-nowrap">
                  {APPLICATION_STATUS.label(a.applicationStatus) ??
                    a.applicationStatus}
                </TableCell>
                <TableCell className="max-w-80 text-sm">
                  <p>{a.reason}</p>
                  {a.answerReason ? (
                    <p className="mt-1 text-muted-foreground">
                      ↳ {a.answerReason}
                    </p>
                  ) : null}
                </TableCell>
                <TableCell className="text-xs">
                  <KstTime value={a.dueAt} short />
                  {a.overdue ? (
                    <Badge variant="destructive" className="ml-1">
                      {t(`${A}.overdue`)}
                    </Badge>
                  ) : null}
                </TableCell>
                <TableCell>
                  <Badge
                    variant={a.status === "pending" ? "secondary" : "outline"}
                  >
                    {t(`${A}.status.${a.status}`)}
                  </Badge>
                </TableCell>
                <TableCell>
                  {a.status === "pending" ? (
                    <ConfirmDialog
                      trigger={t(`${A}.answer`)}
                      title={t(`${A}.answerTitle`, { name })}
                      description={t(`${A}.answerBody`)}
                      confirmLabel={t(`${A}.answer`)}
                      action={answerResultAppealAction}
                      hidden={{ appeal_id: a.appealId }}
                      reasonLabel={t(`${A}.answerReason`)}
                    >
                      <div className="flex flex-col gap-1.5">
                        <Label htmlFor={`decision-${a.appealId}`}>
                          {t(`${A}.decision`)}
                        </Label>
                        <select
                          id={`decision-${a.appealId}`}
                          name="decision"
                          className={nativeSelectClass}
                          defaultValue="accepted"
                        >
                          <option value="accepted">{t(`${A}.accept`)}</option>
                          <option value="rejected">{t(`${A}.reject`)}</option>
                        </select>
                      </div>
                    </ConfirmDialog>
                  ) : (
                    <KstTime value={a.answeredAt} short className="text-xs" />
                  )}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </TableWrap>
  );
}
