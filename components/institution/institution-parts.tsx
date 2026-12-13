import { getInstitution } from "@/lib/data/institution";
import { getT } from "@/lib/i18n-server";
import {
  careerCenterName,
  hasCareerContact,
  institutionName,
} from "@/lib/institution";

/**
 * 기관 설정(확장 X13 "다른 대학 적용")을 쓰는 졸업생 화면 조각. 값은 settings 'institution.profile' >
 * 환경변수 INSTITUTION_* (lib/data/institution.ts). cookies()를 읽으므로 <Suspense> 안에 둔다.
 */

/** 랜딩 맨 아래 운영 기관 한 줄. 학교 이름이 없으면 기본 문구("진로취업지원팀이 운영해요.") */
export async function InstitutionFooter({ className }: { className?: string }) {
  const [t, institution] = await Promise.all([getT(), getInstitution()]);
  const school = institutionName(institution, t.locale);
  const center = careerCenterName(institution, t.locale);
  return (
    <p className={className}>
      {school && center
        ? t("graduate.institution.footer", { school, center })
        : t("graduate.landing.footer")}
    </p>
  );
}

/** 도움말의 "문의할 곳" 카드: 진로취업 부서 전화·메일·운영 시간·누리집. 연락처가 하나도 없으면 그리지 않는다 */
export async function InstitutionContact() {
  const [t, institution] = await Promise.all([getT(), getInstitution()]);
  if (!hasCareerContact(institution)) return null;
  const c = institution.careerCenter;
  const center =
    careerCenterName(institution, t.locale) ||
    t("graduate.institution.contactFallbackCenter");
  const rows: { label: string; value: React.ReactNode }[] = [];
  if (c.phone)
    rows.push({
      label: t("graduate.institution.phone"),
      value: (
        <a
          href={`tel:${c.phone.replace(/[^\d+]/g, "")}`}
          className="underline-offset-4 hover:underline"
        >
          {c.phone}
        </a>
      ),
    });
  if (c.email)
    rows.push({
      label: t("graduate.institution.email"),
      value: (
        <a
          href={`mailto:${c.email}`}
          className="underline-offset-4 hover:underline"
        >
          {c.email}
        </a>
      ),
    });
  if (c.hours)
    rows.push({ label: t("graduate.institution.hours"), value: c.hours });
  if (c.url)
    rows.push({
      label: t("graduate.institution.website"),
      value: (
        <a
          href={c.url}
          target="_blank"
          rel="noopener noreferrer"
          className="break-all underline-offset-4 hover:underline"
        >
          {c.url}
        </a>
      ),
    });
  return (
    <section
      aria-labelledby="institution-contact"
      className="flex flex-col gap-3 rounded-xl p-4 ring-1 ring-foreground/10"
    >
      <h2 id="institution-contact" className="text-lg font-semibold">
        {t("graduate.institution.contactTitle")}
      </h2>
      <p className="text-sm text-muted-foreground">
        {t("graduate.institution.contactDescription", { center })}
      </p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        {rows.map((r) => (
          <div key={r.label} className="contents">
            <dt className="text-muted-foreground">{r.label}</dt>
            <dd>{r.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
