"use client";

/**
 * 3분 체크인 화면 흐름. 계산(화면 순서·검사·RPC 인자)은 lib/onboarding/checkin-flow.ts.
 * "다음"을 누를 때마다 답한 데까지 임시 저장하고, 마지막에 제출한다.
 */
import { ArrowLeft, Lock } from "lucide-react";
import { useRouter } from "next/navigation";
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useTransition,
} from "react";
import { Choice, ChoiceGroup } from "@/components/onboarding/choice";
import {
  FormMessage,
  StepProgress,
  SubmitButton,
  TextField,
} from "@/components/onboarding/form-parts";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  CHECKIN_NEED,
  CHECKIN_STAGE,
  CHECKIN_STATUS,
  CONTACT_CHANNEL_PREF,
  CONTACT_TIME,
  DEGREE,
  DESIRED_EMPLOYMENT_TYPE,
  DESIRED_REGION,
  JOB_CATEGORY,
  MAX_DESIRED_JOBS,
  MEMO_MAX_LENGTH,
} from "@/lib/codes";
import type { MessageKey } from "@/lib/i18n";
import { useT } from "@/lib/i18n-client";
import {
  QUESTIONS,
  buildScreens,
  draftPayload,
  initialAnswers,
  previousSummary,
  resumeFromDraft,
  submitPayload,
  validateScreen,
  type CheckinAnswers,
  type GraduateProfile,
  type PreviousCheckin,
  type ProfileAnswers,
  type Question,
  type Screen,
  type ScreenErrors,
} from "@/lib/onboarding/checkin-flow";
import {
  saveCheckinDraftAction,
  submitCheckinAction,
  trackCheckinStartedAction,
  type CheckinResult,
} from "./actions";
import { CheckinDone } from "./checkin-done";

type Props = {
  first: boolean;
  graduate: GraduateProfile;
  previous: PreviousCheckin | null;
  draft: Record<string, unknown> | null;
  entry: string;
};

const QUESTION_HEADING: Record<Screen, MessageKey> = {
  profile: "graduate.onboarding.checkin.profile.heading",
  review: "graduate.onboarding.checkin.review.heading",
  status: "graduate.onboarding.checkin.status.question",
  jobs: "graduate.onboarding.checkin.jobs.question",
  stage: "graduate.onboarding.checkin.stage.question",
  needs: "graduate.onboarding.checkin.needs.question",
  mood: "graduate.onboarding.checkin.mood.question",
};

const REVIEW_LABEL: Record<Question, MessageKey> = {
  status: "graduate.onboarding.checkin.review.items.status",
  jobs: "graduate.onboarding.checkin.review.items.jobs",
  stage: "graduate.onboarding.checkin.review.items.stage",
  needs: "graduate.onboarding.checkin.review.items.needs",
};

/** 화면을 연 뒤 지난 초 + 임시 저장에 남은 초 (checkin_completed 이벤트의 소요 초) */
function secondsSince(startedAtMs: number | null, base: number): number {
  const now = Date.now();
  return base + (now - (startedAtMs ?? now)) / 1000;
}

