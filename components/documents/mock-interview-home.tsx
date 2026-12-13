import Link from "next/link";
import { MessagesSquare } from "lucide-react";
import { Button } from "@/components/ui/button";
import { t } from "@/lib/i18n";

/**
 * 홈의 모의면접 버튼 (확장 X6, 설계서 "면접이 잡힌 졸업생(상태: 면접 중)에게는 홈 화면에서 모의면접 버튼을 먼저 보여 준다").
 * 홈 맨 위(체크인 카드 앞)에 둔다.
 */
export function MockInterviewHomeCard() {
  return (
    <section
      aria-labelledby="home-mock-interview"
      className="flex flex-col gap-3 rounded-xl border border-primary/30 bg-primary/5 p-4"
    >
      <h2
        id="home-mock-interview"
        className="flex items-center gap-2 text-lg font-bold tracking-tight"
      >
        <MessagesSquare aria-hidden className="size-5 text-primary" />
        {t("graduate.documents.home.title")}
      </h2>
      <p className="text-sm leading-relaxed">
        {t("graduate.documents.home.body")}
      </p>
      <Button asChild size="lg" className="h-12 text-base">
        <Link href="/interview">{t("graduate.documents.home.button")}</Link>
      </Button>
    </section>
  );
}
