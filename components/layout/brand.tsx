import { cn } from "@/lib/utils";

/** 이어짐 표시: 파란 점(졸업생)과 초록 점(학교)을 한 줄로 잇는다. 장식이라 읽지 않는다. */
export function LinkMark({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 28 16"
      fill="none"
      className={cn("h-4 w-7 shrink-0", className)}
    >
      <path
        d="M5 11C9 11 10 5 14 5s5 6 9 6"
        stroke="var(--thread)"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
      <circle cx="4.5" cy="11" r="3.5" fill="var(--primary)" />
      <circle cx="23.5" cy="11" r="3.5" fill="var(--thread)" />
    </svg>
  );
}

/** 서비스 이름. 머리 막대와 사이드바에서 같이 쓴다. */
export function Brand({
  name,
  className,
}: {
  name: string;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 text-lg font-extrabold tracking-tight text-foreground",
        className,
      )}
    >
      <LinkMark />
      {name}
    </span>
  );
}