export function CheckinFlow({
  first,
  graduate,
  previous,
  draft,
  entry,
}: Props) {
  const t = useT();
  const router = useRouter();
  const id = useId();
  const resume = useMemo(
    () =>
      resumeFromDraft(initialAnswers(graduate, previous), draft, {
        first,
        previousStatus: previous?.status ?? null,
      }),
    [first, graduate, previous, draft],
  );
  const [answers, setAnswers] = useState<CheckinAnswers>(resume.answers);
  const [changed, setChanged] = useState<Set<Question>>(resume.changed);
  const [index, setIndex] = useState(resume.screenIndex);
  const [errors, setErrors] = useState<ScreenErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saveWarning, setSaveWarning] = useState(false);
  const [showResumed, setShowResumed] = useState(resume.resumed);
  const [result, setResult] = useState<CheckinResult | null>(null);
  const [submitting, startSubmit] = useTransition();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const errorRef = useRef<HTMLDivElement>(null);
  const moved = useRef(false);
  const startedAt = useRef<number | null>(null);

  const status =
    first || changed.has("status")
      ? answers.status
      : (previous?.status ?? null);
  const screens = buildScreens({ first, changed, status });
  const current = Math.min(index, screens.length - 1);
  const screen = screens[current];
  const isLast = current === screens.length - 1;

  useEffect(() => {
    startedAt.current = Date.now();
    void trackCheckinStartedAction(entry, first, resume.resumed).catch(
      () => undefined,
    );
    // 첫 문항이 보였을 때 한 번만
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (moved.current) headingRef.current?.focus();
  }, [current]);

  // 제출 오류는 화면 위쪽에 뜨므로 보이는 곳으로 올린다 (role="alert"로 읽어도 준다)
  useEffect(() => {
    if (formError)
      errorRef.current?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [formError]);

  // 이벤트 처리기 안에서만 부른다
  const elapsedSeconds = () =>
    secondsSince(startedAt.current, resume.elapsedSeconds);

  function update(patch: Partial<CheckinAnswers>) {
    setAnswers((a) => ({ ...a, ...patch }));
  }
  function updateProfile(patch: Partial<ProfileAnswers>) {
    setAnswers((a) => ({ ...a, profile: { ...a.profile, ...patch } }));
  }

  function goTo(next: number) {
    moved.current = true;
    setErrors({});
    setFormError(null);
    setShowResumed(false);
    setIndex(next);
  }

  function saveDraft(nextScreen: Screen) {
    const payload = draftPayload(answers, {
      first,
      changed,
      screen: nextScreen,
      elapsedSeconds: elapsedSeconds(),
    });
    saveCheckinDraftAction(payload)
      .then((r) => setSaveWarning(!r.ok))
      .catch(() => setSaveWarning(true));
  }

  function onNext(e: React.FormEvent) {
    e.preventDefault();
    const errs = validateScreen(screen, answers);
    if (Object.keys(errs).length > 0) {
      setErrors(errs);
      return;
    }
    if (!isLast) {
      const nextIndex = current + 1;
      saveDraft(screens[nextIndex]);
      goTo(nextIndex);
      return;
    }
    // 앞 화면 답도 다시 확인 (임시 저장에서 이어 온 경우)
    for (let i = 0; i < screens.length; i += 1) {
      const errs2 = validateScreen(screens[i], answers);
      if (Object.keys(errs2).length > 0) {
        goTo(i);
        setErrors(errs2);
        return;
      }
    }
    setFormError(null);
    const payload = submitPayload(answers, {
      first,
      changed,
      elapsedSeconds: elapsedSeconds(),
    });
    startSubmit(async () => {
      const r = await submitCheckinAction(payload, first);
      if (!r.ok) {
        setFormError(r.message);
        if (r.screen) {
          const at = screens.indexOf(r.screen);
          if (at >= 0 && at !== current) {
            moved.current = true;
            setIndex(at);
          }
        }
        return;
      }
      setResult(r.result);
      if (r.result.nextStep === "report_employment" && !r.result.showHelpCard) {
        router.push("/employment?from=checkin");
      }
    });
  }

  if (result) return <CheckinDone result={result} />;

  const errorId = (field: string) => `${id}-${field}-error`;
  const err = (field: string) => (errors[field] ? t(errors[field]!) : null);

  return (
    <div className="flex flex-col gap-6">
      <StepProgress
        label={t("graduate.onboarding.checkin.progressLabel")}
        current={current + 1}
        total={screens.length}
        text={t("graduate.onboarding.checkin.progress", {
          current: current + 1,
          total: screens.length,
        })}
      />
      {current === 0 && !showResumed && (
        <p className="leading-relaxed text-muted-foreground">
          {first
            ? t("graduate.onboarding.checkin.leadFirst")
            : t("graduate.onboarding.checkin.leadMonthly")}
        </p>
      )}
      {showResumed && (
        <FormMessage tone="info">
          {t("graduate.onboarding.checkin.resumed")}
        </FormMessage>
      )}
      {saveWarning && (
        <FormMessage tone="info">
          {t("graduate.onboarding.checkin.saveFailed")}
        </FormMessage>
      )}
      {formError && (
        <div ref={errorRef}>
          <FormMessage tone="error">{formError}</FormMessage>
        </div>
      )}

      <form onSubmit={onNext} noValidate className="flex flex-col gap-6">
        <h2
          ref={headingRef}
          tabIndex={-1}
          className="text-xl leading-snug font-bold tracking-tight outline-none"
        >
          {t(QUESTION_HEADING[screen])}
        </h2>

        {screen === "profile" && (
          <ProfileScreen
            idPrefix={id}
            profile={answers.profile}
            fromRoster={graduate.dept !== null || graduate.grad_date !== null}
            onChange={updateProfile}
            errors={errors}
          />
        )}

        {screen === "review" && (
          <ReviewScreen
            idPrefix={id}
            previous={previous}
            changed={changed}
            onToggle={(q, on) =>
              setChanged((s) => {
                const next = new Set(s);
                if (on) next.add(q);
                else next.delete(q);
                return next;
              })
            }
          />
        )}

        {screen === "status" && (
          <ChoiceGroup
            legend={
              <span className="sr-only">{t(QUESTION_HEADING.status)}</span>
            }
            error={err("status")}
            errorId={errorId("status")}
          >
            {CHECKIN_STATUS.options.map((o) => (
              <Choice
                key={o.value}
                id={`${id}-status-${o.value}`}
                type="radio"
                name="status"
                value={o.value}
                checked={answers.status === o.value}
                onChange={() => update({ status: o.value })}
                label={o.label}
              />
            ))}
          </ChoiceGroup>
        )}

        {screen === "jobs" && (
          <div className="flex flex-col gap-8">
            <ChoiceGroup
              legend={t("graduate.onboarding.checkin.jobs.jobsLegend")}
              hint={t("graduate.onboarding.checkin.jobs.jobsHint")}
              hintId={`${id}-jobs-hint`}
              error={err("desired_jobs")}
              errorId={errorId("desired_jobs")}
              columns={2}
            >
              {JOB_CATEGORY.options.map((o) => {
                const checked = answers.desired_jobs.includes(o.value);
                const full =
                  !checked && answers.desired_jobs.length >= MAX_DESIRED_JOBS;
                return (
                  <Choice
                    key={o.value}
                    id={`${id}-job-${o.value}`}
                    type="checkbox"
                    name="desired_jobs"
                    value={o.value}
                    checked={checked}
                    disabled={full}
                    onChange={(e) =>
                      update({
                        desired_jobs: e.target.checked
                          ? [...answers.desired_jobs, o.value]
                          : answers.desired_jobs.filter((j) => j !== o.value),
                      })
                    }
                    label={o.label}
                  />
                );
              })}
            </ChoiceGroup>
            <ChoiceGroup
              legend={t("graduate.onboarding.checkin.jobs.region")}
              error={err("desired_region")}
              errorId={errorId("desired_region")}
              columns={2}
            >
              {DESIRED_REGION.options.map((o) => (
                <Choice
                  key={o.value}
                  id={`${id}-region-${o.value}`}
                  type="radio"
                  name="desired_region"
                  value={o.value}
                  checked={answers.desired_region === o.value}
                  onChange={() => update({ desired_region: o.value })}
                  label={o.label}
                />
              ))}
            </ChoiceGroup>
            <ChoiceGroup
              legend={t("graduate.onboarding.checkin.jobs.employmentType")}
              error={err("desired_employment_type")}
              errorId={errorId("desired_employment_type")}
              columns={2}
            >
              {DESIRED_EMPLOYMENT_TYPE.options.map((o) => (
                <Choice
                  key={o.value}
                  id={`${id}-et-${o.value}`}
                  type="radio"
                  name="desired_employment_type"
                  value={o.value}
                  checked={answers.desired_employment_type === o.value}
                  onChange={() => update({ desired_employment_type: o.value })}
                  label={o.label}
                />
              ))}
            </ChoiceGroup>
          </div>
        )}

        {screen === "stage" && (
          <ChoiceGroup
            legend={
              <span className="sr-only">{t(QUESTION_HEADING.stage)}</span>
            }
            error={err("stage")}
            errorId={errorId("stage")}
          >
            {CHECKIN_STAGE.options.map((o) => (
              <Choice
                key={o.value}
                id={`${id}-stage-${o.value}`}
                type="radio"
                name="stage"
                value={o.value}
                checked={answers.stage === o.value}
                onChange={() => update({ stage: o.value })}
                label={o.label}
              />
            ))}
          </ChoiceGroup>
        )}

        {screen === "needs" && (
          <ChoiceGroup
            legend={
              <span className="sr-only">{t(QUESTION_HEADING.needs)}</span>
            }
            hint={t("graduate.onboarding.checkin.needs.hint")}
            hintId={`${id}-needs-hint`}
            error={err("needs")}
            errorId={errorId("needs")}
          >
            {CHECKIN_NEED.options.map((o) => (
              <Choice
                key={o.value}
                id={`${id}-need-${o.value}`}
                type="checkbox"
                name="needs"
                value={o.value}
                checked={answers.needs.includes(o.value)}
                onChange={(e) =>
                  update({
                    needs: e.target.checked
                      ? [...answers.needs, o.value]
                      : answers.needs.filter((n) => n !== o.value),
                  })
                }
                label={o.label}
              />
            ))}
          </ChoiceGroup>
        )}

        {screen === "mood" && (
          <MoodScreen
            idPrefix={id}
            mood={answers.mood}
            memo={answers.memo}
            onMood={(mood) => update({ mood })}
            onMemo={(memo) => update({ memo })}
            moodError={err("mood")}
            memoError={err("memo")}
          />
        )}

        <div className="flex flex-col-reverse gap-3 pt-2 min-[400px]:flex-row">
          {current > 0 && (
            <Button
              type="button"
              variant="outline"
              size="lg"
              className="h-12 text-base min-[400px]:w-32"
              onClick={() => goTo(current - 1)}
              disabled={submitting}
            >
              <ArrowLeft aria-hidden className="size-5" />
              {t("graduate.onboarding.common.back")}
            </Button>
          )}
          <SubmitButton
            pending={submitting}
            pendingText={t("graduate.onboarding.checkin.submitting")}
            className="min-[400px]:flex-1"
          >
            {isLast
              ? t("graduate.onboarding.checkin.submit")
              : t("graduate.onboarding.common.next")}
          </SubmitButton>
        </div>
      </form>
    </div>
  );
}

