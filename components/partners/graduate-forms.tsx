"use client";

/** 졸업생 프로그램 상세의 기업 공고 폼 (확장 X11): 기업 정보 제공 동의·철회, 면접 시간 고르기 */
import { ActionForm, SubmitButton } from "@/components/staff-ops/action-form";
import { formatKstShort } from "@/lib/datetime";
import { t } from "@/lib/i18n";
import {
  chooseInterviewSlotAction,
  setPartnerConsentAction,
} from "@/lib/partners/actions";

export function ConsentButton({
  programId,
  consent,
}: {
  programId: string;
  /** true면 동의하기, false면 동의 거두기 */
  consent: boolean;
}) {
  return (
    <ActionForm action={setPartnerConsentAction} className="flex-row">
      <input type="hidden" name="program_id" value={programId} />
      <input type="hidden" name="consent" value={String(consent)} />
      <SubmitButton variant={consent ? "default" : "outline"} className="h-11">
        {consent
          ? t("graduate.partners.consent.agree")
          : t("graduate.partners.consent.withdraw")}
      </SubmitButton>
    </ActionForm>
  );
}

export function ChooseSlotForm({
  applicationId,
  options,
  current,
}: {
  applicationId: string;
  options: { id: string; starts_at: string; place: string }[];
  current: string | null;
}) {
  return (
    <ul className="flex flex-col gap-2">
      {options.map((o) => (
        <li key={o.id}>
          <ActionForm
            action={chooseInterviewSlotAction}
            className="flex-row flex-wrap items-center gap-3"
          >
            <input type="hidden" name="application_id" value={applicationId} />
            <input type="hidden" name="slot_id" value={o.id} />
            <span className="text-sm">
              {formatKstShort(o.starts_at)} · {o.place}
            </span>
            <SubmitButton
              size="sm"
              variant={current === o.id ? "default" : "outline"}
              disabled={current === o.id}
              className="min-h-11"
            >
              {t("graduate.partners.interview.chooseButton")}
            </SubmitButton>
          </ActionForm>
        </li>
      ))}
    </ul>
  );
}
