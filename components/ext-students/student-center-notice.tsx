/**
 * 재학생(예비 졸업생) 기간 마음 상태 도움 안내: 교내 학생상담센터를 먼저 보여 준다 (설계서 "재학생(4학년) 단계 연계").
 * 체크인 완료 화면(클라이언트)에서 쓴다.
 */
import { HeartHandshake, Phone } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useT } from "@/lib/i18n-client";

const telHref = (phone: string) => `tel:${phone.replace(/[^0-9+]/g, "")}`;

export function StudentCenterNotice({
  name,
  phone,
}: {
  name: string;
  phone: string | null;
}) {
  const t = useT();
  return (
    <section
      aria-labelledby="student-center-title"
      className="flex flex-col gap-3 rounded-xl border border-primary/30 bg-primary/5 p-5"
    >
      <h3
        id="student-center-title"
        className="flex items-center gap-2 font-semibold"
      >
        <HeartHandshake aria-hidden className="size-5 text-primary" />
        {t("graduate.students.center.title")}
      </h3>
      <p className="text-sm leading-relaxed">
        {t("graduate.students.center.body")}
      </p>
      <p className="text-sm font-medium">{name}</p>
      {phone ? (
        <Button asChild size="lg" className="h-12 text-base">
          <a href={telHref(phone)}>
            <Phone aria-hidden className="size-5" />
            {t("graduate.students.center.call", { phone })}
          </a>
        </Button>
      ) : (
        <p className="text-sm text-muted-foreground">
          {t("graduate.students.center.noPhone")}
        </p>
      )}
    </section>
  );
}