function ProfileScreen({
  idPrefix,
  profile,
  fromRoster,
  onChange,
  errors,
}: {
  idPrefix: string;
  profile: ProfileAnswers;
  fromRoster: boolean;
  onChange: (patch: Partial<ProfileAnswers>) => void;
  errors: ScreenErrors;
}) {
  const t = useT();
  const e = (f: string) => (errors[f] ? t(errors[f]!) : null);
  return (
    <div className="flex flex-col gap-6">
      <p className="-mt-3 leading-relaxed text-muted-foreground">
        {t("graduate.onboarding.checkin.profile.lead")}
      </p>
      {fromRoster && (
        <FormMessage tone="info">
          {t("graduate.onboarding.checkin.profile.rosterNote")}
        </FormMessage>
      )}
      <TextField
        name="dept"
        label={t("graduate.onboarding.checkin.profile.dept")}
        value={profile.dept}
        onChange={(ev) => onChange({ dept: ev.target.value })}
        maxLength={100}
        required
        error={e("dept")}
      />
      <ChoiceGroup
        legend={t("graduate.onboarding.checkin.profile.degree")}
        legendClassName="text-sm font-medium"
        error={e("degree")}
        errorId={`${idPrefix}-degree-error`}
        columns={2}
      >
        {DEGREE.options.map((o) => (
          <Choice
            key={o.value}
            id={`${idPrefix}-degree-${o.value}`}
            type="radio"
            name="degree"
            value={o.value}
            checked={profile.degree === o.value}
            onChange={() => onChange({ degree: o.value })}
            label={o.label}
          />
        ))}
      </ChoiceGroup>
      <TextField
        name="grad_date"
        type="date"
        label={t("graduate.onboarding.checkin.profile.gradDate")}
        value={profile.grad_date}
        onChange={(ev) => onChange({ grad_date: ev.target.value })}
        required
        error={e("grad_date")}
      />
      <TextField
        name="phone"
        type="tel"
        inputMode="tel"
        autoComplete="tel"
        label={t("graduate.onboarding.checkin.profile.phone")}
        hint={t("graduate.onboarding.checkin.profile.phoneHint")}
        value={profile.phone}
        onChange={(ev) => onChange({ phone: ev.target.value })}
        maxLength={20}
        error={e("phone")}
      />
      <ChoiceGroup
        legend={t("graduate.onboarding.checkin.profile.contactChannel")}
        legendClassName="text-sm font-medium"
        error={e("contact_channel")}
        errorId={`${idPrefix}-channel-error`}
        columns={2}
      >
        {CONTACT_CHANNEL_PREF.options.map((o) => (
          <Choice
            key={o.value}
            id={`${idPrefix}-cc-${o.value}`}
            type="radio"
            name="contact_channel"
            value={o.value}
            checked={profile.contact_channel === o.value}
            onChange={() => onChange({ contact_channel: o.value })}
            label={o.label}
          />
        ))}
      </ChoiceGroup>
      <ChoiceGroup
        legend={t("graduate.onboarding.checkin.profile.contactTime")}
        legendClassName="text-sm font-medium"
        error={e("contact_time")}
        errorId={`${idPrefix}-time-error`}
        columns={2}
      >
        {CONTACT_TIME.options.map((o) => (
          <Choice
            key={o.value}
            id={`${idPrefix}-ct-${o.value}`}
            type="radio"
            name="contact_time"
            value={o.value}
            checked={profile.contact_time === o.value}
            onChange={() => onChange({ contact_time: o.value })}
            label={o.label}
          />
        ))}
      </ChoiceGroup>
    </div>
  );
}

