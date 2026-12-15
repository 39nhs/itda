"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { applyToProgramAction } from "@/lib/actions/programs";
import { KST_LABEL, formatKstShort, toKstParts } from "@/lib/datetime";
import { useT } from "@/lib/i18n-client";
import { activePenalties } from "@/lib/programs/applications";
import {
  candidateState,
  initialSelection,
  nextOpening,
  resultMessage,
  type CandidateContext,
} from "@/lib/programs/apply";
import { errorMessage, type ActionError } from "@/lib/programs/errors";
import {
  applicationStatusLabel,
  programTypeLabel,
  selectionTypeLabel,
} from "@/lib/programs/labels";
import type {
  ApplicationResult,
  MyApplication,
  PenaltyRow,
  ProgramCardData,
  ProgramRow,
} from "@/lib/programs/types";
import {
  competitionDisplay,
  competitionText,
  eligibilityReasonTexts,
  formatCountdown,
  phaseLabel,
} from "@/lib/programs/view";
import { useLiveProgramStats, useServerClock } from "./live";
import { NextRoundAlertButton } from "./next-round-button";

type RowResult =
  | { state: "pending" }
  | { state: "ok"; result: ApplicationResult }
  | { state: "error"; error: ActionError }
  | { state: "notSent" }
  | { state: "skipped" };

/** 신청 화면 시계 갱신 주기. 카운트다운을 초 단위로 보이므로 1초 (오픈 순간은 wakeAt으로 바로 깨운다) */
const APPLY_TICK_MS = 1000;

