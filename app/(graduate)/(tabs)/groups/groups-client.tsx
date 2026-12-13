"use client";

/**
 * 그룹 만들기 폼. 같은 요청을 두 번 보내도 그룹이 하나만 생기도록 폼을 열 때 요청 id를 하나 만든다.
 * 만들면 그룹 상세로 간다.
 */
import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";
import {
  ProfileFields,
  type ProfileValue,
} from "@/components/community/profile-fields";
import { FormMessage } from "@/components/support/form-message";
import { ChoiceChip } from "@/components/support/choice-chip";
import { nativeSelectClass } from "@/components/staff-ops/ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { createGroupAction } from "@/lib/community/actions";
import {
  GROUP_KINDS,
  GROUP_REGIONS,
  LIMITS,
  capacityOptions,
  type GroupKind,
  type GroupVisibility,
} from "@/lib/community";
import { JOB_CATEGORY } from "@/lib/codes";
import { t } from "@/lib/i18n";

export function CreateGroupForm({
  minSize,
  maxSize,
}: {
  minSize: number;
  maxSize: number;
}) {
  const id = useId();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [requestId] = useState(() => crypto.randomUUID());
  const [name, setName] = useState("");
  const [kind, setKind] = useState<GroupKind>("job_study");
  const [visibility, setVisibility] = useState<GroupVisibility>("public");
  const [capacity, setCapacity] = useState(minSize);
  const [jobTag, setJobTag] = useState("");
  const [region, setRegion] = useState("");
  const [description, setDescription] = useState("");
  const [messengerUrl, setMessengerUrl] = useState("");
  const [profile, setProfile] = useState<ProfileValue>({
    nickname: "",
    showDept: false,
    showGradYear: false,
  });
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  if (!open) {
    return (
      <Button
        type="button"
        variant="outline"
        className="h-11 w-fit"
        onClick={() => setOpen(true)}
      >
        {t("graduate.community.groups.create.open")}
      </Button>
    );
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    startTransition(async () => {
      const r = await createGroupAction({
        requestId,
        name,
        kind,
        visibility,
        capacity,
        jobTag,
        region: region as "" | (typeof GROUP_REGIONS)[number],
        description,
        messengerUrl,
        profile,
      });
      if (r.ok) router.push(`/groups/${r.data.id}`);
      else setError(r.message);
    });
  }

  return (
    <form
      onSubmit={submit}
      className="flex flex-col gap-4 rounded-xl border p-4"
    >
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-name`} className="text-sm font-medium">
          {t("graduate.community.groups.create.name")}
        </label>
        <Input
          id={`${id}-name`}
          required
          minLength={LIMITS.groupNameMin}
          maxLength={LIMITS.groupNameMax}
          value={name}
          placeholder={t("graduate.community.groups.create.namePlaceholder")}
          onChange={(e) => setName(e.target.value)}
          className="h-11"
        />
      </div>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1.5 text-sm font-medium">
          {t("graduate.community.groups.create.kind")}
        </legend>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {GROUP_KINDS.map((k) => (
            <ChoiceChip
              key={k}
              name={`${id}-kind`}
              value={k}
              checked={kind === k}
              disabled={pending}
              onChange={() => setKind(k)}
            >
              <span>{t(`graduate.community.kind.${k}`)}</span>
              <span className="text-xs font-normal text-muted-foreground">
                {t(`graduate.community.kindHint.${k}`)}
              </span>
            </ChoiceChip>
          ))}
        </div>
      </fieldset>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1.5 text-sm font-medium">
          {t("graduate.community.groups.create.visibility")}
        </legend>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {(["public", "private"] as const).map((v) => (
            <ChoiceChip
              key={v}
              name={`${id}-visibility`}
              value={v}
              checked={visibility === v}
              disabled={pending}
              onChange={() => setVisibility(v)}
            >
              {t(`graduate.community.groups.create.${v}`)}
            </ChoiceChip>
          ))}
        </div>
      </fieldset>

      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-capacity`} className="text-sm font-medium">
          {t("graduate.community.groups.create.capacity")}
        </label>
        <select
          id={`${id}-capacity`}
          value={capacity}
          onChange={(e) => setCapacity(Number(e.target.value))}
          aria-describedby={`${id}-capacity-hint`}
          className={`${nativeSelectClass} h-11 w-40`}
        >
          {capacityOptions({ min: minSize, max: maxSize }).map((n) => (
            <option key={n} value={n}>
              {t("graduate.community.groups.create.capacityOption", {
                count: n,
              })}
            </option>
          ))}
        </select>
        <p id={`${id}-capacity-hint`} className="text-xs text-muted-foreground">
          {t("graduate.community.groups.create.capacityHint")}
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-job`} className="text-sm font-medium">
            {t("graduate.community.groups.create.job")}
          </label>
          <select
            id={`${id}-job`}
            value={jobTag}
            onChange={(e) => setJobTag(e.target.value)}
            className={`${nativeSelectClass} h-11`}
          >
            <option value="">
              {t("graduate.community.groups.create.none")}
            </option>
            {JOB_CATEGORY.options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-region`} className="text-sm font-medium">
            {t("graduate.community.groups.create.region")}
          </label>
          <select
            id={`${id}-region`}
            value={region}
            onChange={(e) => setRegion(e.target.value)}
            className={`${nativeSelectClass} h-11`}
          >
            <option value="">
              {t("graduate.community.groups.create.none")}
            </option>
            {GROUP_REGIONS.map((r) => (
              <option key={r} value={r}>
                {t(`graduate.community.region.${r}`)}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-desc`} className="text-sm font-medium">
          {t("graduate.community.groups.create.description")}
        </label>
        <Textarea
          id={`${id}-desc`}
          value={description}
          maxLength={LIMITS.descriptionMax}
          placeholder={t(
            "graduate.community.groups.create.descriptionPlaceholder",
          )}
          onChange={(e) => setDescription(e.target.value)}
        />
      </div>

      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-url`} className="text-sm font-medium">
          {t("graduate.community.groups.create.messenger")}
        </label>
        <Input
          id={`${id}-url`}
          type="url"
          inputMode="url"
          value={messengerUrl}
          maxLength={LIMITS.messengerUrlMax}
          aria-describedby={`${id}-url-hint`}
          onChange={(e) => setMessengerUrl(e.target.value)}
          className="h-11"
        />
        <p id={`${id}-url-hint`} className="text-xs text-muted-foreground">
          {t("graduate.community.groups.create.messengerHint")}
        </p>
      </div>

      <ProfileFields value={profile} onChange={setProfile} disabled={pending} />

      {error ? <FormMessage tone="error">{error}</FormMessage> : null}
      <Button type="submit" className="h-12 text-base" disabled={pending}>
        {pending
          ? t("graduate.community.common.saving")
          : t("graduate.community.groups.create.submit")}
      </Button>
    </form>
  );
}
