/**
 * 확장 X12 동문 멘토링 메일 템플릿.
 * 합칠 때 lib/notify/templates.ts의 TEMPLATES에 펼쳐 넣고, docs/notification-types.md에 type 행을 더한다
 * (이 PR은 공용 파일을 고치지 않는다 — PR 설명의 알림 type 표 참고).
 * 같은 규칙: 재촉하지 않고 다음 행동 하나, 졸업생 메일 금지어 없음, 시각은 KST, 상대 연락처는 넣지 않는다.
 */
import { formatKstShort, toDate } from "@/lib/datetime";
import type { Vars } from "./templates";

type Link = (path: string) => string;

type MentoringTemplate = {
  audience: "graduate" | "staff";
  /** 설계서 근거 (알림 정책 표의 "멘토링 수락·일정" 또는 동문 멘토링 매칭 표) */
  event: string;
  render(v: Vars, link: Link): { subject: string; lines: string[] };
};

const TOPIC: Record<string, string> = {
  job_intro: "직무 소개",
  documents: "서류",
  interview: "면접",
  job_change: "이직",
};

function slotText(s: unknown): string | null {
  if (typeof s !== "string") return null;
  try {
    return formatKstShort(toDate(s));
  } catch {
    return null;
  }
}

function topic(v: Vars): string {
  return TOPIC[v.str("topic", "")] ?? "멘토링";
}