function ReviewScreen({
  idPrefix,
  previous,
  changed,
  onToggle,
}: {
  idPrefix: string;
  previous: PreviousCheckin | null;
  changed: ReadonlySet<Question>;
  onToggle: (q: Question, on: boolean) => void;
}) {
  const t = useT();
  const summary = previousSummary(previous);
  return (
    <ChoiceGroup
      legend={
        <span className="sr-only">
          {t("graduate.onboarding.checkin.review.heading")}
        </span>
      }
    >
      <p className="-mt-2 mb-1 leading-relaxed text-muted-foreground">
        {t("graduate.onboarding.checkin.review.lead")}
      </p>
      {QUESTIONS.map((q) => (
        <Choice
          key={q}
          id={`${idPrefix}-review-${q}`}
          type="checkbox"
          name="changed"
          value={q}
          checked={changed.has(q)}
          onChange={(e) => onToggle(q, e.target.checked)}
          label={
            <>
              {t(REVIEW_LABEL[q])}
              <span className="ml-2 text-sm font-normal text-primary">
                {t("graduate.onboarding.checkin.review.changed")}
              </span>
            </>
          }
          description={`${t("graduate.onboarding.checkin.review.lastAnswer")}: ${summary[q] ?? t("graduate.onboarding.checkin.review.none")}`}
        />
      ))}
    </ChoiceGroup>
  );
}

