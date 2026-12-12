"use client";

/** 설문·사후관리 입력 조각: 1~5 점수 고르기, 여러 개 고르는 칩. 터치 영역 44px 이상. */
import { ChoiceChip } from "@/components/support/choice-chip";
import { cn } from "@/lib/utils";

export function ScoreScale({
  name,
  value,
  onChange,
  labelledBy,
  describedBy,
  disabled,
  valueLabel,
}: {
  name: string;
  value: number | null;
  onChange: (v: number) => void;
  labelledBy: string;
  describedBy?: string;
  disabled?: boolean;
  valueLabel: (score: number) => string;
}) {
  return (
    <div
      role="radiogroup"
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      className="grid grid-cols-5 gap-2"
    >
      {[1, 2, 3, 4, 5].map((s) => (
        <ChoiceChip
          key={s}
          name={name}
          value={String(s)}
          checked={value === s}
          disabled={disabled}
          onChange={() => onChange(s)}
        >
          <span aria-hidden className="text-base">
            {s}
          </span>
          <span className="sr-only">{valueLabel(s)}</span>
        </ChoiceChip>
      ))}
    </div>
  );
}

export function CheckChip({
  checked,
  onChange,
  disabled,
  children,
  className,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <label
      className={cn(
        "flex min-h-11 cursor-pointer items-center justify-center rounded-lg border px-3 py-2 text-center text-sm transition-colors",
        "has-[:checked]:border-primary has-[:checked]:bg-primary/10 has-[:checked]:font-semibold has-[:checked]:text-primary",
        "has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/50",
        "has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50",
        className,
      )}
    >
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        className="sr-only"
      />
      {children}
    </label>
  );
}