export const MENTORING_TEMPLATES: Record<string, MentoringTemplate> = {
  mentor_invited: {
    audience: "graduate",
    event: '동문 멘토링 "진로취업지원팀이 초대한 동문"',
    render: (_v, link) => ({
      subject: "후배와 30분 이야기해 주실 수 있을까요",
      lines: [
        "진로취업지원팀이 동문 멘토로 초대했어요.",
        "한 달에 몇 번, 30분씩 화상으로 후배의 질문에 답해 주시면 돼요. 연락처는 서로 공개되지 않아요.",
        `멘토 프로필 채우기: ${link("/mentoring/me")}`,
      ],
    }),
  },
  mentor_registration_pending: {
    audience: "staff",
    event: '동문 멘토링 "재직 확인은 상담사가 승인"',
    render: (_v, link) => ({
      subject: "[멘토링] 멘토 재직 확인 요청이 들어왔어요",
      lines: [
        "담당 졸업생이 멘토 프로필을 보냈어요. 재직 사실을 확인한 뒤 승인하거나 반려해 주세요.",
        `동문 멘토링 관리: ${link("/staff/mentoring")}`,
      ],
    }),
  },
  mentor_reviewed: {
    audience: "graduate",
    event: '동문 멘토링 "재직 확인은 상담사가 승인"',
    render: (v, link) =>
      v.bool("approved")
        ? {
            subject: "멘토 활동을 시작할 수 있어요",
            lines: [
              "재직 확인이 끝났어요. 이제 후배의 신청을 받을 수 있어요.",
              `멘토 화면: ${link("/mentoring/me")}`,
            ],
          }
        : {
            subject: "멘토 프로필을 한 번 더 확인해 주세요",
            lines: [
              "재직 확인이 되지 않았어요.",
              ...(v.has("note") ? [`상담사 메모: ${v.str("note", "")}`] : []),
              `프로필 고치기: ${link("/mentoring/me")}`,
            ],
          },
  },
  mentor_request_received: {
    audience: "graduate",
    event: '동문 멘토링 "멘토가 7일 안에 수락·거절"',
    render: (v, link) => ({
      subject: `${topic(v)} 이야기를 듣고 싶은 후배가 있어요`,
      lines: [
        `주제: ${topic(v)}`,
        `답할 수 있는 기한: ${v.time("expires_at", "7일 안")}`,
        "질문 3개를 보고 수락하거나, 어려우면 거절해 주세요.",
        `받은 신청 보기: ${link("/mentoring/me")}`,
      ],
    }),
  },
  mentor_request_answered: {
    audience: "graduate",
    event: '알림 정책 "멘토링 수락·일정"',
    render: (v, link) =>
      v.bool("accepted")
        ? {
            subject: "멘토가 대화 신청을 받았어요",
            lines: [
              `주제: ${topic(v)}`,
              "멘토가 가능한 시간 3개를 보내면 하나를 골라 주세요.",
              `내 신청 보기: ${link("/mentoring/requests")}`,
            ],
          }
        : {
            subject: "이번에는 멘토가 대화가 어렵대요",
            lines: [
              "다른 멘토에게 신청해 볼 수 있어요.",
              `멘토 찾기: ${link("/mentoring")}`,
            ],
          },
  },
  mentor_request_expired: {
    audience: "graduate",
    event: '동문 멘토링 "멘토가 7일 안에 수락·거절" (기한 지남)',
    render: (_v, link) => ({
      subject: "멘토링 신청이 기한을 넘겨 마감됐어요",
      lines: [
        "멘토가 7일 안에 답하지 못했어요. 다른 멘토에게 다시 신청해 볼 수 있어요.",
        `멘토 찾기: ${link("/mentoring")}`,
      ],
    }),
  },
  mentor_request_cancelled: {
    audience: "graduate",
    event: "동문 멘토링 (신청 취소)",
    render: (v, link) => ({
      subject: "멘토링 일정이 취소됐어요",
      lines: [
        `주제: ${topic(v)}`,
        `멘토링 화면: ${link("/mentoring/requests")}`,
      ],
    }),
  },
  mentor_slots_proposed: {
    audience: "graduate",
    event: '알림 정책 "멘토링 수락·일정" (멘토가 시간 3개 제시)',
    render: (v, link) => {
      const slots = v
        .list("slots")
        .map(slotText)
        .filter((s): s is string => s !== null);
      return {
        subject: "멘토가 대화할 수 있는 시간을 보냈어요",
        lines: [
          ...slots.map((s) => `· ${s}`),
          "편한 시간 하나를 골라 주세요.",
          `시간 고르기: ${link("/mentoring/requests")}`,
        ],
      };
    },
  },
  mentor_session_scheduled: {
    audience: "graduate",
    event: '알림 정책 "멘토링 수락·일정" (일정 확정, 화상 링크)',
    render: (v, link) => ({
      subject: `멘토링 일정이 정해졌어요: ${v.time("scheduled_at", "일정 확인")}`,
      lines: [
        `일시: ${v.time("scheduled_at", "멘토링 화면에서 확인해 주세요")} (30분)`,
        v.has("video_url")
          ? `화상 링크: ${v.str("video_url", "")}`
          : "화상 링크는 진로취업지원팀이 따로 안내해 드려요.",
        `멘토링 화면: ${link(v.str("role", "") === "mentor" ? "/mentoring/me" : "/mentoring/requests")}`,
      ],
    }),
  },
  mentor_review_due: {
    audience: "graduate",
    event: '동문 멘토링 "대화 후 양쪽 모두 3문항 별점 + 한 줄"',
    render: (v, link) => ({
      subject: "멘토링 대화는 어떠셨나요",
      lines: [
        "1분이면 끝나는 후기를 남겨 주세요. 상대에게는 보이지 않아요.",
        `후기 남기기: ${link(v.str("role", "") === "mentor" ? "/mentoring/me" : "/mentoring/requests")}`,
      ],
    }),
  },
  mentor_match_stopped: {
    audience: "graduate",
    event: '동문 멘토링 "신고 접수 즉시 해당 매칭 중단"',
    render: (_v, link) => ({
      subject: "멘토링 한 건이 잠시 멈췄어요",
      lines: [
        "진로취업지원팀이 확인할 일이 있어 이 멘토링을 멈췄어요. 확인이 끝나면 따로 안내해 드려요.",
        `멘토링 화면: ${link("/mentoring")}`,
      ],
    }),
  },
  mentor_report_received: {
    audience: "staff",
    event: '동문 멘토링 "신고 → 관리자 검토"',
    render: (_v, link) => ({
      subject: "[멘토링 신고] 검토가 필요해요",
      lines: [
        "멘토링 신고가 들어와 해당 매칭을 멈췄어요. 내용을 확인하고 조치를 정해 주세요.",
        `신고 검토: ${link("/staff/mentoring")}`,
      ],
    }),
  },
};
