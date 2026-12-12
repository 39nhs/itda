"use client";

/** 그룹 상세의 입력 조각: 가입, 출석, 가입 신청 처리, 휴면 답, 내 정보, 나가기. 모두 RPC 서버 액션을 부른다. */
import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";
import {
  ProfileFields,
  type ProfileValue,
} from "@/components/community/profile-fields";
import { FormMessage } from "@/components/support/form-message";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  checkInGroupAction,
  decideJoinAction,
  joinGroupAction,
  leaveGroupAction,
  updateProfileAction,
  voteGroupAction,
  type CommunityActionResult,
} from "@/lib/community/actions";
import { LIMITS, type GroupVisibility } from "@/lib/community";
import { t } from "@/lib/i18n";

type Msg = { ok: boolean; text: string } | null;

function useAction() {
  const [message, setMessage] = useState<Msg>(null);
  const [pending, startTransition] = useTransition();
  function run<T>(fn: () => Promise<CommunityActionResult<T>>) {
    setMessage(null);
    startTransition(async () => {
      const r = await fn();
      setMessage({ ok: r.ok, text: r.message });
    });
  }
  return { message, pending, run };
}

function Message({ message }: { message: Msg }) {
  if (!message) return null;
  return (
    <FormMessage tone={message.ok ? "success" : "error"}>
      {message.text}
    </FormMessage>
  );
}

export function JoinForm({
  groupId,
  visibility,
}: {
  groupId: string;
  visibility: GroupVisibility;
}) {
  const [profile, setProfile] = useState<ProfileValue>({
    nickname: "",
    showDept: false,
    showGradYear: false,
  });
  const { message, pending, run } = useAction();
  return (
    <div className="flex flex-col gap-3">
      <ProfileFields value={profile} onChange={setProfile} disabled={pending} />
      <Message message={message} />
      <Button
        type="button"
        className="h-12 text-base"
        disabled={pending}
        onClick={() => run(() => joinGroupAction(groupId, profile))}
      >
        {visibility === "public"
          ? t("graduate.community.groups.join.public")
          : t("graduate.community.groups.join.private")}
      </Button>
    </div>
  );
}

export function CheckInForm({
  groupId,
  attended,
  initialProgress,
}: {
  groupId: string;
  attended: boolean;
  initialProgress: string | null;
}) {
  const id = useId();
  const [progress, setProgress] = useState(initialProgress ?? "");
  const { message, pending, run } = useAction();
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        run(() => checkInGroupAction(groupId, progress));
      }}
    >
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-progress`} className="text-sm font-medium">
          {t("graduate.community.groups.checkin.label")}
        </label>
        <Input
          id={`${id}-progress`}
          value={progress}
          maxLength={LIMITS.progressMax}
          placeholder={t("graduate.community.groups.checkin.placeholder")}
          onChange={(e) => setProgress(e.target.value)}
          className="h-11"
        />
      </div>
      <Message message={message} />
      <Button type="submit" className="h-11" disabled={pending}>
        {attended
          ? t("graduate.community.groups.checkin.update")
          : t("graduate.community.groups.checkin.submit")}
      </Button>
    </form>
  );
}

export function PendingActions({
  groupId,
  graduateId,
}: {
  groupId: string;
  graduateId: string;
}) {
  const { message, pending, run } = useAction();
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          className="h-11"
          disabled={pending}
          onClick={() => run(() => decideJoinAction(groupId, graduateId, true))}
        >
          {t("graduate.community.groups.pending.approve")}
        </Button>
        <Button
          type="button"
          variant="outline"
          className="h-11"
          disabled={pending}
          onClick={() =>
            run(() => decideJoinAction(groupId, graduateId, false))
          }
        >
          {t("graduate.community.groups.pending.decline")}
        </Button>
      </div>
      <Message message={message} />
    </div>
  );
}

export function DormantVote({
  groupId,
  votes,
  members,
  myVote,
}: {
  groupId: string;
  votes: number;
  members: number;
  myVote: string | null;
}) {
  const id = useId();
  const { message, pending, run } = useAction();
  return (
    <section
      aria-labelledby={`${id}-title`}
      className="flex flex-col gap-3 rounded-xl border border-primary/30 bg-primary/5 p-4"
    >
      <h2 id={`${id}-title`} className="text-lg font-semibold">
        {t("graduate.community.groups.dormant.title")}
      </h2>
      <p className="text-sm leading-relaxed">
        {t("graduate.community.groups.dormant.body")}
      </p>
      <p className="text-sm text-muted-foreground">
        {t("graduate.community.groups.dormant.votes", { votes, members })}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          className="h-11"
          disabled={pending}
          onClick={() => run(() => voteGroupAction(groupId, "keep"))}
        >
          {t("graduate.community.groups.dormant.keep")}
        </Button>
        <Button
          type="button"
          variant="outline"
          className="h-11"
          disabled={pending || myVote === "disband"}
          aria-pressed={myVote === "disband"}
          onClick={() => run(() => voteGroupAction(groupId, "disband"))}
        >
          {t("graduate.community.groups.dormant.disband")}
        </Button>
      </div>
      <Message message={message} />
    </section>
  );
}

export function ProfileForm({
  groupId,
  initial,
}: {
  groupId: string;
  initial: ProfileValue;
}) {
  const [profile, setProfile] = useState<ProfileValue>(initial);
  const { message, pending, run } = useAction();
  return (
    <div className="flex flex-col gap-3">
      <ProfileFields value={profile} onChange={setProfile} disabled={pending} />
      <Message message={message} />
      <Button
        type="button"
        variant="outline"
        className="h-11 w-fit"
        disabled={pending}
        onClick={() => run(() => updateProfileAction(groupId, profile))}
      >
        {t("graduate.community.groups.profile.save")}
      </Button>
    </div>
  );
}

export function LeaveButton({
  groupId,
  pending: isPending,
}: {
  groupId: string;
  pending: boolean;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, startTransition] = useTransition();
  return (
    <div className="flex flex-col gap-2">
      {error ? <FormMessage tone="error">{error}</FormMessage> : null}
      <Button
        type="button"
        variant="ghost"
        className="h-11 w-fit text-muted-foreground"
        disabled={busy}
        onClick={() => {
          if (!window.confirm(t("graduate.community.groups.leave.confirm")))
            return;
          setError(null);
          startTransition(async () => {
            const r = await leaveGroupAction(groupId);
            if (r.ok) router.push("/groups");
            else setError(r.message);
          });
        }}
      >
        {isPending
          ? t("graduate.community.groups.leave.cancel")
          : t("graduate.community.groups.leave.button")}
      </Button>
    </div>
  );
}
