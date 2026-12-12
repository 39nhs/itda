"use client";

import Link from "next/link";
import { useId, useState, useTransition } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  cancelApplicationAction,
  chooseBetweenAction,
  confirmSelectionAction,
} from "@/lib/actions/programs";
import {
  formatKstDate,
  formatKstDateTime,
  formatKstShort,
} from "@/lib/datetime";
import type { MessageKey, T as Translate } from "@/lib/i18n";
import { useT } from "@/lib/i18n-client";
import {
  GROUP_ORDER,
  activePenalties,
  applicationGroup,
  canCancel,
  cancelDeadline,
  confirmRemaining,
  findScheduleConflicts,
  isLateCancel,
  scoreItems,
  showsScore,
  similarPrograms,
  type ApplicationGroup,
  type ConflictPair,
  type WithProgram,
} from "@/lib/programs/applications";
import { errorMessage } from "@/lib/programs/errors";
import {
  applicationStatusLabel,
  programTypeLabel,
  selectionTypeLabel,
} from "@/lib/programs/labels";
import type {
  AppealRow,
  PenaltyRow,
  ProgramRow,
  PublicRules,
} from "@/lib/programs/types";
import { formatHoursMinutes } from "@/lib/programs/view";
import { AppealForm } from "./appeal-form";
import { useServerClock } from "./live";

/** 확정 남은 시간 갱신 주기 (분 단위 표시라 30초, 임의 값) */
const APPLICATIONS_TICK_MS = 30_000;

const GROUP_KEYS: Record<ApplicationGroup, MessageKey> = {
  action: "graduate.programs.applications.groups.action",
  confirmed: "graduate.programs.applications.groups.confirmed",
  waiting: "graduate.programs.applications.groups.waiting",
  submitted: "graduate.programs.applications.groups.submitted",
  past: "graduate.programs.applications.groups.past",
};

type OpenProgram = Pick<
  ProgramRow,
  "id" | "type" | "job_tags" | "series_id" | "status" | "apply_closes_at"
>;

async function run<R>(fn: () => Promise<R>, t: Translate): Promise<R | null> {
  try {
    return await fn();
  } catch {
    toast.error(errorMessage({ code: "network", detail: null }, {}, t));
    return null;
  }
}

/**
 * 내 신청 현황: 상태별 카드(확정이 필요해요·참여 확정·대기·접수 완료·지난 신청), 확정 버튼과 남은 시간,
 * 취소(늦은 취소 경고), 일정 겹침 선택, 본인 선발 점수 구성, 신청 제한과 이의 신청.
 */
export function ApplicationsBoard({
  items,
  penalties,
  appeals,
  openPrograms,
  rules,
  serverNow,
  userId,
}: {
  items: WithProgram[];
  penalties: PenaltyRow[];
  appeals: AppealRow[];
  openPrograms: OpenProgram[];
  rules: PublicRules;
  serverNow: number;
  userId: string;
}) {
  const t = useT();
  const { now } = useServerClock(serverNow, {
    tickMs: APPLICATIONS_TICK_MS,
    sync: false,
  });
  const conflicts = findScheduleConflicts(items);
  const inConflict = new Set(conflicts.map((c) => c.other.application.id));
  const active = activePenalties(penalties, now);
  const appliedIds = new Set(items.map((i) => i.program.id));

  const grouped = new Map<ApplicationGroup, WithProgram[]>();
  for (const i of items) {
    const g = applicationGroup(i.application.status);
    grouped.set(g, [...(grouped.get(g) ?? []), i]);
  }

  return (
    <div className="flex flex-col gap-6">
      {active.map((p) => (
        <PenaltyCard
          key={p.id}
          penalty={p}
          appeal={appeals.find((a) => a.penalty_id === p.id) ?? null}
          userId={userId}
        />
      ))}

      {conflicts.length > 0 ? (
        <section
          aria-labelledby="conflict-title"
          className="flex flex-col gap-3"
        >
          <h2 id="conflict-title" className="text-lg font-semibold">
            {t("graduate.programs.applications.groups.conflict")}
          </h2>
          {conflicts.map((c) => (
            <ConflictCard
              key={`${c.confirmed.application.id}:${c.other.application.id}`}
              pair={c}
            />
          ))}
        </section>
      ) : null}

      {items.length === 0 ? (
        <div className="flex flex-col items-start gap-3 rounded-xl border border-dashed p-6">
          <p className="text-sm">{t("graduate.programs.applications.empty")}</p>
          <Link
            href="/programs"
            className="inline-flex h-11 items-center rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground outline-none hover:bg-primary/80 focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            {t("graduate.programs.applications.browse")}
          </Link>
        </div>
      ) : null}

      {GROUP_ORDER.map((g) => {
        const list = grouped.get(g);
        if (!list || list.length === 0) return null;
        const headingId = `group-${g}`;
        return (
          <section
            key={g}
            aria-labelledby={headingId}
            className="flex flex-col gap-3"
          >
            <h2 id={headingId} className="text-lg font-semibold">
              {t(GROUP_KEYS[g])}{" "}
              <span className="text-muted-foreground">{list.length}</span>
            </h2>
            <ul className="flex flex-col gap-3">
              {list.map((i) => (
                <li key={i.application.id}>
                  <ApplicationCard
                    item={i}
                    now={now}
                    rules={rules}
                    inConflict={inConflict.has(i.application.id)}
                    similarCount={
                      i.application.status === "rejected"
                        ? similarPrograms(
                            i.program,
                            openPrograms,
                            appliedIds,
                            now,
                          ).length
                        : 0
                    }
                  />
                </li>
              ))}
            </ul>
          </section>
        );
      })}
      <p className="text-xs text-muted-foreground">
        {t("common.timezoneNote")}
      </p>
    </div>
  );
}