function MoodScreen({
  idPrefix,
  mood,
  memo,
  onMood,
  onMemo,
  moodError,
  memoError,
}: {
  idPrefix: string;
  mood: number | null;
  memo: string;
  onMood: (v: number) => void;
  onMemo: (v: string) => void;
  moodError: string | null;
  memoError: string | null;
}) {
  const t = useT();
  const privacyId = `${idPrefix}-mood-privacy`;
  const scaleId = `${idPrefix}-mood-scale`;
  const moodErrorId = `${idPrefix}-mood-error`;
  const memoHintId = `${idPrefix}-memo-hint`;
  const memoErrorId = `${idPrefix}-memo-error`;
  return (
    <div className="flex flex-col gap-8">
      <p
        id={privacyId}
        className="-mt-3 flex items-center gap-2 rounded-lg bg-muted px-3 py-2 text-sm font-medium"
      >
        <Lock aria-hidden className="size-4 shrink-0 text-primary" />
        {t("graduate.onboarding.checkin.mood.privacy")}
      </p>
      <fieldset
        className="flex flex-col gap-3"
        aria-describedby={[privacyId, scaleId, moodError ? moodErrorId : null]
          .filter(Boolean)
          .join(" ")}
      >
        <legend className="sr-only">
          {t("graduate.onboarding.checkin.mood.question")}
        </legend>
        <p id={scaleId} className="text-sm text-muted-foreground">
          {t("graduate.onboarding.checkin.mood.scaleHint")}
        </p>
        <div className="grid grid-cols-5 gap-2">
          {[1, 2, 3, 4, 5].map((v) => (
            <label
              key={v}
              htmlFor={`${idPrefix}-mood-${v}`}
              className="flex min-h-14 cursor-pointer flex-col items-center justify-center rounded-lg border text-lg font-bold transition-colors hover:bg-muted has-[:checked]:border-primary has-[:checked]:bg-primary has-[:checked]:text-primary-foreground has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/50"
            >
              <input
                id={`${idPrefix}-mood-${v}`}
                type="radio"
                name="mood"
                value={v}
                checked={mood === v}
                onChange={() => onMood(v)}
                className="sr-only"
                aria-label={
                  v === 1
                    ? `${t("graduate.onboarding.checkin.mood.value", { value: v })} ${t("graduate.onboarding.checkin.mood.low")}`
                    : v === 5
                      ? `${t("graduate.onboarding.checkin.mood.value", { value: v })} ${t("graduate.onboarding.checkin.mood.high")}`
                      : t("graduate.onboarding.checkin.mood.value", {
                          value: v,
                        })
                }
              />
              <span aria-hidden>{v}</span>
            </label>
          ))}
        </div>
        <div
          aria-hidden
          className="flex justify-between text-sm text-muted-foreground"
        >
          <span>{t("graduate.onboarding.checkin.mood.low")}</span>
          <span>{t("graduate.onboarding.checkin.mood.high")}</span>
        </div>
        {moodError && (
          <p
            id={moodErrorId}
            className="text-sm font-medium text-destructive"
            role="alert"
          >
            {moodError}
          </p>
        )}
      </fieldset>
      <div className="flex flex-col gap-2">
        <label htmlFor={`${idPrefix}-memo`} className="text-base font-semibold">
          {t("graduate.onboarding.checkin.mood.memo")}
        </label>
        <p id={memoHintId} className="text-sm text-muted-foreground">
          {t("graduate.onboarding.checkin.mood.memoHint", {
            max: MEMO_MAX_LENGTH,
          })}
        </p>
        <Textarea
          id={`${idPrefix}-memo`}
          name="memo"
          value={memo}
          onChange={(e) => onMemo(e.target.value)}
          maxLength={MEMO_MAX_LENGTH}
          rows={4}
          aria-describedby={[memoHintId, memoError ? memoErrorId : null]
            .filter(Boolean)
            .join(" ")}
          aria-invalid={memoError ? true : undefined}
          className="min-h-28 text-base md:text-base"
        />
        <p className="text-right text-sm text-muted-foreground">
          {t("graduate.onboarding.checkin.mood.memoCount", {
            count: memo.length,
            max: MEMO_MAX_LENGTH,
          })}
        </p>
        {memoError && (
          <p
            id={memoErrorId}
            className="text-sm font-medium text-destructive"
            role="alert"
          >
            {memoError}
          </p>
        )}
      </div>
    </div>
  );
}
