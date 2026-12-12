/**
 * 확장 X7 스터디·동료 그룹, 동기부여 장치 메일 템플릿.
 * lib/notify/templates.ts의 TEMPLATES에 펼쳐 넣는다 (`...EXT_COMMUNITY_TEMPLATES`, 합치는 사람이 등록).
 * 같은 규칙: 재촉하지 않고 다음 행동 하나, 금지어 없음, 비교·순위·연속 기록 끊김 안내 없음.
 * type 목록은 PR 설명의 표 (docs/notification-types.md에 옮겨 적는다).
 */
import type { Vars } from "./templates";

type Link = (path: string) => string;

type ExtTemplate = {
  audience: "graduate" | "staff";
  /** 설계서 이벤트 이름 (알림 정책 표에 없으면 괄호에 근거) */
  event: string;
  render(v: Vars, link: Link): { subject: string; lines: string[] };
};

const groupPath = (v: Vars) =>
  v.has("group_id") ? `/groups/${v.str("group_id", "")}` : "/groups";

export const EXT_COMMUNITY_TEMPLATES: Record<string, ExtTemplate> = {
  study_join_requested: {
    audience: "graduate",
    event: '(없음) 스터디 그룹 "비공개 그룹은 개설자 승인"',
    render: (v, link) => ({
      subject: `${v.str("group_name", "스터디 그룹")}에 가입 신청이 왔어요`,
      lines: [
        "함께하고 싶다는 신청이 왔어요. 그룹 화면에서 함께할지 정해 주세요.",
        `신청 보기: ${link(groupPath(v))}`,
      ],
    }),
  },
  study_join_approved: {
    audience: "graduate",
    event: '(없음) 스터디 그룹 "비공개 그룹은 개설자 승인"',
    render: (v, link) => ({
      subject: `${v.str("group_name", "스터디 그룹")}에 함께하게 됐어요`,
      lines: [
        "개설자가 가입을 받아들였어요. 이번 주 출석과 한 줄 진행 상황을 남겨 보세요.",
        `그룹 보기: ${link(groupPath(v))}`,
      ],
    }),
  },
  study_group_dormant: {
    audience: "graduate",
    event:
      '(없음) 스터디 그룹 "4주 동안 출석 기록이 없으면 휴면 처리, 멤버에게 해산 여부 묻기"',
    render: (v, link) => ({
      subject: `${v.str("group_name", "스터디 그룹")}, 계속 함께할까요?`,
      lines: [
        `${v.str("weeks", "몇")}주 동안 그룹 출석이 없어 쉬는 중으로 바뀌었어요.`,
        '계속하고 싶으면 "계속할게요"를, 이제 마무리해도 괜찮으면 "해산해도 괜찮아요"를 눌러 주세요. 출석을 남겨도 다시 활동해요.',
        `답하러 가기: ${link(groupPath(v))}`,
      ],
    }),
  },
  cheer_message: {
    audience: "graduate",
    event:
      '(없음) 동기부여 장치 "수료·면접 진행 때 상담사가 짧은 메시지를 보낼 수 있음"',
    render: (v, link) => {
      const from = v.has("counselor_name")
        ? `${v.str("counselor_name", "")} 상담사`
        : "담당 상담사";
      const occasion = v.str("occasion", "");
      return {
        subject:
          occasion === "completion"
            ? `${from}가 수료를 축하하는 메시지를 보냈어요`
            : `${from}가 응원 메시지를 보냈어요`,
        lines: [
          ...(occasion === "completion" && v.has("program_title")
            ? [`${v.str("program_title", "")} 수료를 축하해요.`]
            : []),
          ...(v.has("message") ? [`"${v.str("message", "")}"`] : []),
          `내 진행 보기: ${link("/me/progress")}`,
        ],
      };
    },
  },
};
