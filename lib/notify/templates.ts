/**
 * 메일 템플릿 (설계서 "알림 정책" 표의 이벤트 전부).
 *
 * - type 이름은 docs/notification-types.md를 따른다. 다른 에픽이 다른 이름으로 알림을 예약하면
 *   기본 템플릿으로 보내고 usedDefault = true를 돌려준다 (발송기가 로그를 남긴다).
 * - 문구는 설계서 "문구 가이드"를 따른다: 재촉하지 않고 다음 행동 하나를 알려 준다. 졸업생 메일에는
 *   "위험도", "미취업" 같은 말을 쓰지 않는다 (templates.test.ts가 findBannedTerms로 검사).
 * - 메일 문구는 화면 문구가 아니라서 messages/ko.json이 아니라 이 파일에 둔다.
 * - 모든 메일 하단에 수신 설정 링크를 넣는다.
 * - payload 값이 없으면 자리표시자 대신 일반적인 말로 채운다 ("{program_title}"이 그대로 나가지 않게).
 * - 시각은 한국 시간(KST)으로 시간대를 붙여 쓴다.
 */
import { formatKstShort, toDate } from "@/lib/datetime";
import { EXT_STUDENTS_TEMPLATES } from "./templates-ext-students";
import { EXT_COMMUNITY_TEMPLATES } from "./templates-community";
import { PARTNER_TEMPLATES } from "./templates-partners";
import { MENTORING_TEMPLATES } from "./templates-mentoring";
import { EXT_DOCUMENTS_TEMPLATES } from "./templates-documents";
import { fillTemplateVars, firstUrl } from "@/lib/ext-ops/template-vars";

export type Audience = "graduate" | "staff";

export interface TemplateContext {
  /** 앱 주소 (예: https://itda.example.ac.kr). 끝의 / 는 없어도 된다. */
  appUrl: string;
  /** 받는 사람 이름 (users.name). 없으면 인사말에서 뺀다. */
  recipientName?: string | null;
  /** 받는 사람 역할. 템플릿이 없을 때 기본 템플릿을 고르는 데 쓴다. */
  recipientRole?: string | null;
  /**
   * 관리자가 편집한 제목·본문 (notification_templates, X14). 있으면 코드 템플릿 대신 쓴다.
   * 변수 {{이름}}·{{프로그램}}을 채우고, 본문에 링크가 없으면 코드 템플릿의 첫 링크를 "바로 가기"로 붙인다.
   */
  override?: { subject: string; body: string } | null;
}

export interface RenderedEmail {
  /** 실제로 쓴 템플릿 type (기본 템플릿이면 "default.graduate" / "default.staff") */
  template: string;
  audience: Audience;
  subject: string;
  text: string;
  html: string;
  usedDefault: boolean;
  /** DB 템플릿(관리자 편집)으로 만들었는지 */
  overridden?: boolean;
}

type Payload = Record<string, unknown>;

/** payload 읽기 도우미. 값이 없거나 형식이 다르면 fallback. */
export class Vars {
  constructor(private readonly payload: Payload) {}

  has(key: string): boolean {
    const v = this.payload[key];
    return v !== undefined && v !== null && v !== "";
  }

  str(key: string, fallback: string): string {
    const v = this.payload[key];
    if (typeof v === "string" && v.trim() !== "") return v.trim();
    if (typeof v === "number" && Number.isFinite(v)) return String(v);
    return fallback;
  }

  num(key: string): number | null {
    const v = this.payload[key];
    if (typeof v === "number" && Number.isFinite(v)) return v;
    if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)))
      return Number(v);
    return null;
  }

  /** 시각 → "12월 13일 (일) 15:05 KST" */
  time(key: string, fallback: string): string {
    const v = this.payload[key];
    if (typeof v !== "string" && typeof v !== "number") return fallback;
    try {
      return formatKstShort(toDate(v));
    } catch {
      return fallback;
    }
  }

  list(key: string): unknown[] {
    const v = this.payload[key];
    return Array.isArray(v) ? v : [];
  }

  raw(key: string): unknown {
    return this.payload[key];
  }

  bool(key: string): boolean {
    return this.payload[key] === true;
  }
}

interface TemplateBody {
  subject: string;
  lines: string[];
}

interface TemplateDef {
  audience: Audience;
  /** 설계서 알림 정책 표의 이벤트 이름 */
  event: string;
  render(v: Vars, link: (path: string) => string): TemplateBody;
}

const PROGRAM = "신청한 프로그램";

function programPath(v: Vars): string {
  return v.has("program_id")
    ? `/programs/${v.str("program_id", "")}`
    : "/applications";
}

function staffGraduatePath(v: Vars): string {
  return v.has("graduate_id")
    ? `/staff/graduates/${v.str("graduate_id", "")}`
    : "/staff/dashboard";
}

/** "대기 3번" 또는 순번이 없으면 "대기" (뒤에 "으로"·"이에요"가 붙어도 자연스럽게) */
function waitlistLabel(v: Vars): string {
  const no = v.num("waitlist_no");
  return no ? `대기 ${no}번` : "대기 순번";
}

/** [{ title }] 또는 문자열 배열에서 프로그램 이름만 */
function programTitles(items: unknown[]): string[] {
  return items
    .map((p) =>
      typeof p === "string"
        ? p
        : p && typeof p === "object" && "title" in p
          ? String((p as { title: unknown }).title)
          : null,
    )
    .filter((s): s is string => !!s && s.trim() !== "");
}