function ApplicationCard({
  item,
  now,
  rules,
  inConflict,
  similarCount,
}: {
  item: WithProgram;
  now: number;
  rules: PublicRules;
  inConflict: boolean;
  similarCount: number;
}) {
  const t = useT();
  const titleId = useId();
  const { application: app, program } = item;
  const [pending, startTransition] = useTransition();
  const A = "graduate.programs.applications";

  const confirm = () =>
    startTransition(async () => {
      const r = await run(() => confirmSelectionAction(app.id), t);
      if (!r) return;
      if (r.ok) toast.success(t(`${A}.confirmedToast`));
      else toast.error(errorMessage(r.error, { action: "confirm" }, t));
    });

  const left = confirmRemaining(app, now);

  return (
    <article
      aria-labelledby={titleId}
      className="flex flex-col gap-3 rounded-xl border p-4"
    >
      <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
        <span>{programTypeLabel(program.type)}</span>
        <span aria-hidden>·</span>
        <span>{selectionTypeLabel(program.selection_type)}</span>
        <Badge variant={app.status === "selected" ? "default" : "secondary"}>
          {applicationStatusLabel(app.status, t)}
        </Badge>
      </div>
      <h3 id={titleId} className="text-base leading-snug font-semibold">
        <Link
          href={`/programs/${program.id}`}
          className="rounded-sm outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          {program.title}
        </Link>
      </h3>
      <ul className="flex flex-col gap-0.5 text-sm text-muted-foreground">
        <li>
          {t(`${A}.appliedAt`, {
            at: formatKstShort(app.applied_at, t.locale),
          })}
        </li>
        {program.starts_at ? (
          <li>
            {t(`${A}.period`, {
              start: formatKstDate(program.starts_at, t.locale),
              end: formatKstDate(
                program.ends_at ?? program.starts_at,
                t.locale,
              ),
            })}
          </li>
        ) : null}
      </ul>

      <StatusBody
        item={item}
        left={left}
        similarCount={similarCount}
        inConflict={inConflict}
      />

      {showsScore(app, program) && app.score_detail ? (
        <ScoreDetailView detail={app.score_detail} />
      ) : null}

      <div className="flex flex-wrap gap-2">
        {app.status === "selected" &&
        !inConflict &&
        (left == null || left > 0) ? (
          <Button
            type="button"
            className="h-11 px-4"
            disabled={pending}
            onClick={confirm}
          >
            {t(`${A}.confirm`)}
          </Button>
        ) : null}
        {canCancel(app, program, now) ? (
          <CancelButton item={item} now={now} rules={rules} />
        ) : null}
      </div>
    </article>
  );
}

