/**
 * 확장 X6 서류 첨삭 메일 템플릿.
 * lib/notify/templates.ts의 TEMPLATES에 펼쳐 넣는다 (합칠 때 코디네이터가 등록: `...EXT_DOCUMENTS_TEMPLATES`).
 * 같은 규칙: 재촉하지 않고 다음 행동 하나, 졸업생 메일에 금지어 없음, 시각·날짜는 한국 기준.
 * type 목록과 받는 사람은 PR 설명의 알림 표 (docs/notification-types.md에 옮길 내용).
 */
import { formatKstDate } from "@/lib/datetime";
import type { Vars } from "./templates";

type Link = (path: string) => string;

type ExtTemplate = {
  audience: "graduate" | "staff";
  /** 설계서 이벤트 이름 (알림 정책 표에 없으면 괄호에 근거) */
  event: string;
  render(v: Vars, link: Link): { subject: string; lines: string[] };
};

/** "2027년 2월 20일 (토)" 또는 값이 없으면 fallback */
function dateText(v: Vars, key: string, fallback: string): string {
  const raw = v.raw(key);
  if (typeof raw !== "string" || raw.trim() === "") return fallback;
  try {
    return formatKstDate(
      /^\d{4}-\d{2}-\d{2}$/.test(raw) ? `${raw}T00:00:00+09:00` : raw,
    );
  } catch {
    return fallback;
  }
}

function docLabel(v: Vars): string {
  return v.str("doc_type", "") === "essay" ? "자기소개서" : "이력서";
}

function reviewLink(v: Vars, link: Link): string {
  return link(
    v.has("review_id")
      ? `/staff/reviews/${v.str("review_id", "")}`
      : "/staff/reviews",
  );
}

export const EXT_DOCUMENTS_TEMPLATES: Record<string, ExtTemplate> = {
  review_replied: {
    audience: "graduate",
    event:
      '첨삭 회신 (설계서 "첨삭 회신: 상담사가 문단별 코멘트와 총평 작성, 알림 발송")',
    render: (v, link) => ({
      subject: `${docLabel(v)} 첨삭 회신이 도착했어요`,
      lines: [
        `"${v.str("title", "신청한 문서")}"에 상담사의 문단별 코멘트와 총평이 달렸어요.`,
        "천천히 읽어 보고, 궁금한 점은 상담 예약으로 이어서 물어봐도 돼요.",
        `회신 보기: ${link("/documents")}`,
      ],
    }),
  },
  review_requested: {
    audience: "staff",
    event: "(없음, 임의) 첨삭 신청 — 담당 졸업생이 신청하면 담당 상담사에게",
    render: (v, link) => ({
      subject: `[첨삭 신청] ${docLabel(v)} 첨삭 요청이 들어왔어요`,
      lines: [
        `문서: ${v.str("title", "-")}`,
        `마감일: ${dateText(v, "due_date", "-")}`,
        "첨삭 대기열에서 맡기를 누르면 담당이 정해져요. 목표는 영업일 3일 안 회신이에요.",
        `첨삭하기: ${reviewLink(v, link)}`,
      ],
    }),
  },
  review_assigned: {
    audience: "staff",
    event: "(없음, 임의) 관리자가 첨삭을 상담사에게 맡김",
    render: (v, link) => ({
      subject: `[첨삭 배정] ${docLabel(v)} 첨삭이 배정됐어요`,
      lines: [
        `문서: ${v.str("title", "-")}`,
        `마감일: ${dateText(v, "due_date", "-")}`,
        `첨삭하기: ${reviewLink(v, link)}`,
      ],
    }),
  },
  review_unassigned: {
    audience: "staff",
    event:
      '첨삭 미배정 (설계서 "마감 2일 전까지 미배정이면 관리자에게 알린다")',
    render: (v, link) => ({
      subject: `[미배정] 마감 ${v.str("alert_days", "2")}일 안 첨삭 신청이 아직 배정되지 않았어요`,
      lines: [
        `문서: ${docLabel(v)} · ${v.str("title", "-")}`,
        `학과: ${v.str("dept", "-")}`,
        `마감일: ${dateText(v, "due_date", "-")}`,
        "첨삭 화면에서 맡을 상담사를 정해 주세요.",
        `배정하기: ${reviewLink(v, link)}`,
      ],
    }),
  },
};
