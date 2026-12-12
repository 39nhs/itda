import { cn } from "@/lib/utils";

/** 서버 액션 결과 안내. 성공은 status(조용히 읽음), 실패는 alert(바로 읽음). */
export function FormMessage({
  tone,
  children,
  className,
}: {
  tone: "success" | "error" | "info";
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <p
      role={tone === "error" ? "alert" : "status"}
      className={cn(
        "rounded-lg p-3 text-sm",
        tone === "error" && "border border-destructive/30 bg-destructive/5",
        tone === "success" && "border border-primary/30 bg-primary/5",
        tone === "info" && "bg-muted",
        className,
      )}
    >
      {children}
    </p>
  );
}
