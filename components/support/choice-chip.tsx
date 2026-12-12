import { cn } from "@/lib/utils";

/**
 * 라디오 버튼을 큰 칩 모양으로 보여 준다 (터치 영역 44px 이상).
 * 실제 입력은 화면 읽기 프로그램과 키보드가 그대로 쓰는 `<input type="radio">`다.
 */
export function ChoiceChip({
  name,
  value,
  checked,
  disabled,
  onChange,
  children,
  className,
  describedBy,
}: {
  name: string;
  value: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (value: string) => void;
  children: React.ReactNode;
  className?: string;
  describedBy?: string;
}) {
  return (
    <label
      className={cn(
        "flex min-h-11 cursor-pointer flex-col items-center justify-center rounded-lg border px-3 py-2 text-center text-sm transition-colors",
        "has-[:checked]:border-primary has-[:checked]:bg-primary/10 has-[:checked]:font-semibold has-[:checked]:text-primary",
        "has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/50",
        "has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50",
        className,
      )}
    >
      <input
        type="radio"
        name={name}
        value={value}
        checked={checked}
        disabled={disabled}
        onChange={() => onChange(value)}
        aria-describedby={describedBy}
        className="sr-only"
      />
      {children}
    </label>
  );
}
