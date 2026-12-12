/**
 * 선발 관리 화면(/staff/selection/[programId])에 붙는 "결과 정정·기업 사정 취소" 구역 (확장 X15).
 * 설계서 "예외 상황 > 선발·결과": 결과 발표 후 오류 발견(정정 알림·이력 보관), 선발 결과 이의 신청(7일 안 답변),
 * 기업이 면접 후 채용 취소("기업 사정 취소", 제한·감점 없음).
 * 서버 컴포넌트: 정정 이력과 이의 신청은 여기서 읽는다(RPC가 운영 상담사·관리자만 허용).
 */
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
  OpsSection,
  TableWrap,
  nativeSelectClass,
} from "@/components/staff-ops/ui";
import { APPLICATION_STATUS } from "@/lib/codes";
import {
  cancelByCompanyAction,
  correctResultAction,
} from "@/lib/exceptions/actions";
import {
  listProgramCorrections,
  listResultAppeals,
  type CorrectionRow,
  type StaffResultAppeal,
} from "@/lib/exceptions/data";
import { exceptionsErrorMessage } from "@/lib/exceptions/errors";
import { t } from "@/lib/i18n";
import { ResultAppealsTable } from "./result-appeals-table";

const S = "staff.exceptions.selection";
const CORRECTABLE = new Set(["selected", "waitlisted", "rejected"]);
const COMPANY_CANCELLABLE = new Set(["selected", "confirmed"]);
const SHOWN = new Set([
  ...CORRECTABLE,
  ...COMPANY_CANCELLABLE,
  "company_cancelled",
]);

export type ResultApplicant = {
  id: string;
  name: string | null;
  status: string;
  waitlistNo: number | null;
};

const label = (s: string) => APPLICATION_STATUS.label(s) ?? s;
const dash = () => t("staff.exceptions.common.dash");

