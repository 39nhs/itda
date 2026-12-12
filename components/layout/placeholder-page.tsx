import { Badge } from "@/components/ui/badge";
import { t } from "@/lib/i18n";

/** 아직 만들지 않은 화면의 자리. 제목과 "준비 중"만 보여 준다. */
export function PlaceholderPage({ title }: { title: string }) {
  return (
    <section aria-labelledby="page-title" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <h1 id="page-title" className="text-2xl font-bold tracking-tight">
          {title}
        </h1>
        <Badge variant="secondary">{t("common.comingSoon")}</Badge>
      </div>
      <p className="text-muted-foreground">
        {t("common.comingSoonDescription")}
      </p>
    </section>
  );
}