const CHANGE_LABELS: Record<string, string> = {
  title: "프로그램 이름",
  wish_opens_at: "관심 담기 시작",
  apply_opens_at: "신청 오픈",
  apply_closes_at: "신청 마감",
  starts_at: "시작",
  ends_at: "종료",
  location: "장소",
  capacity: "정원",
};

/** program_changed의 changes: {컬럼: {old, new}} (E6) 또는 문장 하나 */
function changeLines(v: Vars): string[] {
  const raw = v.raw("changes");
  if (typeof raw === "string" && raw.trim() !== "")
    return [`바뀐 내용: ${raw.trim()}`];
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    const lines = Object.entries(raw as Record<string, unknown>)
      .filter(([key]) => key in CHANGE_LABELS)
      .map(([key, change]) => {
        const next =
          change && typeof change === "object" && "new" in change
            ? (change as { new: unknown }).new
            : change;
        const shown =
          typeof next === "string" && /^\d{4}-\d{2}-\d{2}T/.test(next)
            ? new Vars({ t: next }).time("t", next)
            : typeof next === "string" || typeof next === "number"
              ? String(next)
              : "프로그램 화면에서 확인해 주세요";
        return `${CHANGE_LABELS[key]}: ${shown}`;
      });
    if (lines.length > 0) return ["바뀐 내용", ...lines];
  }
  return ["일정이나 장소가 바뀌었어요."];
}

const COUNSELING_CHANNEL: Record<string, string> = {
  in_person: "대면",
  phone: "전화",
  video: "화상",
};

function counselingLines(v: Vars, link: (p: string) => string): string[] {
  const lines = [
    `일시: ${v.time("scheduled_at", "예약 화면에서 확인해 주세요")}`,
  ];
  const channel = COUNSELING_CHANNEL[v.str("channel", "")];
  if (channel) lines.push(`방식: ${channel}`);
  if (v.has("video_url")) lines.push(`화상 링크: ${v.str("video_url", "")}`);
  lines.push(`예약 확인·변경: ${link("/counsel")}`);
  return lines;
}