function StatusBody({
  item,
  left,
  similarCount,
  inConflict,
}: {
  item: WithProgram;
  left: number | null;
  similarCount: number;
  inConflict: boolean;
}) {
  const t = useT();
  const { application: app, program } = item;
  const A = "graduate.programs.applications";
  switch (app.status) {
    case "selected":
      return (
        <div className="flex flex-col gap-0.5 text-sm">
          {app.confirm_due_at ? (
            <p className="font-medium">
              {t(`${A}.confirmDue`, {
                at: formatKstDateTime(app.confirm_due_at, t.locale),
              })}
              {left != null
                ? ` · ${t(`${A}.confirmLeft`, { left: formatHoursMinutes(left, t) })}`
                : null}
            </p>
          ) : null}
          {inConflict ? (
            <p className="text-destructive">
              {t("graduate.programs.errors.scheduleConflict")}
            </p>
          ) : null}
        </div>
      );
    case "waitlisted":
      return (
        <div className="flex flex-col gap-0.5 text-sm">
          {app.waitlist_no != null ? (
            <p className="text-base font-semibold">
              {t(`${A}.waitlistNo`, { n: app.waitlist_no })}
            </p>
          ) : null}
          <p className="text-muted-foreground">{t(`${A}.waitlistHint`)}</p>
        </div>
      );
    case "submitted":
      return (
        <p className="text-sm text-muted-foreground">
          {t(`${A}.submittedHint`)}
        </p>
      );
    case "confirmed":
      return (
        <p className="text-sm text-muted-foreground">
          {t(`${A}.confirmedHint`)}
        </p>
      );
    case "rejected":
      return (
        <div className="flex flex-col gap-1 text-sm">
          <p>
            {similarCount > 0
              ? t(`${A}.rejected`, { count: similarCount })
              : t(`${A}.rejectedNone`)}
          </p>
          {similarCount > 0 ? (
            <Link
              href={`/programs?type=${encodeURIComponent(program.type)}`}
              className="w-fit font-medium text-primary underline-offset-4 hover:underline"
            >
              {t(`${A}.similarLink`)}
            </Link>
          ) : null}
        </div>
      );
    case "op_cancelled":
      return <p className="text-sm">{t(`${A}.opCancelled`)}</p>;
    case "company_cancelled":
      return (
        <p className="text-sm">
          {t("graduate.exceptions.applications.companyCancelled")}
        </p>
      );
    case "forfeited":
      return <p className="text-sm">{t(`${A}.forfeited`)}</p>;
    case "cancelled":
      return (
        <p className="text-sm">
          {app.late_cancel ? t(`${A}.lateCancelled`) : t(`${A}.cancelledHint`)}
        </p>
      );
    case "completed":
      return <p className="text-sm">{t(`${A}.completed`)}</p>;
    case "no_show":
      return <p className="text-sm">{t(`${A}.noShow`)}</p>;
    default:
      return null;
  }
}

