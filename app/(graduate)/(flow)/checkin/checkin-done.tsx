"use client";

/**
 * 체크인 완료 화면 (설계서 "위기 대응 프로토콜", 온보딩 6단계 첫 추천).
 * - show_help_card: 도움 연락처 카드를 맨 위에 두고, 닫기를 누를 때까지 그대로 둔다.
 * - after_hours: 상담사가 바로 볼 수 없다는 사실을 분명히 쓴다 (자동 응답이 사람처럼 보이지 않게).
 * - show_counseling_prompt: "상담 원해요" 버튼과 교내 학생상담센터 안내.
 * - next_step = report_employment: 취업 소식 알리기로 (도움 카드가 있으면 버튼으로만).
 * - 추천이 0개면 상담 예약 버튼을 크게.
 * - 예비 졸업생(확장 X3 재학생 연계)이면 교내 학생상담센터를 먼저 안내한다.
 */
import { CircleCheck, HeartHandshake, Phone, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { WeeklyGoalPicker } from "@/components/community/goals";
import { StudentCenterNotice } from "@/components/ext-students/student-center-notice";
import { FormMessage } from "@/components/onboarding/form-parts";
import { CheckinExtras } from "@/components/surveys/checkin-extras";
import { Button } from "@/components/ui/button";
import { formatKstDate } from "@/lib/datetime";
import type { T } from "@/lib/i18n";
import { useT } from "@/lib/i18n-client";
import { PRE_GRADUATE, studentFirstContacts } from "@/lib/students";
import type { CheckinResult, HelpContact } from "./actions";

const telHref = (phone: string) => `tel:${phone.replace(/[^0-9+]/g, "")}`;

/** 설정값(crisis.help_contacts)을 못 받았을 때 쓰는 기본 도움 연락처 (위기 대응 프로토콜 표) */
function fallbackContacts(t: T): HelpContact[] {
  return [
    {
      name: t("graduate.onboarding.checkin.help.fallback.suicide"),
      phone: "109",
    },
    {
      name: t("graduate.onboarding.checkin.help.fallback.crisis"),
      phone: "1577-0199",
    },
    {
      name: t("graduate.onboarding.checkin.help.fallback.center"),
      phone: null,
    },
  ];
}

export function CheckinDone({ result }: { result: CheckinResult }) {
  const t = useT();
  const [helpOpen, setHelpOpen] = useState(result.showHelpCard);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const helpRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (result.showHelpCard) helpRef.current?.focus();
    else headingRef.current?.focus();
  }, [result.showHelpCard]);

  const showAfterHours =
    result.afterHours && (result.showHelpCard || result.showCounselingPrompt);
  const centerName = t("graduate.onboarding.checkin.help.fallback.center");
  const baseContacts =
    result.helpContacts.length > 0 ? result.helpContacts : fallbackContacts(t);
  const preGraduate = result.graduateStatus === PRE_GRADUATE;
  const contacts = preGraduate
    ? studentFirstContacts(baseContacts, null, centerName)
    : baseContacts;
  const center =
    contacts.find((c) => c.name === centerName) ??
    contacts.find((c) => !c.phone) ??
    null;
  const nextDate = result.nextCheckinAt
    ? formatKstDate(result.nextCheckinAt, t.locale)
    : null;

  return (
    <div className="flex flex-col gap-6">
      {helpOpen && (
        <HelpCard
          ref={helpRef}
          contacts={contacts}
          afterHours={result.afterHours}
          onClose={() => {
            setHelpOpen(false);
            headingRef.current?.focus();
          }}
        />
      )}

      <div className="flex flex-col gap-2">
        <h2
          ref={headingRef}
          tabIndex={-1}
          className="flex items-center gap-2 text-xl font-bold tracking-tight outline-none"
        >
          <CircleCheck aria-hidden className="size-6 text-primary" />
          {t("graduate.onboarding.checkin.done.heading")}
        </h2>
        <p className="text-muted-foreground">
          {t("graduate.onboarding.checkin.done.thanks")}
        </p>
      </div>

      {!helpOpen && showAfterHours && (
        <FormMessage tone="info">
          {t("graduate.onboarding.checkin.help.afterHours")}
        </FormMessage>
      )}

      {preGraduate &&
        center &&
        (result.showHelpCard || result.showCounselingPrompt) && (
          <StudentCenterNotice name={center.name} phone={center.phone} />
        )}

      {result.showCounselingPrompt && (
        <section
          aria-labelledby="counseling-prompt-title"
          className="flex flex-col gap-3 rounded-xl border border-primary/30 bg-primary/5 p-5"
        >
          <h3
            id="counseling-prompt-title"
            className="flex items-center gap-2 font-semibold"
          >
            <HeartHandshake aria-hidden className="size-5 text-primary" />
            {t("graduate.onboarding.checkin.counselingPrompt.title")}
          </h3>
          <p className="text-sm leading-relaxed">
            {t("graduate.onboarding.checkin.counselingPrompt.body")}
          </p>
          <Button asChild size="lg" className="h-12 text-base">
            <Link href="/counsel?from=checkin">
              {t("graduate.onboarding.checkin.counselingPrompt.button")}
            </Link>
          </Button>
          {center && (
            <p className="text-sm text-muted-foreground">
              {t("graduate.onboarding.checkin.counselingPrompt.center")}{" "}
              {center.phone ? (
                <a
                  href={telHref(center.phone)}
                  className="font-medium text-primary underline underline-offset-4"
                >
                  {center.phone}
                </a>
              ) : (
                <Link
                  href="/help"
                  className="font-medium text-primary underline underline-offset-4"
                >
                  {t("graduate.onboarding.checkin.help.noPhone", {
                    name: center.name,
                  })}
                </Link>
              )}
            </p>
          )}
        </section>
      )}

      {result.duplicate && (
        <FormMessage tone="info">
          {t("graduate.onboarding.checkin.done.duplicate")}
        </FormMessage>
      )}
      {result.profileMismatch.length > 0 && (
        <FormMessage tone="info">
          {t("graduate.onboarding.checkin.done.profileMismatch")}
        </FormMessage>
      )}

      <CheckinExtras />
      <WeeklyGoalPicker />

      {result.nextStep === "report_employment" ? (
        <section className="flex flex-col gap-3">
          <p className="leading-relaxed">
            {t("graduate.onboarding.checkin.done.employed")}
          </p>
          <Button asChild size="lg" className="h-12 text-base">
            <Link href="/employment?from=checkin">
              {t("graduate.onboarding.checkin.done.reportEmployment")}
            </Link>
          </Button>
        </section>
      ) : (
        <>
          {nextDate && (
            <p className="leading-relaxed">
              {result.graduateStatus === "resting"
                ? t("graduate.onboarding.checkin.done.resting", {
                    date: nextDate,
                  })
                : t("graduate.onboarding.checkin.done.nextCheckin", {
                    date: nextDate,
                  })}
            </p>
          )}
          {result.recommendationCount > 0 ? (
            <section className="flex flex-col gap-3">
              <p className="font-medium">
                {t("graduate.onboarding.checkin.done.recommendations", {
                  count: result.recommendationCount,
                })}
              </p>
              <Button asChild size="lg" className="h-12 text-base">
                <Link href="/home">
                  {t("graduate.onboarding.checkin.done.seeRecommendations")}
                </Link>
              </Button>
            </section>
          ) : (
            <section className="flex flex-col gap-3">
              <p className="leading-relaxed">
                {t("graduate.onboarding.checkin.done.noRecommendations")}
              </p>
              <Button asChild size="lg" className="h-14 text-lg">
                <Link href="/counsel?from=checkin">
                  {t("graduate.onboarding.checkin.done.bookCounsel")}
                </Link>
              </Button>
              <Button
                asChild
                size="lg"
                variant="outline"
                className="h-12 text-base"
              >
                <Link href="/home">
                  {t("graduate.onboarding.checkin.done.goHome")}
                </Link>
              </Button>
            </section>
          )}
        </>
      )}
    </div>
  );
}

