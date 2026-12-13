"use client";

/**
 * 이번 주 할 일 (설계서 "동기부여 장치 > 주간 목표").
 * - WeeklyGoalPicker: 체크인 끝과 내 진행 화면에서 1~3개 고르기. initial이 없으면 열릴 때 서버에서 읽는다.
 * - GoalCheck: 다음 주 첫 접속 때(홈) 지난주 할 일 완료 체크. 못 한 것이 있어도 탓하지 않는 문구.
 */
import { CircleCheck, ListTodo } from "lucide-react";
import { useEffect, useId, useState, useTransition } from "react";
import { FormMessage } from "@/components/support/form-message";
import { CheckChip } from "@/components/surveys/parts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  checkWeeklyGoalsAction,
  loadWeeklyGoalsAction,
  setWeeklyGoalsAction,
} from "@/lib/community/actions";
import {
  GOAL_CODES,
  LIMITS,
  isGoalPresetCode,
  type GoalWeek,
} from "@/lib/community";
import { t } from "@/lib/i18n";

export function goalLabel(g: { code: string; custom_text: string | null }) {
  if (g.code === "custom") return g.custom_text ?? "";
  return isGoalPresetCode(g.code)
    ? t(`graduate.community.goals.code.${g.code}`)
    : g.code;
}