export const TEMPLATES: Record<string, TemplateDef> = {
  // ───────── 가입·온보딩 ─────────
  invite: {
    audience: "graduate",
    event: "가입 초대",
    render: (v, link) => ({
      subject: "잇다에 초대해요",
      lines: [
        "졸업 뒤 진로 준비를 함께 돕는 잇다예요.",
        "아래 링크로 가입하면 맞는 프로그램과 상담을 바로 볼 수 있어요.",
        `가입하기: ${v.str("invite_url", link("/signup"))}`,
        v.has("expires_at")
          ? `가입 링크는 ${v.time("expires_at", "")}까지 열려 있어요.`
          : "가입 링크는 정해진 기간이 지나면 닫혀요.",
      ],
    }),
  },
  welcome: {
    audience: "graduate",
    event: "가입 환영",
    render: (v, link) => ({
      subject: "잇다에 오신 걸 환영해요",
      lines: [
        "첫 체크인은 3분이면 돼요. 요즘 어떻게 지내는지 알려 주세요.",
        `체크인: ${link("/checkin")}`,
        v.has("counselor_name")
          ? `담당 상담사는 ${v.str("counselor_name", "")} 선생님이에요.`
          : "담당 상담사가 정해지면 알려 드릴게요.",
      ],
    }),
  },
  registration_approved: {
    audience: "graduate",
    event: "가입 환영 (확인 대기 승인)",
    render: (_v, link) => ({
      subject: "가입 확인이 끝났어요",
      lines: [
        "이제 모든 프로그램을 신청할 수 있어요.",
        "첫 체크인은 3분이면 돼요.",
        `체크인: ${link("/checkin")}`,
      ],
    }),
  },
  registration_rejected: {
    audience: "graduate",
    event: "(없음) 가입 확인 대기 거절",
    render: (_v, link) => ({
      subject: "가입 정보를 확인하지 못했어요",
      lines: [
        "졸업생 명단에서 가입 정보를 찾지 못했어요.",
        "학번이나 이름이 바뀌었다면 진로취업지원팀에 알려 주세요.",
        `도움말: ${link("/help")}`,
      ],
    }),
  },

  // ───────── 체크인 ─────────
  checkin_reminder: {
    audience: "graduate",
    event: "체크인 리마인드",
    render: (v, link) => ({
      subject: "요즘 어떻게 지내세요? 1분이면 돼요",
      lines: [
        v.num("cycle_days")
          ? `지난 체크인 뒤로 ${v.num("cycle_days")}일이 지났어요.`
          : "지난 체크인 뒤로 시간이 꽤 지났어요.",
        "근황을 알려 주시면 지금 상황에 맞는 프로그램과 상담을 찾아 드릴게요.",
        `1분 업데이트: ${link("/checkin")}`,
      ],
    }),
  },
  checkin_reminder_resend: {
    audience: "graduate",
    event: "리마인드 재발송",
    render: (_v, link) => ({
      subject: "근황을 한 줄만 알려 주실래요?",
      lines: [
        "바쁘셨을 것 같아 한 번 더 연락드려요. 이번이 마지막 안내예요.",
        "쉬는 중이라면 그렇게 알려 주셔도 돼요. 쉬는 것도 준비예요.",
        `1분 업데이트: ${link("/checkin")}`,
      ],
    }),
  },
  interview_result_check: {
    audience: "graduate",
    event: "면접 결과 확인",
    render: (_v, link) => ({
      subject: "면접은 어떻게 됐어요?",
      lines: [
        "결과가 나왔다면 알려 주세요. 다음 준비를 함께 찾아볼게요.",
        "아직 기다리는 중이어도 괜찮아요.",
        `근황 알려 주기: ${link("/checkin")}`,
      ],
    }),
  },

  // ───────── 추천·신청 ─────────
  recommendation_digest: {
    audience: "graduate",
    event: "추천 프로그램 도착",
    render: (v, link) => {
      const titles = programTitles(v.list("programs")).slice(0, 3);
      return {
        subject: "이번 주 추천 프로그램이 도착했어요",
        lines: [
          "체크인 답을 바탕으로 맞을 만한 프로그램을 골랐어요.",
          ...titles.map((t) => `· ${t}`),
          `추천 보기: ${link("/home")}`,
        ],
      };
    },
  },
  apply_open_soon: {
    audience: "graduate",
    event: "신청 오픈 예고",
    render: (v, link) => ({
      subject: `관심 담은 프로그램이 ${v.time("apply_opens_at", "곧")} 열려요`,
      lines: [
        `프로그램: ${v.str("program_title", "관심 담은 프로그램")}`,
        `신청 오픈: ${v.time("apply_opens_at", "프로그램 화면에서 확인해 주세요")}`,
        `바로가기: ${link(programPath(v))}`,
      ],
    }),
  },
  application_result: {
    audience: "graduate",
    event: "신청 결과",
    render: (v, link) => {
      const title = v.str("program_title", PROGRAM);
      const status = v.str("status", "submitted");
      const line =
        status === "confirmed"
          ? "참여가 확정됐어요."
          : status === "waitlisted"
            ? `${waitlistLabel(v)}으로 접수됐어요. 자리가 생기면 바로 알려 드릴게요.`
            : "신청이 접수됐어요. 결과가 나오면 알려 드릴게요.";
      return {
        subject: `${title} 신청 결과를 알려 드려요`,
        lines: [line, `내 신청 현황: ${link("/applications")}`],
      };
    },
  },
  application_cancelled: {
    audience: "graduate",
    event: "신청 취소 확인",
    render: (v, link) => ({
      subject:
        v.str("status", "") === "forfeited"
          ? `${v.str("program_title", PROGRAM)} 참여를 포기했어요`
          : `${v.str("program_title", PROGRAM)} 신청을 취소했어요`,
      lines: [
        "요청하신 대로 처리했어요.",
        v.bool("reapply_allowed")
          ? "신청 기간 안이라면 다시 신청할 수 있어요."
          : "이 프로그램은 다시 신청할 수 없어요. 비슷한 프로그램을 찾아볼 수 있어요.",
        v.bool("late_cancel") ? "시작이 가까워 늦은 취소로 기록됐어요." : "",
        `프로그램 둘러보기: ${link("/programs")}`,
      ],
    }),
  },
  late_cancel_penalty: {
    audience: "graduate",
    event: "불참 제한 안내 (늦은 취소 누적)",
    render: (v, link) => ({
      subject: "늦은 취소가 쌓여 신청 제한이 생겼어요",
      lines: [
        v.num("late_cancel_count")
          ? `늦은 취소 ${v.num("late_cancel_count")}회로 다음 선발형 프로그램 1회 신청이 제한돼요.`
          : "늦은 취소가 쌓여 다음 선발형 프로그램 1회 신청이 제한돼요.",
        v.has("until") ? `제한 기간: ${v.time("until", "")}까지` : "",
        "사정이 있었다면 이의 신청을 할 수 있어요.",
        `내 신청 현황: ${link("/applications")}`,
      ],
    }),
  },
  waitlist_moved: {
    audience: "graduate",
    event: "대기 순번 변동",
    render: (v, link) => ({
      subject: `${v.str("program_title", PROGRAM)} 대기 순번이 올라왔어요`,
      lines: [
        `현재 순번: ${waitlistLabel(v)}`,
        "자리가 생기면 바로 알려 드릴게요.",
        `내 신청 현황: ${link("/applications")}`,
      ],
    }),
  },
  waitlist_promoted: {
    audience: "graduate",
    event: "대기 승격",
    render: (v, link) => ({
      subject: `${v.str("program_title", PROGRAM)}에 자리가 생겼어요`,
      lines: [
        "대기하던 프로그램에 참여할 수 있게 됐어요.",
        `${v.time("confirm_due_at", "확정 마감 전")}까지 참여를 확정해 주세요. 지나면 다음 분께 자리가 넘어가요.`,
        `참여 확정: ${link("/applications")}`,
      ],
    }),
  },
  schedule_conflict_choice: {
    audience: "graduate",
    event: "대기 승격 (일정이 겹쳐 선택 필요)",
    render: (v, link) => ({
      subject: `${v.str("program_title", PROGRAM)} 자리가 생겼는데 일정이 겹쳐요`,
      lines: [
        "이미 확정한 프로그램과 진행 기간이 겹쳐 바로 승격하지 못했어요.",
        "두 프로그램 중 하나를 골라 주세요.",
        `고르기: ${link("/applications")}`,
      ],
    }),
  },
  selection_result: {
    audience: "graduate",
    event: "선발 결과",
    render: (v, link) => {
      const title = v.str("program_title", PROGRAM);
      const result = v.str("result", "");
      if (result === "selected")
        return {
          subject: `${title}에 선발됐어요`,
          lines: [
            `${v.time("confirm_due_at", "확정 마감 전")}까지 참여를 확정해 주세요.`,
            `참여 확정: ${link("/applications")}`,
          ],
        };
      if (result === "waitlisted")
        return {
          subject: `${title} 선발 결과를 알려 드려요`,
          lines: [
            `${waitlistLabel(v)}이에요. 자리가 생기면 바로 알려 드릴게요.`,
            `내 신청 현황: ${link("/applications")}`,
          ],
        };
      return {
        subject: `${title} 선발 결과를 알려 드려요`,
        lines: [
          "이번엔 선발되지 않았어요. 비슷한 프로그램을 찾아 두었어요.",
          `다른 프로그램 보기: ${link("/programs")}`,
        ],
      };
    },
  },
  confirm_due_soon: {
    audience: "graduate",
    event: "확정 마감 임박",
    render: (v, link) => ({
      subject: `${v.str("program_title", PROGRAM)} 참여 확정이 ${v.time("confirm_due_at", "곧")} 마감돼요`,
      lines: [
        "아직 참여를 확정하지 않았어요. 참여하려면 마감 전에 확정 버튼을 눌러 주세요.",
        `참여 확정: ${link("/applications")}`,
      ],
    }),
  },
  confirm_expired: {
    audience: "graduate",
    event: "확정 마감 경과",
    render: (v, link) => ({
      subject: `${v.str("program_title", PROGRAM)} 참여 확정 시간이 지났어요`,
      lines: [
        "확정 시간이 지나 이번 자리는 포기로 처리됐어요.",
        `다른 프로그램 보기: ${link("/programs")}`,
      ],
    }),
  },

  // ───────── 프로그램 운영 ─────────
  program_starting: {
    audience: "graduate",
    event: "프로그램 시작 전",
    render: (v, link) => ({
      subject: `${v.str("program_title", "참여할 프로그램")}이 곧 시작해요`,
      lines: [
        `시간: ${v.time("starts_at", "프로그램 화면에서 확인해 주세요")}`,
        `장소: ${v.str("location", "프로그램 화면에서 확인해 주세요")}`,
        v.has("materials") ? `준비물: ${v.str("materials", "")}` : "",
        v.has("contact") ? `담당자 연락처: ${v.str("contact", "")}` : "",
        `자세히 보기: ${link(programPath(v))}`,
      ],
    }),
  },
  program_changed: {
    audience: "graduate",
    event: "프로그램 변경·취소",
    render: (v, link) => ({
      subject: `${v.str("program_title", PROGRAM)} 내용이 바뀌었어요`,
      lines: [...changeLines(v), `자세히 보기: ${link(programPath(v))}`],
    }),
  },
  program_cancelled: {
    audience: "graduate",
    event: "프로그램 변경·취소",
    render: (v, link) => {
      const alts = programTitles(v.list("alternatives")).slice(0, 3);
      return {
        subject: `${v.str("program_title", PROGRAM)} 운영이 취소됐어요`,
        lines: [
          "운영 사정으로 프로그램이 취소됐어요. 불편을 드려 죄송해요.",
          ...(alts.length > 0
            ? ["비슷한 프로그램:", ...alts.map((t) => `· ${t}`)]
            : []),
          `다른 프로그램 보기: ${link("/programs")}`,
        ],
      };
    },
  },
  program_completed: {
    audience: "graduate",
    event: "수료 축하",
    render: (v, link) => ({
      subject: `${v.str("program_title", "참여한 프로그램")} 수료를 축하해요`,
      lines: [
        "끝까지 함께해 주셔서 고마워요.",
        "다음 단계로 이어질 만한 프로그램을 추천해 두었어요.",
        `추천 보기: ${link("/home")}`,
      ],
    }),
  },
  no_show_penalty: {
    audience: "graduate",
    event: "불참 제한 안내",
    render: (v, link) => ({
      subject: `${v.str("program_title", PROGRAM)} 불참 기록과 신청 제한 안내`,
      lines: [
        "참여 확정 뒤 불참으로 기록돼 다음 선발형 프로그램 1회 신청이 제한돼요.",
        v.has("until") ? `제한 기간: ${v.time("until", "")}까지` : "",
        "사정이 있었다면 증빙과 함께 이의 신청을 할 수 있어요.",
        `이의 신청: ${link(v.str("appeal_path", "/applications"))}`,
      ],
    }),
  },
  appeal_answered: {
    audience: "graduate",
    event: "(없음) 불참 이의 신청 답변",
    render: (v, link) => ({
      subject:
        v.str("decision", "") === "accepted"
          ? "이의 신청이 받아들여졌어요"
          : "이의 신청 결과를 알려 드려요",
      lines: [
        v.str("decision", "") === "accepted"
          ? "신청 제한이 풀렸어요. 다시 선발형 프로그램을 신청할 수 있어요."
          : "이번 이의 신청은 받아들여지지 않았어요.",
        v.has("reason") ? `답변: ${v.str("reason", "")}` : "",
        `내 신청 현황: ${link("/applications")}`,
      ],
    }),
  },
  next_round_open: {
    audience: "graduate",
    event: "다음 회차 안내",
    render: (v, link) => ({
      subject: `${v.str("program_title", "알림 받기를 누른 프로그램")} 다음 회차가 등록됐어요`,
      lines: [
        v.has("apply_opens_at")
          ? `신청 오픈: ${v.time("apply_opens_at", "")}`
          : "신청 일정은 프로그램 화면에서 볼 수 있어요.",
        `바로가기: ${link(programPath(v))}`,
      ],
    }),
  },

  // ───────── 상담·취업 (졸업생) ─────────
  counseling_booked: {
    audience: "graduate",
    event: "상담 예약·변경·취소",
    render: (v, link) => ({
      subject: v.bool("approval_required")
        ? "상담 예약을 받았어요. 상담사 확인 뒤 확정돼요"
        : "상담 예약이 확정됐어요",
      lines: counselingLines(v, link),
    }),
  },
  counseling_approved: {
    audience: "graduate",
    event: "상담 예약·변경·취소",
    render: (v, link) => ({
      subject: "상담 예약이 확정됐어요",
      lines: counselingLines(v, link),
    }),
  },
  counseling_rejected: {
    audience: "graduate",
    event: "상담 예약·변경·취소",
    render: (v, link) => ({
      subject: "상담 예약이 확정되지 않았어요",
      lines: [
        `요청한 일시: ${v.time("scheduled_at", "예약 화면에서 확인해 주세요")}`,
        "다른 시간으로 다시 예약하거나 담당 상담사에게 문의해 주세요.",
        `상담 예약: ${link("/counsel")}`,
      ],
    }),
  },
  counseling_cancelled: {
    audience: "graduate",
    event: "상담 예약·변경·취소",
    render: (v, link) => ({
      subject: "상담 예약을 취소했어요",
      lines: [
        `취소한 일시: ${v.time("scheduled_at", "예약 화면에서 확인해 주세요")}`,
        v.bool("late") ? "시작이 가까워 늦은 취소로 기록됐어요." : "",
        "다른 시간이 필요하면 다시 예약할 수 있어요.",
        `상담 예약: ${link("/counsel")}`,
      ],
    }),
  },
  counseling_cancelled_by_counselor: {
    audience: "graduate",
    event: "상담 예약·변경·취소 (상담사 사정)",
    render: (v, link) => {
      const alts = v
        .list("alternatives")
        .map((a) =>
          a && typeof a === "object" && "starts_at" in a
            ? (a as { starts_at: unknown }).starts_at
            : null,
        )
        .filter((s): s is string => typeof s === "string")
        .slice(0, 3);
      return {
        subject: "상담사 사정으로 상담 예약이 취소됐어요",
        lines: [
          `취소된 일시: ${v.time("scheduled_at", "예약 화면에서 확인해 주세요")}`,
          "불편을 드려 죄송해요.",
          ...(alts.length > 0
            ? [
                "바로 예약할 수 있는 시간:",
                ...alts.map((s) => `· ${new Vars({ t: s }).time("t", s)}`),
              ]
            : []),
          `다시 예약하기: ${link("/counsel")}`,
        ],
      };
    },
  },
  counseling_reminder_day_before: {
    audience: "graduate",
    event: "상담 예약·변경·취소 (상담 전날 18시)",
    render: (v, link) => ({
      subject: v.has("scheduled_at")
        ? `${v.time("scheduled_at", "")}에 상담이 있어요`
        : "내일 상담이 있어요",
      lines: counselingLines(v, link),
    }),
  },
  counseling_reminder_hour_before: {
    audience: "graduate",
    event: "상담 예약·변경·취소 (당일 1시간 전)",
    render: (v, link) => ({
      subject: "곧 상담이 시작돼요",
      lines: counselingLines(v, link),
    }),
  },
  counselor_changed: {
    audience: "graduate",
    event: "담당 상담사 변경",
    render: (v, link) => ({
      subject: "담당 상담사가 바뀌었어요",
      lines: [
        v.has("counselor_name")
          ? `새 담당 상담사는 ${v.str("counselor_name", "")} 선생님이에요.`
          : "새 담당 상담사가 정해졌어요.",
        "지금까지의 기록은 그대로 이어져요.",
        `상담 예약: ${link("/counsel")}`,
      ],
    }),
  },
  employment_rejected: {
    audience: "graduate",
    event: "(없음) 취업 소식 반려",
    render: (v, link) => ({
      subject: "등록한 취업 소식을 한 번 더 확인해 주세요",
      lines: [
        "담당 상담사가 등록한 내용을 확인하지 못했어요.",
        v.has("reason") ? `상담사 메모: ${v.str("reason", "")}` : "",
        `다시 등록하기: ${link("/employment")}`,
      ],
    }),
  },

  // 일괄 연락 (staff-core send_bulk_message): 상담사가 고른 문구를 payload로 받는다
  bulk_message: {
    audience: "graduate",
    event: "(없음) 상담사 일괄 연락",
    render: (v, link) => ({
      subject: v.str("subject", "담당 상담사가 소식을 보냈어요"),
      lines: [
        ...v.str("body", "담당 상담사가 보낸 소식이 있어요.").split("\n"),
        v.has("counselor_name")
          ? `담당 상담사 ${v.str("counselor_name", "")} 드림`
          : "",
        `상담 예약: ${link("/counsel")}`,
      ],
    }),
  },

  // ───────── 상담사·관리자 ─────────
  no_response_flag: {
    audience: "staff",
    event: "무응답 표시",
    render: (v, link) => ({
      subject: "[무응답] 오래 응답이 없는 졸업생이 있어요",
      lines: [
        v.has("count")
          ? `무응답 ${v.num("count") ?? 0}명`
          : "대시보드에서 무응답 졸업생을 확인해 주세요.",
        `대시보드: ${link("/staff/dashboard")}`,
      ],
    }),
  },
  risk_urgent: {
    audience: "staff",
    event: "긴급 등급 진입",
    render: (v, link) => ({
      subject: "[긴급] 담당 졸업생이 긴급 등급이 됐어요",
      lines: [
        v.list("reasons").length > 0
          ? `이유: ${v.list("reasons").map(String).join(", ")}`
          : "",
        `졸업생 상세: ${link(staffGraduatePath(v))}`,
      ],
    }),
  },
  crisis_signal: {
    audience: "staff",
    event: "마음 상태 1 응답·위기 표현",
    render: (v, link) => ({
      subject: "[우선 연락] 담당 졸업생에게 오늘 안에 연락해 주세요",
      lines: [
        "체크인에서 도움이 필요할 수 있는 응답이 있었어요. 같은 영업일 안에 연락하고 결과를 기록해 주세요.",
        `졸업생 상세: ${link(staffGraduatePath(v))}`,
      ],
    }),
  },
  employment_reported: {
    audience: "staff",
    event: "취업 등록 확인 요청",
    render: (v, link) => ({
      subject: "[확인 요청] 담당 졸업생이 취업 소식을 등록했어요",
      lines: [
        v.bool("has_proof") ? "증빙 파일이 함께 올라왔어요." : "",
        `확인하기: ${link(staffGraduatePath(v))}`,
      ],
    }),
  },
  resignation_reported: {
    audience: "staff",
    event: "(없음) 퇴사 입력 → 담당 상담사 알림 (예외 상황 표)",
    render: (v, link) => ({
      subject: "[알림] 담당 졸업생이 퇴사 소식을 알렸어요",
      lines: [
        "관리 상태가 활동 중으로 돌아갔어요. 다음 연락을 계획해 주세요.",
        `졸업생 상세: ${link(staffGraduatePath(v))}`,
      ],
    }),
  },
  counseling_booked_staff: {
    audience: "staff",
    event: "상담 예약·변경·취소",
    render: (v, link) => ({
      subject: `[상담 예약] ${v.time("scheduled_at", "새 상담")}`,
      lines: [
        `일시: ${v.time("scheduled_at", "-")}`,
        COUNSELING_CHANNEL[v.str("channel", "")]
          ? `방식: ${COUNSELING_CHANNEL[v.str("channel", "")]}`
          : "",
        `졸업생 상세: ${link(staffGraduatePath(v))}`,
      ],
    }),
  },
  counseling_approval_requested: {
    audience: "staff",
    event: "상담 예약·변경·취소 (상담사 승인 필요)",
    render: (v, link) => ({
      subject: "[승인 요청] 상담 예약을 확인해 주세요",
      lines: [
        `일시: ${v.time("scheduled_at", "-")}`,
        "최근 노쇼 기록이 있어 승인해야 예약이 확정돼요.",
        `졸업생 상세: ${link(staffGraduatePath(v))}`,
      ],
    }),
  },
  counseling_cancelled_staff: {
    audience: "staff",
    event: "상담 예약·변경·취소",
    render: (v, link) => ({
      subject: `[상담 취소] ${v.time("scheduled_at", "예약된 상담")}`,
      lines: [
        v.bool("late") ? "시작이 가까워 늦은 취소로 기록됐어요." : "",
        `졸업생 상세: ${link(staffGraduatePath(v))}`,
      ],
    }),
  },
  counseling_contact_requested: {
    audience: "staff",
    event: "(없음) 긴급 졸업생의 상담 예약 시도 (상담 예약 상세)",
    render: (v, link) => ({
      subject: "[오늘 연락] 담당 졸업생이 상담을 원해요",
      lines: [
        "긴급 등급 졸업생이 상담 예약을 시도했어요. 오늘 안에 먼저 연락해 주세요.",
        `졸업생 상세: ${link(staffGraduatePath(v))}`,
      ],
    }),
  },
  appeal_submitted: {
    audience: "staff",
    event: "(없음) 불참 이의 신청 접수",
    render: (v, link) => ({
      subject: "[이의 신청] 불참 제한 이의 신청이 들어왔어요",
      lines: [
        "증빙을 확인하고 답변해 주세요.",
        `졸업생 상세: ${link(staffGraduatePath(v))}`,
      ],
    }),
  },
  weekly_digest: {
    audience: "staff",
    event: "주간 요약",
    render: (v, link) => ({
      subject: `[주간 요약] 긴급 ${v.num("urgent_count") ?? 0}명 · 무응답 ${v.num("no_response_count") ?? 0}명`,
      lines: [
        `긴급 등급 담당 졸업생: ${v.num("urgent_count") ?? 0}명`,
        `무응답(연락 끊김 기준일 지남): ${v.num("no_response_count") ?? 0}명`,
        `이번 주 상담 예약: ${v.num("counseling_count") ?? 0}건`,
        `이번 주 신청 마감(운영 프로그램): ${v.num("deadline_count") ?? 0}건`,
        `이번 주 할 일: ${v.num("task_count") ?? 0}건`,
        `대시보드: ${link("/staff/dashboard")}`,
      ],
    }),
  },
  monthly_report: {
    audience: "staff",
    event: "월간 보고",
    render: (v, link) => {
      const depts = v.list("departments") as Array<Record<string, unknown>>;
      const programs = v.list("programs") as Array<Record<string, unknown>>;
      const pct = (x: unknown) =>
        typeof x === "number" ? `${Math.round(x * 100)}%` : "-";
      return {
        subject: `[월간 보고] ${v.str("month", "지난달")} 현황`,
        lines: [
          "학과별 현황 (졸업생 / 진행 중 / 취업·종결 / 지난달 체크인)",
          ...depts.map(
            (d) =>
              `· ${String(d.dept ?? "-")}: ${Number(d.graduates ?? 0)} / ${Number(d.in_progress ?? 0)} / ${Number(d.employed_or_closed ?? 0)} / ${Number(d.checked_in ?? 0)}`,
          ),
          "",
          "프로그램별 경쟁률·수료율",
          ...(programs.length === 0
            ? ["· 지난달 마감·종료한 프로그램이 없어요"]
            : programs.map(
                (p) =>
                  `· ${String(p.title ?? "-")}: 신청 ${Number(p.applied ?? 0)} / 정원 ${Number(p.capacity ?? 0)} (경쟁률 ${p.ratio ?? "-"}), 수료율 ${pct(p.completion_rate)}`,
              )),
          `통계 화면: ${link("/staff/stats")}`,
        ],
      };
    },
  },
  // 확장 X5: 매월 1일 학과 리포트. 교수는 학과별(payload.dept), 관리자는 달마다 한 번(payload.dept_count)
  dept_report: {
    audience: "staff",
    event: "(없음) 학과 리포트 도착",
    render: (v, link) => {
      const month = v.str("month", "지난달");
      const dept = v.str("dept", "");
      const query = dept
        ? `?dept=${encodeURIComponent(dept)}&month=${encodeURIComponent(month)}`
        : "";
      return {
        subject: dept
          ? `[학과 리포트] ${dept} ${month} 리포트가 준비됐어요`
          : `[학과 리포트] ${month} 학과 리포트 ${v.num("dept_count") ?? 0}개가 준비됐어요`,
        lines: [
          "개인을 알아볼 수 없는 학과 집계만 담았고, 5명 미만인 칸은 가렸어요.",
          `리포트 보기: ${link(`/staff/reports${query}`)}`,
        ],
      };
    },
  },
  crisis_followup_missing: {
    audience: "staff",
    event: "위기 연락 미기록",
    render: (v, link) => ({
      subject: "[확인 필요] 위기 신호 뒤 연락 결과가 기록되지 않았어요",
      lines: [
        `신호 시각: ${v.time("signal_at", "-")}`,
        v.has("counselor_name")
          ? `담당 상담사: ${v.str("counselor_name", "")}`
          : "담당 상담사: 미지정",
        `졸업생 상세: ${link(staffGraduatePath(v))}`,
      ],
    }),
  },
  job_failed: {
    audience: "staff",
    event: "(시스템) 예약 작업 실패",
    render: (v, link) => ({
      subject: `[작업 실패] ${v.str("job_name", "예약 작업")}`,
      lines: [
        `오류: ${v.str("error", "-")}`,
        "시스템 메뉴에서 기록을 보고 다시 실행해 주세요.",
        `시스템: ${link("/staff/system")}`,
      ],
    }),
  },

  // ───────── X4 프로그램 평가·사후관리 ─────────
  program_survey: {
    audience: "graduate",
    event: "프로그램 만족도 설문",
    render: (v, link) => ({
      subject: `${v.str("program_title", "참여한 프로그램")}, 어떠셨어요?`,
      lines: [
        "세 가지만 물어볼게요. 1분이면 돼요.",
        "보내 주신 의견은 다음 회차를 준비하는 데 써요.",
        v.has("closes_at")
          ? `답할 수 있는 때: ${v.time("closes_at", "")}까지`
          : "",
        `설문하기: ${link(v.has("application_id") ? `/surveys/${v.str("application_id", "")}` : "/notifications")}`,
      ],
    }),
  },
  followup_due: {
    audience: "graduate",
    event: "사후관리 적응 체크",
    render: (v, link) => {
      const months = v.num("milestone");
      return {
        subject: months
          ? `입사 ${months}개월, 회사 생활은 어떠세요?`
          : "회사 생활은 어떠세요?",
        lines: [
          "두세 가지만 짧게 물어볼게요. 답은 담당 상담사만 봐요.",
          v.has("closes_at")
            ? `답할 수 있는 때: ${v.time("closes_at", "")}까지`
            : "",
          `답하기: ${link("/followup")}`,
          "이 연락을 원하지 않으면 같은 화면에서 끌 수 있어요.",
        ],
      };
    },
  },
  // 확장 X3 재학생 연계 · X8 외부 지원사업 연계
  ...EXT_STUDENTS_TEMPLATES,
  // 확장 B~D: 각 확장이 만든 템플릿 파일
  ...EXT_COMMUNITY_TEMPLATES,
  ...PARTNER_TEMPLATES,
  ...MENTORING_TEMPLATES,
  ...EXT_DOCUMENTS_TEMPLATES,
  ops_error_alert: {
    audience: "staff",
    event: "(시스템) 같은 서버 오류 10분 안 5번 넘게",
    render: (v, link) => ({
      subject: `[오류 알림] 같은 서버 오류가 ${v.num("window_minutes") ?? 10}분 동안 ${v.num("count") ?? "여러"}번 났어요`,
      lines: [
        `위치: ${v.str("source", "-")}`,
        `오류: ${v.str("message", "-")}`,
        `처음: ${v.time("first_at", "-")} / 마지막: ${v.time("last_at", "-")}`,
        `오류 번호: ${v.str("fingerprint", "-")}`,
        "Vercel 로그에서 같은 시각의 기록을 확인해 주세요. 신청 오픈 중이면 장애 대응 절차를 따르세요.",
        `시스템: ${link("/staff/system")}`,
      ],
    }),
  },
  access_review_due: {
    audience: "staff",
    event: "(시스템) 분기 권한 점검",
    render: (v, link) => ({
      subject: `[권한 점검] ${v.str("quarter", "이번 분기")} 계정 권한을 점검해 주세요`,
      lines: [
        `비활성화했는데 담당이 남은 계정: ${v.num("deactivated_with_access") ?? 0}개`,
        `${v.num("inactive_days") ?? 90}일 넘게 로그인하지 않은 상담사·관리자: ${v.num("inactive_staff") ?? 0}명`,
        "그만둔 상담사 계정은 비활성화하고 담당 졸업생을 옮겨 주세요.",
        `점검 화면: ${link("/staff/system/access-review")}`,
      ],
    }),
  },
};