export async function SelectionExceptions({
  programId,
  applicants,
}: {
  programId: string;
  applicants: ResultApplicant[];
}) {
  let corrections: CorrectionRow[] = [];
  let appeals: StaffResultAppeal[] = [];
  let loadError: unknown = null;
  try {
    [corrections, appeals] = await Promise.all([
      listProgramCorrections(programId),
      listResultAppeals(programId, null),
    ]);
  } catch (e) {
    loadError = e;
  }
  const rows = applicants.filter((a) => SHOWN.has(a.status));

  return (
    <OpsSection
      id="result-exceptions"
      title={t(`${S}.title`)}
      description={t(`${S}.description`)}
    >
      {rows.length === 0 ? (
        <OpsNotice>{t(`${S}.empty`)}</OpsNotice>
      ) : (
        <TableWrap>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead scope="col">{t(`${S}.col.name`)}</TableHead>
                <TableHead scope="col">{t(`${S}.col.status`)}</TableHead>
                <TableHead scope="col">{t(`${S}.col.actions`)}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => {
                const name = row.name ?? dash();
                const rowAppeals = appeals.filter(
                  (a) => a.applicationId === row.id,
                );
                return (
                  <TableRow key={row.id}>
                    <TableHead scope="row" className="font-medium">
                      {name}
                    </TableHead>
                    <TableCell className="whitespace-nowrap">
                      {label(row.status)}
                      {row.status === "waitlisted" && row.waitlistNo
                        ? ` · ${t("staff.ops.selection.waitlistNo", { no: row.waitlistNo })}`
                        : null}
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-2">
                        {CORRECTABLE.has(row.status) ? (
                          <ConfirmDialog
                            trigger={t(`${S}.correct`)}
                            title={t(`${S}.correctTitle`, { name })}
                            description={t(`${S}.correctBody`)}
                            confirmLabel={t(`${S}.correctConfirm`)}
                            action={correctResultAction}
                            hidden={{ application_id: row.id }}
                            reasonLabel={t(
                              "staff.exceptions.common.reasonLabel",
                            )}
                          >
                            <div className="flex flex-col gap-1.5">
                              <Label htmlFor={`correct-status-${row.id}`}>
                                {t(`${S}.newStatus`)}
                              </Label>
                              <select
                                id={`correct-status-${row.id}`}
                                name="status"
                                className={nativeSelectClass}
                                defaultValue={[...CORRECTABLE].find(
                                  (s) => s !== row.status,
                                )}
                              >
                                {[...CORRECTABLE]
                                  .filter((s) => s !== row.status)
                                  .map((s) => (
                                    <option key={s} value={s}>
                                      {label(s)}
                                    </option>
                                  ))}
                              </select>
                            </div>
                            {rowAppeals.length > 0 ? (
                              <div className="flex flex-col gap-1.5">
                                <Label htmlFor={`correct-appeal-${row.id}`}>
                                  {t(`${S}.appeal`)}
                                </Label>
                                <select
                                  id={`correct-appeal-${row.id}`}
                                  name="appeal_id"
                                  className={nativeSelectClass}
                                  defaultValue={rowAppeals[0].appealId}
                                >
                                  <option value="">
                                    {t(`${S}.appealNone`)}
                                  </option>
                                  {rowAppeals.map((a) => (
                                    <option key={a.appealId} value={a.appealId}>
                                      {t(
                                        `staff.exceptions.appeals.status.${a.status}`,
                                      )}{" "}
                                      · {a.reason.slice(0, 30)}
                                    </option>
                                  ))}
                                </select>
                              </div>
                            ) : null}
                          </ConfirmDialog>
                        ) : null}
                        {COMPANY_CANCELLABLE.has(row.status) ? (
                          <ConfirmDialog
                            trigger={t(`${S}.companyCancel`)}
                            title={t(`${S}.companyCancelTitle`, { name })}
                            description={t(`${S}.companyCancelBody`)}
                            confirmLabel={t(`${S}.companyCancel`)}
                            confirmVariant="destructive"
                            action={cancelByCompanyAction}
                            hidden={{ application_id: row.id }}
                            reasonLabel={t(
                              "staff.exceptions.common.reasonLabel",
                            )}
                          />
                        ) : null}
                        {row.status === "company_cancelled" ? (
                          <Badge variant="secondary">{label(row.status)}</Badge>
                        ) : null}
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </TableWrap>
      )}

      {loadError ? (
        <OpsNotice tone="error">{exceptionsErrorMessage(loadError)}</OpsNotice>
      ) : (
        <>
          <h3 className="mt-2 font-semibold">{t(`${S}.appeals`)}</h3>
          <ResultAppealsTable appeals={appeals} showProgram={false} />
          <h3 className="mt-2 font-semibold">{t(`${S}.history`)}</h3>
          {corrections.length === 0 ? (
            <OpsNotice>{t(`${S}.historyEmpty`)}</OpsNotice>
          ) : (
            <TableWrap>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead scope="col">{t(`${S}.historyCol.at`)}</TableHead>
                    <TableHead scope="col">
                      {t(`${S}.historyCol.name`)}
                    </TableHead>
                    <TableHead scope="col">
                      {t(`${S}.historyCol.change`)}
                    </TableHead>
                    <TableHead scope="col">
                      {t(`${S}.historyCol.reason`)}
                    </TableHead>
                    <TableHead scope="col">{t(`${S}.historyCol.by`)}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {corrections.map((c) => (
                    <TableRow key={c.id}>
                      <TableCell className="text-xs">
                        <KstTime value={c.createdAt} short />
                      </TableCell>
                      <TableCell>{c.graduateName ?? dash()}</TableCell>
                      <TableCell className="whitespace-nowrap">
                        {label(c.fromStatus)} → {label(c.toStatus)}
                      </TableCell>
                      <TableCell className="max-w-80 text-sm">
                        {c.reason}
                      </TableCell>
                      <TableCell>{c.correctedByName ?? dash()}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableWrap>
          )}
          <p className="text-xs text-muted-foreground">
            {t("staff.exceptions.common.kstNote")}
          </p>
        </>
      )}
    </OpsSection>
  );
}