export function WeeklyGoalPicker({
  initial,
}: {
  initial?: { current: GoalWeek | null; max: number };
}) {
  const [loaded, setLoaded] = useState(initial ?? null);

  useEffect(() => {
    if (initial) return;
    let alive = true;
    loadWeeklyGoalsAction().then(
      (r) => {
        if (alive && r) setLoaded(r);
      },
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [initial]);

  if (!loaded) return null;
  return <PickerForm current={loaded.current} max={loaded.max} />;
}

function PickerForm({
  current,
  max,
}: {
  current: GoalWeek | null;
  max: number;
}) {
  const id = useId();
  const locked = current?.checked_at != null;
  const [editing, setEditing] = useState(current === null);
  const [codes, setCodes] = useState<string[]>(
    () =>
      current?.goals.filter((g) => g.code !== "custom").map((g) => g.code) ??
      [],
  );
  const [custom, setCustom] = useState(
    () => current?.goals.find((g) => g.code === "custom")?.custom_text ?? "",
  );
  const [saved, setSaved] = useState<GoalWeek | null>(current);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(
    null,
  );
  const [pending, startTransition] = useTransition();
  const count = codes.length + (custom.trim() !== "" ? 1 : 0);

  function toggle(code: string, on: boolean) {
    setCodes((cs) =>
      on
        ? cs.includes(code)
          ? cs
          : [...cs, code]
        : cs.filter((c) => c !== code),
    );
  }

  function save() {
    setMessage(null);
    startTransition(async () => {
      const r = await setWeeklyGoalsAction({ codes, custom, max });
      setMessage({ ok: r.ok, text: r.message });
      if (r.ok) {
        setSaved(r.data);
        setEditing(false);
      }
    });
  }

  return (
    <section
      aria-labelledby={`${id}-title`}
      className="flex flex-col gap-3 rounded-xl border p-5"
    >
      <h3 id={`${id}-title`} className="flex items-center gap-2 font-semibold">
        <ListTodo aria-hidden className="size-5 text-primary" />
        {t("graduate.community.goals.title")}
      </h3>
      {!editing && saved ? (
        <>
          <p className="text-sm text-muted-foreground">
            {t("graduate.community.goals.current")}
          </p>
          <ul className="flex flex-col gap-1.5">
            {saved.goals.map((g) => (
              <li key={g.code} className="flex items-center gap-2 text-sm">
                <CircleCheck
                  aria-hidden
                  className={
                    g.done
                      ? "size-4 text-primary"
                      : "size-4 text-muted-foreground"
                  }
                />
                {goalLabel(g)}
                {g.done ? (
                  <span className="text-xs text-primary">
                    {t("graduate.community.goals.doneMark")}
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
          {message?.ok ? (
            <FormMessage tone="success">{message.text}</FormMessage>
          ) : null}
          {!locked ? (
            <Button
              type="button"
              variant="outline"
              className="h-11 w-fit"
              onClick={() => {
                setMessage(null);
                setEditing(true);
              }}
            >
              {t("graduate.community.goals.change")}
            </Button>
          ) : null}
        </>
      ) : (
        <>
          <p id={`${id}-body`} className="text-sm leading-relaxed">
            {t("graduate.community.goals.body", { max })}
          </p>
          <div
            role="group"
            aria-labelledby={`${id}-body`}
            className="grid grid-cols-1 gap-2 sm:grid-cols-2"
          >
            {GOAL_CODES.map((code) => (
              <CheckChip
                key={code}
                checked={codes.includes(code)}
                disabled={pending || (!codes.includes(code) && count >= max)}
                onChange={(on) => toggle(code, on)}
              >
                {t(`graduate.community.goals.code.${code}`)}
              </CheckChip>
            ))}
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${id}-custom`} className="text-sm font-medium">
              {t("graduate.community.goals.custom")}
            </label>
            <Input
              id={`${id}-custom`}
              value={custom}
              maxLength={LIMITS.customGoalMax}
              disabled={
                pending || (custom.trim() === "" && codes.length >= max)
              }
              placeholder={t("graduate.community.goals.customPlaceholder")}
              onChange={(e) => setCustom(e.target.value)}
              className="h-11"
            />
          </div>
          <p className="text-sm text-muted-foreground" aria-live="polite">
            {t("graduate.community.goals.chosen", { count, max })}
          </p>
          {message && !message.ok ? (
            <FormMessage tone="error">{message.text}</FormMessage>
          ) : null}
          <Button
            type="button"
            className="h-11"
            disabled={pending || count < 1 || count > max}
            onClick={save}
          >
            {pending
              ? t("graduate.community.common.saving")
              : t("graduate.community.goals.save")}
          </Button>
        </>
      )}
    </section>
  );
}

export function GoalCheck({ week }: { week: GoalWeek }) {
  const id = useId();
  const [done, setDone] = useState<string[]>(() =>
    week.goals.filter((g) => g.done).map((g) => g.code),
  );
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(
    null,
  );
  const [pending, startTransition] = useTransition();

  function submit() {
    setMessage(null);
    startTransition(async () => {
      const r = await checkWeeklyGoalsAction({
        weekStart: week.week_start,
        done,
      });
      setMessage({ ok: r.ok, text: r.message });
    });
  }

  if (message?.ok) {
    return <FormMessage tone="success">{message.text}</FormMessage>;
  }
  return (
    <div className="flex flex-col gap-3">
      <p id={`${id}-title`} className="font-semibold">
        {t("graduate.community.goals.check.title")}
      </p>
      <p
        id={`${id}-body`}
        className="text-sm leading-relaxed text-muted-foreground"
      >
        {t("graduate.community.goals.check.body")}
      </p>
      <div
        role="group"
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-body`}
        className="grid grid-cols-1 gap-2"
      >
        {week.goals.map((g) => (
          <CheckChip
            key={g.code}
            checked={done.includes(g.code)}
            disabled={pending}
            onChange={(on) =>
              setDone((ds) =>
                on ? [...ds, g.code] : ds.filter((c) => c !== g.code),
              )
            }
          >
            {goalLabel(g)}
          </CheckChip>
        ))}
      </div>
      {message && !message.ok ? (
        <FormMessage tone="error">{message.text}</FormMessage>
      ) : null}
      <Button
        type="button"
        className="h-11"
        disabled={pending}
        onClick={submit}
      >
        {t("graduate.community.goals.check.submit")}
      </Button>
    </div>
  );
}
