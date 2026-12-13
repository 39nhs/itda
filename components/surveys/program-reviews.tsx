import { getProgramReviews } from "@/lib/data/surveys";
import { formatKstDate } from "@/lib/datetime";
import { getT } from "@/lib/i18n-server";
import { formatScore } from "@/lib/surveys/parse";

/**
 * 프로그램 상세의 "지난 회차 후기" (설계서: 지난 회차 만족도와 한 줄 후기는 작성자가 공개에 동의한 것만 신청 화면에 보인다).
 * 응답자 5명 미만이면 평균을 숨긴다. 읽지 못했거나 지난 회차 응답이 하나도 없으면 아무것도 그리지 않는다.
 * 프로그램 상세의 Suspense 안에서 쓴다.
 */
export async function ProgramReviews({ programId }: { programId: string }) {
  const data = await getProgramReviews(programId);
  if (!data || (data.respondents === 0 && data.reviews.length === 0))
    return null;
  const score = formatScore(data.avgScore);
  const t = await getT();

  return (
    <section aria-labelledby="reviews-title" className="flex flex-col gap-2">
      <h2 id="reviews-title" className="text-base font-semibold">
        {t("graduate.surveys.reviews.title")}
      </h2>
      {score ? (
        <p className="text-sm font-medium">
          {t("graduate.surveys.reviews.average", {
            score,
            count: data.respondents,
          })}
        </p>
      ) : data.hidden ? (
        <p className="text-sm text-muted-foreground">
          {t("graduate.surveys.reviews.hidden")}
        </p>
      ) : null}
      {data.reviews.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {t("graduate.surveys.reviews.none")}
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {data.reviews.map((r, i) => (
            <li key={i} className="rounded-lg bg-muted px-3 py-2 text-sm">
              <p>{r.comment}</p>
              <p className="mt-1 text-xs text-muted-foreground">
                {t("graduate.surveys.reviews.round", {
                  round: r.roundTitle,
                  date: r.endedAt ? formatKstDate(r.endedAt, t.locale) : "",
                })}
              </p>
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-muted-foreground">
        {t("graduate.surveys.reviews.note")}
      </p>
    </section>
  );
}
