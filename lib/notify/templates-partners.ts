/**
 * 확장 X11 기업·기관 파트너 포털 메일 템플릿.
 * lib/notify/templates.ts의 TEMPLATES에 `...PARTNER_TEMPLATES`로 펼쳐 넣는다 (합칠 때 한 줄, PR 설명 참고).
 * 같은 규칙: 재촉하지 않고 다음 행동 하나, 졸업생 메일에 금지어("불합격" 등) 없음.
 * type과 payload는 supabase/migrations/20261218003000_partner_portal.sql이 예약하는 것과 같다.
 *
 * audience: 졸업생 메일은 "graduate", 기업 담당자·관리자 메일은 "staff"(인사말 없음, 화면 금지어 검사는 staff 목록).
 */
import type { Vars } from "./templates";

type Link = (path: string) => string;

type PartnerTemplate = {
  audience: "graduate" | "staff";
  /** 설계서 이벤트 (파트너 포털 표의 단계) */
  event: string;
  render(v: Vars, link: Link): { subject: string; lines: string[] };
};

/** 불합격 사유 코드 → 졸업생 메일 문구 (목록은 임의, lib/partners REJECT_REASONS와 같다) */
export const REJECT_REASON_TEXT: Record<string, string> = {
  job_fit: "직무와 맞는 정도",
  experience: "경험·역량",
  documents: "서류 내용",
  interview: "면접 내용",
  headcount: "모집 인원이 다 찼어요",
  schedule: "일정이 맞지 않았어요",
  other: "기타 사정",
};

function programPath(v: Vars): string {
  return v.has("program_id")
    ? `/programs/${v.str("program_id", "")}`
    : "/applications";
}

function postingPath(v: Vars, page: "applicants" | "interviews"): string {
  return v.has("posting_id")
    ? `/partner/${page}?posting=${v.str("posting_id", "")}`
    : "/partner/dashboard";
}

