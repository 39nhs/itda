/**
 * 졸업생 프로그램 상세의 기업 공고 구역 (확장 X11, 서버 컴포넌트).
 * 기업 공고(파트너 공고로 게시된 프로그램)일 때만 보인다: 기업 정보 제공 동의("이 기업에 이력서와 학과 정보를 제공합니다")와
 * 철회, 면접 시간 고르기, 결과. 세션을 읽으므로 <Suspense> 안에 둔다.
 */
import { connection } from "next/server";
import { formatKstDateTime, formatKstShort } from "@/lib/datetime";
import { t } from "@/lib/i18n";
import type { MyPartnerApplication } from "@/lib/partners";
import { getMyPartnerApplication } from "@/lib/partners/data";
import { ChooseSlotForm, ConsentButton } from "./graduate-forms";

export async function PartnerApplySection({
  programId,
}: {
  programId: string;
}) {
  await connection();
  let info: MyPartnerApplication | null;
  try {
    info = await getMyPartnerApplication(programId);
  } catch {
    return null;
  }
  if (!info) return null;
  const g = "graduate.partners" as const;
  const consentActive = info.consent?.active === true;
  const app = info.application;
  const iv = info.interview;
  const showInterview =
    app != null &&
    info.selection_method === "documents_interview" &&
    info.result == null &&
    iv.requested &&
    consentActive;

  return (
    <section
      aria-labelledby="partner-title"
      className="flex flex-col gap-3 rounded-lg border p-4"
    >
      <h2 id="partner-title" className="text-base font-semibold">
        {t(`${g}.title`)}
      </h2>
      <p className="text-sm">
        {t(`${g}.intro`, {
          partner: info.partner_name,
          interview:
            info.selection_method === "documents_interview"
              ? t(`${g}.withInterview`)
              : "",
        })}
      </p>
      {info.qualifications ? (
        <div className="flex flex-col gap-1">
          <h3 className="text-sm font-medium">{t(`${g}.qualifications`)}</h3>
          <p className="text-sm whitespace-pre-line">{info.qualifications}</p>
        </div>
      ) : null}

      <div className="flex flex-col gap-2 rounded-md bg-muted/50 p-3">
        <h3 className="text-sm font-medium">{t(`${g}.consent.title`)}</h3>
        <p className="text-sm font-medium">{t(`${g}.consent.statement`)}</p>
        <p className="text-xs text-muted-foreground">
          {t(`${g}.consent.detail`)}
        </p>
        <p className="text-sm" role="status">
          {consentActive && info.consent
            ? t(`${g}.consent.active`, {
                at: formatKstDateTime(info.consent.consented_at),
              })
            : info.consent?.withdrawn_at
              ? t(`${g}.consent.withdrawnAt`, {
                  at: formatKstDateTime(info.consent.withdrawn_at),
                })
              : t(`${g}.consent.inactive`)}
        </p>
        {!consentActive ? (
          <p className="text-xs text-muted-foreground">
            {t(`${g}.consent.required`)}
          </p>
        ) : null}
        <div>
          <ConsentButton programId={programId} consent={!consentActive} />
        </div>
      </div>

      {showInterview && app ? (
        <div className="flex flex-col gap-2">
          <h3 className="text-sm font-medium">{t(`${g}.interview.title`)}</h3>
          {iv.slot && iv.confirmed_at ? (
            <p className="text-sm">
              {t(`${g}.interview.confirmed`, {
                at: formatKstShort(iv.slot.starts_at),
                place: iv.slot.place,
              })}
            </p>
          ) : (
            <p className="text-sm">{t(`${g}.interview.choose`)}</p>
          )}
          {iv.options.length === 0 ? (
            iv.slot ? null : (
              <p className="text-sm text-muted-foreground">
                {t(`${g}.interview.noOptions`)}
              </p>
            )
          ) : (
            <>
              {iv.slot ? (
                <p className="text-xs text-muted-foreground">
                  {t(`${g}.interview.change`)}
                </p>
              ) : null}
              <ChooseSlotForm
                applicationId={app.id}
                options={iv.options}
                current={iv.slot?.id ?? null}
              />
            </>
          )}
          <p className="text-xs text-muted-foreground">
            {t("common.timezoneNote")}
          </p>
        </div>
      ) : null}

      {info.result ? (
        <div className="flex flex-col gap-1">
          <h3 className="text-sm font-medium">{t(`${g}.result.title`)}</h3>
          <p className="text-sm">
            {info.result.final_result === "pass"
              ? t(`${g}.result.pass`)
              : t(`${g}.result.fail`)}
          </p>
          {info.result.final_result === "fail" && info.result.reject_reason ? (
            <p className="text-xs text-muted-foreground">
              {t(`${g}.result.reason`, {
                reason: t(`partner.rejectReason.${info.result.reject_reason}`),
              })}
            </p>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