function formatClock(ms: number): string {
  const p = toKstParts(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(p.hour)}:${pad(p.minute)}:${pad(p.second)} ${KST_LABEL}`;
}

/**
 * 수강신청 화면.
 * - 서버 시각 기준 카운트다운. 오픈 전에는 보낼 수 있는 프로그램이 없어 버튼이 닫혀 있다.
 * - 고른 프로그램을 apply_to_program으로 차례로 보내고 결과를 바로 보여 준다.
 * - 연타 방지: 보내는 동안 버튼을 막고, 같은 요청이 다시 가도 서버가 같은 결과를 돌려준다(멱등).
 * - 연결이 끊기면 남은 것은 보내지 않고 "내 신청 현황에서 결과 확인"을 안내한다.
 */
export function ApplyBoard({
  cards,
  activeSelective,
  penalties,
  approvalStatus,
  serverNow,
  preselectId,
}: {
  cards: ProgramCardData[];
  activeSelective: { application: MyApplication; program: ProgramRow }[];
  penalties: PenaltyRow[];
  approvalStatus: string | null;
  serverNow: number;
  preselectId: string | null;
}) {
  const t = useT();
  const router = useRouter();
  const initialStats = useMemo(() => cards.map((c) => c.stats), [cards]);
  const stats = useLiveProgramStats(initialStats);

  const penaltyUntil = useMemo(() => {
    const active = activePenalties(penalties, serverNow);
    if (active.length === 0) return undefined;
    return active[0].until;
  }, [penalties, serverNow]);

  const [selected, setSelected] = useState<Set<string>>(() =>
    initialSelection(
      cards,
      { now: serverNow, penaltyUntil, approvalStatus },
      preselectId,
      t,
    ),
  );
  const [results, setResults] = useState<Record<string, RowResult>>({});
  const [progress, setProgress] = useState<{
    done: number;
    total: number;
  } | null>(null);
  const busyRef = useRef(false);
  const busy = progress != null;

  const opening = useMemo(
    () => nextOpening(cards, selected, serverNow),
    [cards, selected, serverNow],
  );
  const { now, synced } = useServerClock(serverNow, {
    tickMs: APPLY_TICK_MS,
    wakeAt: opening ? new Date(opening.opensAt).getTime() : null,
  });
  const ctx: CandidateContext = { now, penaltyUntil, approvalStatus };
  const live = cards.map((c) => ({
    ...c,
    stats: stats[c.program.id] ?? c.stats,
  }));
  const states = new Map(
    live.map((c) => [c.program.id, candidateState(c, ctx, t)]),
  );
  const currentOpening = nextOpening(cards, selected, now);

  const sendable = live
    .filter(
      (c) => selected.has(c.program.id) && states.get(c.program.id)?.sendable,
    )
    .filter((c) => results[c.program.id]?.state !== "ok")
    .map((c) => c.program.id);

  const toggle = (id: string, on: boolean) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  const submit = async () => {
    if (busyRef.current || sendable.length === 0) return;
    busyRef.current = true;
    const targets = [...sendable];
    const notYetOpen = [...selected].filter(
      (id) =>
        !targets.includes(id) &&
        states.get(id)?.selectable &&
        !states.get(id)?.sendable,
    );
    setProgress({ done: 0, total: targets.length });
    setResults((prev) => {
      const next = { ...prev };
      for (const id of targets) next[id] = { state: "pending" };
      for (const id of notYetOpen)
        if (next[id]?.state !== "ok") next[id] = { state: "skipped" };
      return next;
    });

    let disconnected = false;
    for (let i = 0; i < targets.length; i++) {
      const id = targets[i];
      let row: RowResult;
      if (disconnected) {
        row = { state: "notSent" };
      } else {
        try {
          const r = await applyToProgramAction(id);
          row = r.ok
            ? { state: "ok", result: r.data }
            : { state: "error", error: r.error };
          if (!r.ok && r.error.code === "network") disconnected = true;
        } catch {
          // 서버 액션 요청 자체가 끊김: 저장됐는지 알 수 없다
          row = { state: "error", error: { code: "network", detail: null } };
          disconnected = true;
        }
      }
      setResults((prev) => ({ ...prev, [id]: row }));
      setProgress({ done: i + 1, total: targets.length });
    }
    busyRef.current = false;
    setProgress(null);
    if (!disconnected) router.refresh();
  };

  const anyLimitExceeded = Object.values(results).some(
    (r) => r.state === "error" && r.error.code === "limit_exceeded",
  );
  const anyNetwork = Object.values(results).some(
    (r) =>
      (r.state === "error" && r.error.code === "network") ||
      r.state === "notSent",
  );
  const anyResult = Object.values(results).some(
    (r) => r.state !== "pending" && r.state !== "skipped",
  );

  if (cards.length === 0) {
    return (
      <div className="flex flex-col items-start gap-3 rounded-xl border border-dashed p-6">
        <p className="text-sm">{t("graduate.programs.apply.empty")}</p>
        <Link
          href="/programs"
          className="inline-flex h-11 items-center rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground outline-none hover:bg-primary/80 focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          {t("graduate.programs.apply.browse")}
        </Link>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      <section
        aria-labelledby="countdown-title"
        className="flex flex-col gap-1 rounded-2xl bg-ink p-5 text-white"
      >
        <p className="text-xs text-white/75 tabular-nums" aria-live="off">
          {synced
            ? t("graduate.programs.apply.serverClock", {
                time: formatClock(now),
              })
            : t("graduate.programs.apply.clockSyncing")}
        </p>
        <h2 id="countdown-title" className="text-sm font-medium">
          {t("graduate.programs.apply.countdownTitle")}
        </h2>
        {currentOpening ? (
          <>
            <p
              className="py-1 text-5xl font-extrabold tracking-tight tabular-nums"
              aria-live="off"
            >
              {formatCountdown(
                new Date(currentOpening.opensAt).getTime() - now,
                t,
              )}
            </p>
            <p className="text-sm">
              {t("graduate.programs.apply.countdownTarget", {
                title: currentOpening.title,
                at: formatKstShort(currentOpening.opensAt, t.locale),
              })}
            </p>
          </>
        ) : (
          <p className="text-base font-semibold">
            {t("graduate.programs.apply.allOpen")}
          </p>
        )}
      </section>

      <section
        aria-labelledby="wish-list-title"
        className="flex flex-col gap-3"
      >
        <h2 id="wish-list-title" className="text-lg font-semibold">
          {t("graduate.programs.apply.listTitle")}
        </h2>
        <ul className="flex flex-col gap-3">
          {live.map((c) => {
            const p = c.program;
            const s = states.get(p.id)!;
            const result = results[p.id];
            const checkboxId = `pick-${p.id}`;
            const done = result?.state === "ok";
            return (
              <li key={p.id} className="flex gap-3 rounded-xl border p-4">
                <input
                  id={checkboxId}
                  type="checkbox"
                  className="mt-1 size-5 shrink-0 accent-primary"
                  checked={selected.has(p.id) && s.selectable && !done}
                  disabled={!s.selectable || busy || done}
                  onChange={(e) => toggle(p.id, e.target.checked)}
                  aria-describedby={`${checkboxId}-state`}
                />
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <p className="text-xs text-muted-foreground">
                    {programTypeLabel(p.type)} ·{" "}
                    {selectionTypeLabel(p.selection_type)}
                  </p>
                  <label
                    htmlFor={checkboxId}
                    className="font-semibold"
                    title={t("graduate.programs.apply.selectLabel", {
                      title: p.title,
                    })}
                  >
                    {p.title}
                  </label>
                  <p className="text-sm">{phaseLabel(p, now, t)}</p>
                  <p className="text-sm font-medium tabular-nums">
                    {competitionText(competitionDisplay(p, c.stats, now), t)}
                  </p>
                  <div
                    id={`${checkboxId}-state`}
                    className="flex flex-col gap-1 text-sm"
                    aria-live="polite"
                  >
                    {result ? (
                      <RowResultView result={result} card={c} />
                    ) : s.message ? (
                      <p
                        className={
                          s.block === "applied"
                            ? "text-muted-foreground"
                            : "text-destructive"
                        }
                      >
                        {t(s.message.key, s.message.values)}
                      </p>
                    ) : null}
                  </div>
                  {s.block === "waitlist_closed" ||
                  (result?.state === "error" &&
                    result.error.code === "waitlist_full") ? (
                    <NextRoundAlertButton programId={p.id} />
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      </section>

      <div className="sticky bottom-[calc(4rem+env(safe-area-inset-bottom))] flex flex-col gap-2 rounded-xl border bg-background p-3 shadow-sm">
        <Button
          type="button"
          className="h-12 text-base"
          disabled={busy || sendable.length === 0}
          onClick={submit}
        >
          {progress
            ? t("graduate.programs.apply.submitting", {
                done: progress.done,
                total: progress.total,
              })
            : t("graduate.programs.apply.submit", { count: sendable.length })}
        </Button>
        <p className="text-center text-xs text-muted-foreground" role="status">
          {progress
            ? t("graduate.programs.apply.result.pending")
            : sendable.length > 0
              ? t("graduate.programs.apply.retryHint")
              : selected.size === 0
                ? t("graduate.programs.apply.noneSelected")
                : t("graduate.programs.apply.beforeOpenHint")}
        </p>
      </div>

      {anyLimitExceeded && activeSelective.length > 0 ? (
        <section
          aria-labelledby="current-selective-title"
          className="flex flex-col gap-2 rounded-xl border p-4"
        >
          <h2 id="current-selective-title" className="text-base font-semibold">
            {t("graduate.programs.apply.currentSelective")}
          </h2>
          <ul className="flex flex-col gap-1 text-sm">
            {activeSelective.map((i) => (
              <li key={i.application.id}>
                {i.program.title} ·{" "}
                {applicationStatusLabel(i.application.status, t)}
              </li>
            ))}
          </ul>
          <Link
            href="/applications"
            className="text-sm font-medium text-primary underline-offset-4 hover:underline"
          >
            {t("graduate.programs.apply.manageApplications")}
          </Link>
        </section>
      ) : null}

      {anyResult ? (
        <Link
          href="/applications"
          className="inline-flex h-11 items-center justify-center rounded-lg border border-border px-4 text-sm font-medium outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          {anyNetwork
            ? t("graduate.programs.errors.network")
            : t("graduate.programs.apply.goApplications")}
        </Link>
      ) : null}

      <p className="text-xs text-muted-foreground">
        {t("common.timezoneNote")}
      </p>
    </div>
  );
}

function RowResultView({
  result,
  card,
}: {
  result: RowResult;
  card: ProgramCardData;
}) {
  const t = useT();
  switch (result.state) {
    case "pending":
      return (
        <p className="text-muted-foreground">
          {t("graduate.programs.apply.result.pending")}
        </p>
      );
    case "skipped":
      return (
        <p className="text-muted-foreground">
          {t("graduate.programs.apply.skippedNotOpen")}
        </p>
      );
    case "notSent":
      return (
        <p className="text-destructive">
          {t("graduate.programs.apply.result.notSent")}
        </p>
      );
    case "ok": {
      const m = resultMessage(
        result.result.status,
        result.result.waitlist_no,
        t,
      );
      return <p className="font-semibold text-primary">{t(m.key, m.values)}</p>;
    }
    case "error":
      return (
        <>
          <p className="text-destructive">
            {errorMessage(
              result.error,
              {
                action: "apply",
                eligibilityReasons:
                  card.ineligibleReasons.length > 0
                    ? card.ineligibleReasons
                    : eligibilityReasonTexts(
                        result.error.detail?.split(",") ?? [],
                        card.program.eligibility,
                        t,
                      ),
              },
              t,
            )}
          </p>
          {result.error.code === "network" ? (
            <Link
              href="/applications"
              className="w-fit font-medium text-primary underline-offset-4 hover:underline"
            >
              {t("graduate.programs.apply.goApplications")}
            </Link>
          ) : null}
        </>
      );
  }
}