function CancelButton({
  item,
  now,
  rules,
}: {
  item: WithProgram;
  now: number;
  rules: PublicRules;
}) {
  const t = useT();
  const { application: app, program } = item;
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const A = "graduate.programs.applications";
  const late = isLateCancel(app, program, now, rules.cancelDeadlineDays);
  const deadline = cancelDeadline(program, rules.cancelDeadlineDays);
  const isForfeit = app.status === "selected";

  const onConfirm = () =>
    startTransition(async () => {
      const r = await run(() => cancelApplicationAction(app.id), t);
      if (!r) return;
      if (r.ok) {
        setOpen(false);
        toast.success(
          r.data.penalized
            ? t(`${A}.cancelledPenalized`)
            : r.data.reapply_allowed
              ? t(`${A}.cancelledReapply`)
              : t(`${A}.cancelledToast`),
        );
      } else {
        toast.error(errorMessage(r.error, { action: "cancel" }, t));
      }
    });

  return (
    <Dialog open={open} onOpenChange={(o) => !pending && setOpen(o)}>
      <Button
        type="button"
        variant="outline"
        className="h-11 px-4"
        onClick={() => setOpen(true)}
      >
        {isForfeit ? t(`${A}.forfeit`) : t(`${A}.cancel`)}
      </Button>
      <DialogContent showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>
            {t(`${A}.cancelTitle`, { title: program.title })}
          </DialogTitle>
          <DialogDescription>{t(`${A}.cancelBody`)}</DialogDescription>
        </DialogHeader>
        {late && deadline != null ? (
          <div
            role="alert"
            className="flex flex-col gap-1 rounded-lg bg-destructive/10 p-3 text-destructive"
          >
            <p>
              {t(`${A}.cancelLateWarning`, {
                deadline: formatKstShort(deadline, t.locale),
              })}
            </p>
            {rules.lateCancelLimit != null ? (
              <p>
                {t(`${A}.cancelLateLimit`, { limit: rules.lateCancelLimit })}
              </p>
            ) : null}
          </div>
        ) : deadline != null &&
          late === false &&
          (app.status === "confirmed" || app.status === "selected") ? (
          <p className="text-muted-foreground">
            {t(`${A}.cancelDeadlineInfo`, {
              deadline: formatKstShort(deadline, t.locale),
            })}
          </p>
        ) : null}
        <DialogFooter>
          <DialogClose asChild>
            <Button
              type="button"
              variant="outline"
              className="h-11"
              disabled={pending}
            >
              {t(`${A}.keep`)}
            </Button>
          </DialogClose>
          <Button
            type="button"
            variant="destructive"
            className="h-11"
            disabled={pending}
            onClick={onConfirm}
          >
            {t(`${A}.cancelConfirm`)}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ConflictCard({ pair }: { pair: ConflictPair }) {
  const t = useT();
  const [pending, startTransition] = useTransition();
  const A = "graduate.programs.applications";
  const a = pair.confirmed;
  const b = pair.other;

  const choose = (keep: WithProgram, drop: WithProgram) =>
    startTransition(async () => {
      const r = await run(
        () => chooseBetweenAction(keep.application.id, drop.application.id),
        t,
      );
      if (!r) return;
      if (r.ok) toast.success(t(`${A}.chosenToast`));
      else toast.error(errorMessage(r.error, { action: "choose" }, t));
    });

  return (
    <div className="flex flex-col gap-3 rounded-xl border border-primary/40 bg-primary/5 p-4">
      <p className="text-sm">
        {t(`${A}.conflictBody`, { a: a.program.title, b: b.program.title })}
      </p>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Button
          type="button"
          variant="outline"
          className="h-11 whitespace-normal"
          disabled={pending}
          onClick={() => choose(a, b)}
        >
          {t(`${A}.conflictKeep`, { title: a.program.title })}
        </Button>
        <Button
          type="button"
          variant="outline"
          className="h-11 whitespace-normal"
          disabled={pending}
          onClick={() => choose(b, a)}
        >
          {t(`${A}.conflictKeep`, { title: b.program.title })}
        </Button>
      </div>
    </div>
  );
}

function ScoreDetailView({
  detail,
}: {
  detail: NonNullable<WithProgram["application"]["score_detail"]>;
}) {
  const t = useT();
  const A = "graduate.programs.applications";
  return (
    <section className="flex flex-col gap-2 rounded-lg bg-muted p-3">
      <h4 className="text-sm font-semibold">{t(`${A}.scoreTitle`)}</h4>
      <table className="w-full text-sm">
        <caption className="sr-only">{t(`${A}.scoreTitle`)}</caption>
        <tbody>
          {scoreItems(detail).map((row) => (
            <tr key={row.key}>
              <th scope="row" className="py-0.5 text-left font-normal">
                {t(row.key)}
              </th>
              <td className="py-0.5 text-right tabular-nums">
                {t(`${A}.scorePoints`, { points: row.points })}
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="border-t">
            <th scope="row" className="pt-1 text-left">
              {t(`${A}.scoreTotal`, { total: detail.total })}
            </th>
            <td />
          </tr>
        </tfoot>
      </table>
      <p className="text-xs text-muted-foreground">{t(`${A}.scorePrivacy`)}</p>
    </section>
  );
}

function PenaltyCard({
  penalty,
  appeal,
  userId,
}: {
  penalty: PenaltyRow;
  appeal: AppealRow | null;
  userId: string;
}) {
  const t = useT();
  const A = "graduate.programs.applications";
  const reasonKey: MessageKey =
    penalty.reason === "no_show"
      ? `${A}.penaltyReason.no_show`
      : penalty.reason === "late_cancel"
        ? `${A}.penaltyReason.late_cancel`
        : `${A}.penaltyReason.other`;
  return (
    <section
      aria-labelledby={`penalty-${penalty.id}`}
      className="flex flex-col gap-2 rounded-xl border border-destructive/40 p-4"
    >
      <h2 id={`penalty-${penalty.id}`} className="text-base font-semibold">
        {t(`${A}.penaltyTitle`)}
      </h2>
      <p className="text-sm">
        {penalty.until
          ? t(`${A}.penaltyBody`, {
              until: formatKstShort(penalty.until, t.locale),
            })
          : t(`${A}.penaltyBodyNoDate`)}
      </p>
      <p className="text-sm text-muted-foreground">{t(reasonKey)}</p>
      {appeal ? (
        <div className="flex flex-col gap-1 text-sm" role="status">
          <p className="font-medium">
            {t(`${A}.appealStatus.${appeal.status}`)}
          </p>
          {appeal.answer_reason ? (
            <p>{t(`${A}.appealAnswer`, { answer: appeal.answer_reason })}</p>
          ) : null}
        </div>
      ) : penalty.reason === "no_show" ? (
        <details className="group rounded-lg border p-3">
          <summary className="flex h-11 cursor-pointer items-center text-sm font-medium text-primary outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
            {t(`${A}.appeal`)}
          </summary>
          <div className="pt-2">
            <h3 className="sr-only">{t(`${A}.appealTitle`)}</h3>
            <AppealForm penaltyId={penalty.id} userId={userId} />
          </div>
        </details>
      ) : null}
    </section>
  );
}
