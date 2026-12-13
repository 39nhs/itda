/**
 * 내 신청 현황(/applications)의 "선발 결과 이의 신청" 구역 (확장 X15, 설계서 "예외 상황 > 선발 결과 이의 신청").
 * 발표된 탈락·대기 결과에 이의 신청을 내고, 보낸 이의 신청의 답변과 결과 정정 안내를 본다.
 * 서버 컴포넌트: <Suspense> 안에 둔다 (세션 쿠키를 읽음).
 */
import { Badge } from "@/components/ui/badge";
import { APPLICATION_STATUS } from "@/lib/codes";
import { formatKstDateTime } from "@/lib/datetime";
import { getMyResultAppealData } from "@/lib/exceptions/data";
import { getT } from "@/lib/i18n-server";
import { ResultAppealDialog } from "./result-appeal-form";

const P = "graduate.exceptions.resultAppeal";

const statusLabel = (s: string) => APPLICATION_STATUS.label(s) ?? s;

export async function ResultAppealSection({ userId }: { userId: string }) {
  const t = await getT();
  let data;
  try {
    data = await getMyResultAppealData(userId);
  } catch {
    return null;
  }
  const { candidates, appeals, corrections, windowDays, answerDays } = data;
  if (
    candidates.length === 0 &&
    appeals.length === 0 &&
    corrections.length === 0
  )
    return null;

  return (
    <section
      aria-labelledby="result-appeal-title"
      className="flex flex-col gap-3"
    >
      <div className="flex flex-col gap-1">
        <h2 id="result-appeal-title" className="text-lg font-semibold">
          {t(`${P}.title`)}
        </h2>
        <p className="text-sm text-muted-foreground">
          {windowDays != null && answerDays != null
            ? t(`${P}.lead`, { days: windowDays, answerDays })
            : t(`${P}.leadNoNumber`)}
        </p>
      </div>

      {corrections.length > 0 ? (
        <ul className="flex flex-col gap-2">
          {corrections.map((c) => (
            <li
              key={c.id}
              className="rounded-xl p-4 text-sm ring-1 ring-foreground/10"
            >
              <p className="font-medium">{c.programTitle}</p>
              <p>
                {t(`${P}.corrected`, {
                  from: statusLabel(c.fromStatus),
                  to: statusLabel(c.toStatus),
                  at: formatKstDateTime(c.createdAt, t.locale),
                })}
              </p>
              <p className="text-muted-foreground">
                {t(`${P}.correctedReason`, { reason: c.reason })}
              </p>
            </li>
          ))}
        </ul>
      ) : null}

      {appeals.length > 0 ? (
        <ul className="flex flex-col gap-2">
          {appeals.map((a) => (
            <li
              key={a.id}
              className="flex flex-col gap-1 rounded-xl p-4 text-sm ring-1 ring-foreground/10"
            >
              <div className="flex flex-wrap items-center gap-2">
                <p className="font-medium">{a.programTitle}</p>
                <Badge
                  variant={a.status === "pending" ? "secondary" : "outline"}
                >
                  {a.status === "pending"
                    ? t(`${P}.pending`, {
                        due: a.dueAt
                          ? formatKstDateTime(a.dueAt, t.locale)
                          : "",
                      })
                    : t(`${P}.${a.status}`)}
                </Badge>
              </div>
              <p className="text-muted-foreground">
                {t(`${P}.sentReason`, { reason: a.reason })}
              </p>
              {a.answerReason ? (
                <p>{t(`${P}.answer`, { reason: a.answerReason })}</p>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}

      {candidates.length > 0 ? (
        <ul className="flex flex-col gap-2">
          {candidates.map((c) => (
            <li
              key={c.applicationId}
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl p-4 ring-1 ring-foreground/10"
            >
              <div className="flex flex-col gap-0.5 text-sm">
                <p className="font-medium">{c.programTitle}</p>
                <p className="text-muted-foreground">{statusLabel(c.status)}</p>
              </div>
              <ResultAppealDialog
                applicationId={c.applicationId}
                programTitle={c.programTitle}
              />
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