const DEFAULT_TEMPLATES: Record<Audience, TemplateDef> = {
  graduate: {
    audience: "graduate",
    event: "(기본)",
    render: (_v, link) => ({
      subject: "잇다에서 새 소식을 알려 드려요",
      lines: ["확인할 소식이 있어요.", `알림함: ${link("/notifications")}`],
    }),
  },
  staff: {
    audience: "staff",
    event: "(기본)",
    render: (_v, link) => ({
      subject: "[잇다] 새 알림이 있어요",
      lines: ["확인할 알림이 있어요.", `대시보드: ${link("/staff/dashboard")}`],
    }),
  },
};

export function hasTemplate(type: string): boolean {
  return Object.hasOwn(TEMPLATES, type);
}

export function settingsUrl(appUrl: string, type: string): string {
  return `${trimSlash(appUrl)}/settings?type=${encodeURIComponent(type)}`;
}

const trimSlash = (url: string) => url.replace(/\/+$/, "");

export const FOOTER_LINES = (appUrl: string, type: string) => [
  "—",
  `받을 알림은 수신 설정에서 종류별로 끌 수 있어요: ${settingsUrl(appUrl, type)}`,
  "이 메일은 보내기 전용이에요.",
];

/** 알림 한 건을 메일로 만든다. type에 맞는 템플릿이 없으면 받는 사람 역할에 맞는 기본 템플릿을 쓴다. */
export function renderEmail(
  type: string,
  payload: Payload | null | undefined,
  ctx: TemplateContext,
): RenderedEmail {
  const found = hasTemplate(type) ? TEMPLATES[type] : null;
  const fallbackAudience: Audience =
    ctx.recipientRole === "counselor" ||
    ctx.recipientRole === "admin" ||
    ctx.recipientRole === "professor" ||
    ctx.recipientRole === "partner"
      ? "staff"
      : "graduate";
  const def = found ?? DEFAULT_TEMPLATES[fallbackAudience];
  const link = (path: string) => `${trimSlash(ctx.appUrl)}${path}`;
  const vars = new Vars(payload ?? {});
  let body = def.render(vars, link);
  if (ctx.override) {
    const values = {
      name: ctx.recipientName,
      program: vars.str("program_title", ""),
    };
    const lines = fillTemplateVars(ctx.override.body, values).split(/\r?\n/);
    const url = firstUrl(body.lines);
    if (url && !firstUrl(lines)) lines.push("", `바로 가기: ${url}`);
    body = {
      subject: fillTemplateVars(ctx.override.subject, values)
        .replace(/\s+/g, " ")
        .trim(),
      lines,
    };
  }

  const name = ctx.recipientName?.trim();
  const greeting =
    name && def.audience === "graduate" ? `${name}님, 안녕하세요.` : null;
  const lines = [
    ...(greeting ? [greeting, ""] : []),
    ...body.lines.filter((l) => l !== ""),
    "",
    ...FOOTER_LINES(ctx.appUrl, type),
  ];
  const text = lines.join("\n");
  return {
    template: found ? type : `default.${def.audience}`,
    audience: def.audience,
    subject: body.subject,
    text,
    html: toHtml(lines),
    usedDefault: !found,
    overridden: Boolean(ctx.override),
  };
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const URL_RE = /(https?:\/\/[^\s<]+)/g;

function toHtml(lines: string[]): string {
  const body = lines
    .map((line) =>
      escapeHtml(line).replace(URL_RE, (url) => `<a href="${url}">${url}</a>`),
    )
    .join("<br>\n");
  return `<!doctype html><html lang="ko"><body style="font-family:sans-serif;line-height:1.6">${body}</body></html>`;
}