function HelpCard({
  ref,
  contacts,
  afterHours,
  onClose,
}: {
  ref: React.Ref<HTMLElement>;
  contacts: HelpContact[];
  afterHours: boolean;
  onClose: () => void;
}) {
  const t = useT();
  return (
    <section
      ref={ref}
      tabIndex={-1}
      role="region"
      aria-labelledby="help-card-title"
      className="relative flex flex-col gap-4 rounded-xl border-2 border-primary bg-background p-5 shadow-sm outline-none"
    >
      <div className="flex items-start justify-between gap-3">
        <h2 id="help-card-title" className="text-lg font-bold">
          {t("graduate.onboarding.checkin.help.title")}
        </h2>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="-mt-1 -mr-2 size-11 shrink-0"
          onClick={onClose}
          aria-label={t("graduate.onboarding.checkin.help.close")}
        >
          <X aria-hidden className="size-5" />
        </Button>
      </div>
      <p className="leading-relaxed">
        {t("graduate.onboarding.checkin.help.body")}
      </p>
      <ul className="flex flex-col gap-2">
        {contacts.map((c) => (
          <li key={c.name}>
            {c.phone ? (
              <a
                href={telHref(c.phone)}
                aria-label={t("graduate.onboarding.checkin.help.callLabel", {
                  name: c.name,
                  phone: c.phone,
                })}
                className="flex min-h-12 items-center gap-3 rounded-lg bg-primary px-4 py-3 font-semibold text-primary-foreground outline-none hover:bg-primary/90 focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                <Phone aria-hidden className="size-5 shrink-0" />
                {t("graduate.onboarding.checkin.help.call", {
                  name: c.name,
                  phone: c.phone,
                })}
              </a>
            ) : (
              <Link
                href="/help"
                className="flex min-h-12 items-center gap-3 rounded-lg border px-4 py-3 font-medium outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                <Phone aria-hidden className="size-5 shrink-0 text-primary" />
                {t("graduate.onboarding.checkin.help.noPhone", {
                  name: c.name,
                })}
              </Link>
            )}
          </li>
        ))}
      </ul>
      {afterHours && (
        <p className="rounded-lg bg-muted p-3 text-sm leading-relaxed font-medium">
          {t("graduate.onboarding.checkin.help.afterHours")}
        </p>
      )}
    </section>
  );
}
