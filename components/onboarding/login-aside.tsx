import { LinkMark } from "@/components/layout/brand";
import { getT } from "@/lib/i18n-server";

/** 로그인 화면의 왼쪽 안내 (PC에서만). 문구는 랜딩과 같은 것을 쓴다. */
export async function LoginAside() {
  const t = await getT();
  return (
    <aside className="hidden flex-col justify-between gap-16 rounded-3xl bg-secondary p-10 lg:flex">
      <LinkMark className="h-10 w-[4.375rem]" />
      <div className="flex flex-col gap-4">
        <p className="text-3xl leading-tight font-extrabold tracking-tight text-balance">
          {t("graduate.landing.title")}
        </p>
        <p className="max-w-sm leading-relaxed text-muted-foreground">
          {t("graduate.landing.privacyBody")}
        </p>
      </div>
    </aside>
  );
}