export const PARTNER_TEMPLATES: Record<string, PartnerTemplate> = {
  partner_posting_submitted: {
    audience: "staff",
    event: "기업 포털 1단계: 공고 등록 → 관리자 검토",
    render: (v, link) => ({
      subject: `[기업 공고] ${v.str("partner_name", "협약 기업")} 공고 검토를 기다려요`,
      lines: [
        `기업: ${v.str("partner_name", "-")}`,
        `직무: ${v.str("job_title", "-")}`,
        `마감: ${v.time("deadline", "-")}`,
        "내용을 확인하고 게시하거나 수정 요청 사유를 적어 주세요.",
        `검토 화면: ${link("/staff/partners?tab=review")}`,
      ],
    }),
  },
  partner_posting_reviewed: {
    audience: "staff",
    event: "기업 포털 1단계: 관리자 검토 결과(게시·수정 요청)",
    render: (v, link) =>
      v.str("decision", "") === "approved"
        ? {
            subject: `[잇다] "${v.str("job_title", "공고")}" 공고가 게시돼요`,
            lines: [
              `신청 오픈: ${v.time("apply_opens_at", "공고 화면에서 확인해 주세요")}`,
              "오픈 뒤 지원자 수와 경쟁률을 대시보드에서 볼 수 있어요.",
              `대시보드: ${link("/partner/dashboard")}`,
            ],
          }
        : {
            subject: `[잇다] "${v.str("job_title", "공고")}" 공고에 수정 요청이 있어요`,
            lines: [
              `요청 사유: ${v.str("reason", "공고 화면에서 확인해 주세요")}`,
              "내용을 고쳐 다시 보내 주시면 다시 검토해요.",
              `공고 고치기: ${link(v.has("posting_id") ? `/partner/postings?edit=${v.str("posting_id", "")}` : "/partner/postings")}`,
            ],
          },
  },
  partner_interview_choose: {
    audience: "graduate",
    event: "기업 포털 4단계: 통과자에게 면접 시간 선택 요청",
    render: (v, link) => ({
      subject: `${v.str("partner_name", "기업")} 면접 시간을 골라 주세요`,
      lines: [
        `"${v.str("program_title", "지원한 공고")}" 서류 검토를 통과했어요.`,
        "기업이 열어 둔 시간 중 편한 시간을 하나 골라 주시면 면접이 확정돼요.",
        `시간 고르기: ${link(programPath(v))}`,
      ],
    }),
  },
  partner_interview_confirmed: {
    audience: "graduate",
    event: "기업 포털 4단계: 면접 확정 메일(졸업생)",
    render: (v, link) => ({
      subject: `${v.str("partner_name", "기업")} 면접 일정이 확정됐어요`,
      lines: [
        `공고: ${v.str("program_title", "지원한 공고")}`,
        `일시: ${v.time("starts_at", "공고 화면에서 확인해 주세요")}`,
        `장소: ${v.str("place", "공고 화면에서 확인해 주세요")}`,
        "면접이 확정되어 기업이 연락처를 볼 수 있어요. 일정을 바꾸려면 공고 화면에서 다른 시간을 고를 수 있어요.",
        `일정 확인: ${link(programPath(v))}`,
      ],
    }),
  },
  partner_interview_booked: {
    audience: "staff",
    event: "기업 포털 4단계: 면접 확정 메일(기업 담당자)",
    render: (v, link) => ({
      subject: `[잇다] ${v.time("starts_at", "면접")} 면접이 확정됐어요`,
      lines: [
        `공고: ${v.str("program_title", "-")}`,
        `일시: ${v.time("starts_at", "-")}`,
        `장소: ${v.str("place", "-")}`,
        "지원자의 연락처는 지원자 화면의 연락처 보기에서 확인할 수 있어요.",
        `면접 일정: ${link(postingPath(v, "interviews"))}`,
      ],
    }),
  },
  partner_result: {
    audience: "graduate",
    event: "기업 포털 5단계: 결과 회신 → 졸업생에게 결과 알림",
    render: (v, link) => {
      const title = v.str("program_title", "지원한 공고");
      if (v.str("result", "") === "pass")
        return {
          subject: `${v.str("partner_name", "기업")}에서 함께하자는 소식이 왔어요`,
          lines: [
            `"${title}"에 최종 합격했어요. 축하해요.`,
            "다음 일정은 기업에서 따로 연락드려요.",
            `자세히 보기: ${link(programPath(v))}`,
          ],
        };
      const reason = REJECT_REASON_TEXT[v.str("reject_reason", "")];
      return {
        subject: `"${title}" 결과를 알려 드려요`,
        lines: [
          `${v.str("partner_name", "기업")}에서 이번에는 함께하지 못하게 되었다고 알려 왔어요.`,
          ...(reason ? [`기업이 고른 이유: ${reason}`] : []),
          "준비한 서류는 다음 지원에 그대로 쓸 수 있어요. 비슷한 프로그램을 추천 목록에서 볼 수 있어요.",
          `추천 프로그램: ${link("/programs")}`,
        ],
      };
    },
  },
  partner_result_overdue: {
    audience: "staff",
    event: "기업 포털 5단계: 14일 안에 결과 미입력 → 관리자 알림",
    render: (v, link) => ({
      subject: `[기업 공고] ${v.str("partner_name", "협약 기업")} 결과 회신이 늦어지고 있어요`,
      lines: [
        `공고: ${v.str("job_title", "-")}`,
        `신청 마감: ${v.time("apply_closes_at", "-")} (마감 뒤 ${v.num("due_days") ?? 14}일 지남)`,
        `결과를 기다리는 지원자: ${v.num("missing") ?? "여러"}명`,
        "기업 담당자에게 결과 입력을 요청해 주세요.",
        `기업 공고: ${link("/staff/partners?tab=postings")}`,
      ],
    }),
  },
  partner_account_locked: {
    audience: "staff",
    event: "기업 포털: 90일 미로그인 계정 잠금 → 관리자 알림",
    render: (v, link) => ({
      subject: `[기업 담당자] ${v.str("partner_name", "협약 기업")} 담당자 계정을 잠갔어요`,
      lines: [
        `담당자: ${v.str("name", "-")} (${v.str("email", "-")})`,
        `마지막 로그인: ${v.time("last_login_at", "없음")}`,
        `${v.num("days") ?? 90}일 동안 로그인하지 않아 계정을 잠갔어요. 계속 쓰는 계정이면 잠금을 풀어 주세요.`,
        `담당자 관리: ${link("/staff/partners?tab=users")}`,
      ],
    }),
  },
};
