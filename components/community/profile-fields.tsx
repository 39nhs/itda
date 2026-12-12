"use client";

/**
 * 그룹에서 보일 내 정보 (설계서 "표시 이름: 실명 대신 닉네임 선택 가능, 학과·졸업연도는 본인이 공개 여부 선택").
 * 기본은 실명, 학과·졸업연도 비공개(임의).
 */
import { useId } from "react";
import { checkboxClass } from "@/components/staff-ops/ui";
import { Input } from "@/components/ui/input";
import { LIMITS } from "@/lib/community";
import { t } from "@/lib/i18n";

export type ProfileValue = {
  nickname: string;
  showDept: boolean;
  showGradYear: boolean;
};

export function ProfileFields({
  value,
  onChange,
  disabled,
}: {
  value: ProfileValue;
  onChange: (v: ProfileValue) => void;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <fieldset className="flex flex-col gap-3 rounded-lg bg-muted/50 p-3">
      <legend className="text-sm font-semibold">
        {t("graduate.community.groups.profile.title")}
      </legend>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-nick`} className="text-sm font-medium">
          {t("graduate.community.groups.profile.nickname")}
        </label>
        <Input
          id={`${id}-nick`}
          value={value.nickname}
          maxLength={LIMITS.nicknameMax}
          disabled={disabled}
          aria-describedby={`${id}-nick-hint`}
          onChange={(e) => onChange({ ...value, nickname: e.target.value })}
          className="h-11 bg-background"
        />
        <p id={`${id}-nick-hint`} className="text-xs text-muted-foreground">
          {t("graduate.community.groups.profile.nicknameHint")}
        </p>
      </div>
      <label className="flex min-h-11 items-center gap-2 text-sm">
        <input
          type="checkbox"
          className={checkboxClass}
          checked={value.showDept}
          disabled={disabled}
          onChange={(e) => onChange({ ...value, showDept: e.target.checked })}
        />
        {t("graduate.community.groups.profile.showDept")}
      </label>
      <label className="flex min-h-11 items-center gap-2 text-sm">
        <input
          type="checkbox"
          className={checkboxClass}
          checked={value.showGradYear}
          disabled={disabled}
          onChange={(e) =>
            onChange({ ...value, showGradYear: e.target.checked })
          }
        />
        {t("graduate.community.groups.profile.showGradYear")}
      </label>
      <p className="text-xs text-muted-foreground">
        {t("graduate.community.groups.profile.hiddenNote")}
      </p>
    </fieldset>
  );
}
