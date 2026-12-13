/**
 * 문서 보기 조각 (서버·클라이언트 공용, 상태 없음).
 * - ParagraphList: 문단과 그 아래 첨삭 코멘트 (졸업생 회신 보기, 상담사 첨삭 화면)
 * - ResumeSheet: 이력서 한 장 (인쇄·PDF 저장용, 상담사 사본 보기)
 */
import { JOB_CATEGORY } from "@/lib/codes";
import type { Paragraph, ResumeContent } from "@/lib/documents";
import { paragraphLabel } from "@/lib/documents/labels";
import { t } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export function ParagraphList({
  paragraphs,
  comments,
  audience = "graduate",
}: {
  paragraphs: Paragraph[];
  comments?: Map<number, string[]>;
  audience?: "graduate" | "staff";
}) {
  if (paragraphs.length === 0)
    return (
      <p className="text-sm text-muted-foreground">
        {t("graduate.documents.common.emptyDocument")}
      </p>
    );
  return (
    <ol className="flex flex-col gap-3">
      {paragraphs.map((p, i) => {
        const notes = comments?.get(i) ?? [];
        return (
          <li key={i} className="flex flex-col gap-1.5 rounded-lg border p-3">
            <span className="text-xs font-medium text-muted-foreground">
              {paragraphLabel(p)}
            </span>
            <p className="text-sm leading-relaxed whitespace-pre-wrap">
              {p.text}
            </p>
            {notes.map((note, j) => (
              <p
                key={j}
                className="rounded-md border-l-4 border-primary bg-primary/5 px-3 py-2 text-sm whitespace-pre-wrap"
              >
                <span className="sr-only">
                  {audience === "staff"
                    ? t("staff.documents.detail.commentLabel")
                    : t("graduate.documents.review.commentLabel")}
                </span>
                {note}
              </p>
            ))}
          </li>
        );
      })}
    </ol>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  if (!value.trim()) return null;
  return (
    <div className="grid grid-cols-[6rem_1fr] gap-2 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="whitespace-pre-wrap">{value}</dd>
    </div>
  );
}

function joined(parts: string[]): string {
  return parts
    .map((p) => p.trim())
    .filter(Boolean)
    .join(" · ");
}

/** 이력서 한 장. 인쇄할 때는 이것만 보인다 (ResumePrintStyle) */
export function ResumeSheet({
  title,
  jobTag,
  content,
  className,
  id,
}: {
  title: string;
  jobTag: string | null;
  content: ResumeContent;
  className?: string;
  id?: string;
}) {
  const b = content.basic;
  const section = (key: string, label: string, items: string[]) =>
    items.length === 0 ? null : (
      <section key={key} className="flex flex-col gap-1.5">
        <h3 className="border-b pb-1 text-base font-semibold">{label}</h3>
        <ul className="flex flex-col gap-1.5 text-sm">
          {items.map((it, i) => (
            <li key={i} className="whitespace-pre-wrap">
              {it}
            </li>
          ))}
        </ul>
      </section>
    );
  return (
    <article id={id} className={cn("flex flex-col gap-4", className)}>
      <header className="flex flex-col gap-1">
        <h2 className="text-xl font-bold">
          {b.name.trim() || t("graduate.documents.resume.print.noName")}
        </h2>
        <p className="text-sm text-muted-foreground">
          {joined([title, (jobTag && JOB_CATEGORY.label(jobTag)) || ""])}
        </p>
        <dl className="flex flex-col gap-0.5">
          <Row
            label={t("graduate.documents.resume.fields.email")}
            value={b.email}
          />
          <Row
            label={t("graduate.documents.resume.fields.phone")}
            value={b.phone}
          />
          <Row
            label={t("graduate.documents.resume.fields.address")}
            value={b.address}
          />
        </dl>
      </header>
      {content.summary.trim() ? (
        <section className="flex flex-col gap-1.5">
          <h3 className="border-b pb-1 text-base font-semibold">
            {t("graduate.documents.sections.summary")}
          </h3>
          <p className="text-sm whitespace-pre-wrap">{content.summary}</p>
        </section>
      ) : null}
      {section(
        "education",
        t("graduate.documents.sections.education"),
        content.education.map((e) =>
          joined([e.school, e.major, e.degree, e.period, e.status]),
        ),
      )}
      {section(
        "experiences",
        t("graduate.documents.sections.experiences"),
        content.experiences.map((e) =>
          [joined([e.org, e.role, e.period]), e.description.trim()]
            .filter(Boolean)
            .join("\n"),
        ),
      )}
      {section(
        "certificates",
        t("graduate.documents.sections.certificates"),
        content.certificates.map((c) => joined([c.name, c.issuer, c.date])),
      )}
      {section(
        "languages",
        t("graduate.documents.sections.languages"),
        content.languages.map((l) => joined([l.test, l.score, l.date])),
      )}
    </article>
  );
}

/**
 * 인쇄할 때 #resume-print만 보이게 하는 스타일 (외부 패키지 없이 브라우저 인쇄 → "PDF로 저장").
 * 레이아웃(상단 막대·하단 탭)은 건드리지 않고 인쇄 때만 숨긴다.
 */
export function ResumePrintStyle() {
  return (
    <style>{`
@media print {
  @page { margin: 16mm; }
  body * { visibility: hidden !important; }
  #resume-print, #resume-print * { visibility: visible !important; }
  #resume-print { display: flex !important; position: absolute; inset: 0 auto auto 0; width: 100%; color: #000; }
}
`}</style>
  );
}
