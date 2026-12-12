/**
 * 확장 X3 재학생 연계 · X8 외부 지원사업 연계 메일 템플릿.
 * lib/notify/templates.ts의 TEMPLATES에 펼쳐 넣는다 (같은 규칙: 재촉하지 않고 다음 행동 하나, 금지어 없음).
 * type 목록은 docs/notification-types.md "재학생 연계·외부 지원사업" 섹션.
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

/** [{ title }] 또는 문자열 배열에서 프로그램 이름만 */
function titles(items: unknown[]): string[] {
  return items
    .map((p) =>
      typeof p === "string"
        ? p
        : p && typeof p === "object" && "title" in p
          ? String((p as { title: unknown }).title)
          : "",
    )
    .filter((s) => s.trim() !== "");
}

export const EXT_STUDENTS_TEMPLATES: Record<string, ExtTemplate> = {
  pre_graduate_career_check: {
    audience: "graduate",
    event: '(없음) 재학생 연계 "졸업 1개월 전 진로 상태 확인 체크인"',
    render: (v, link) => ({
      subject: "졸업 뒤 계획을 한 번 알려 주세요",
      lines: [
        `학위수여일(${dateText(v, "grad_date", "곧 다가오는 날")})이 다가와요.`,
        "졸업 뒤 진로가 정해졌는지 한 번만 알려 주시면, 정해졌으면 취업 소식 등록으로, 아직이면 담당 상담사를 연결해 드려요.",
        `1분 확인하기: ${link("/career-check")}`,
      ],
    }),
  },
  graduate_welcome: {
    audience: "graduate",
    event: '(없음) 재학생 연계 "졸업 후 첫 달 환영 메일과 추천 프로그램 3개"',
    render: (v, link) => {
      const list = titles(v.list("programs")).slice(0, 3);
      return {
        subject: "졸업을 축하해요. 잇다가 계속 함께할게요",
        lines: [
          "재학 중에 쓰던 계정을 그대로 쓰면 돼요. 다시 가입할 필요는 없어요.",
          ...(list.length > 0
            ? ["지금 볼 만한 프로그램", ...list.map((title) => `· ${title}`)]
            : ["관심 있는 프로그램을 담아 두면 신청 오픈 전에 알려 드려요."]),
          `프로그램 보기: ${link("/programs")}`,
        ],
      };
    },
  },
  pre_graduate_assigned: {
    audience: "staff",
    event: '(없음) 재학생 연계 "미확정자는 담당 상담사 배정"',
    render: (v, link) => ({
      subject: "[배정] 진로 미확정 예비 졸업생이 담당으로 배정됐어요",
      lines: [
        `학위수여일: ${dateText(v, "grad_date", "-")}`,
        `학과: ${v.str("dept", "-")}`,
        '졸업 1개월 전 진로 확인에서 "아직 정하는 중"을 골랐어요. 할 일 목록에 다음 연락을 넣어 두었어요.',
        `졸업생 상세: ${link(v.has("graduate_id") ? `/staff/graduates/${v.str("graduate_id", "")}` : "/staff/dashboard")}`,
      ],
    }),
  },
  policy_review_due: {
    audience: "staff",
    event: '(없음) 외부 지원사업 "90일이 지나면 관리자에게 갱신 알림"',
    render: (v, link) => ({
      subject: `[갱신 필요] ${v.str("policy_name", "외부 지원사업")} 정보를 확인해 주세요`,
      lines: [
        `소관: ${v.str("agency", "-")}`,
        `마지막 확인: ${dateText(v, "last_checked_at", "-")}`,
        '고용24·온통청년 공고를 보고 바뀐 내용을 고친 뒤 "확인 완료"를 눌러 주세요.',
        `외부 지원사업 관리: ${link("/staff/policies")}`,
      ],
    }),
  },
};
