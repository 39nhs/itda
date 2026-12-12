/**
 * 공지 배너 (X14 "공지 배너"). 관리자가 기간을 정해 올린 공지를 화면 위에 보여 준다.
 * 졸업생은 졸업생 대상, 상담사·관리자는 직원 대상 공지만 받는다 (RPC active_notice_banners가 역할로 고른다).
 * 세션을 읽으므로 <Suspense> 안에 둔다. 읽지 못하면 아무것도 그리지 않는다.
 */
import { Info, AlertTriangle } from "lucide-react";
import { listActiveNotices } from "@/lib/data/ext-ops";
import { koT } from "@/lib/i18n";
import { getT } from "@/lib/i18n-server";
import { cn } from "@/lib/utils";

export async function NoticeBanners({
  audience,
  className,
}: {
  audience: "graduate" | "staff";
  className?: string;
}) {
  const notices = await listActiveNotices();
  if (notices.length === 0) return null;
  // 졸업생 화면만 요청 locale(확장 X13), 상담사 화면은 한국어 그대로
  const t = audience === "graduate" ? await getT() : koT;
  const label =
    audience === "graduate"
      ? t("graduate.extops.notice.label")
      : t("staff.extops.notices.bannerLabel");
  return (
    <section
      aria-label={label}
      className={cn("flex flex-col gap-2", className)}
    >
      {notices.map((n) => {
        const Icon = n.tone === "warning" ? AlertTriangle : Info;
        return (
          <p
            key={n.id}
            role={n.tone === "warning" ? "alert" : "status"}
            className={cn(
              "flex items-start gap-2 rounded-xl border px-4 py-3 text-sm leading-relaxed",
              n.tone === "warning"
                ? "border-destructive/40 bg-destructive/5"
                : "border-primary/30 bg-primary/5",
            )}
          >
            <Icon
              aria-hidden
              className={cn(
                "mt-0.5 size-4 shrink-0",
                n.tone === "warning" ? "text-destructive" : "text-primary",
              )}
            />
            <span className="whitespace-pre-line">{n.body}</span>
          </p>
        );
      })}
    </section>
  );
}
