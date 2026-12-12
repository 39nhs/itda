/**
 * 알림 종류(notifications.type) → 알림톡 템플릿 매핑 표 (확장 X2).
 *
 * - 설계서 기능 표: 알림톡은 "오픈·결과·대기 승격 알림을 메일보다 빠르게" 전달한다. 그래서 아래 다섯 종류만 둔다 (임의 선택).
 *   표에 없는 종류는 언제나 메일로 보낸다.
 * - templateCode는 카카오 템플릿 심사를 통과한 뒤 받은 코드를 채운다. null이면 그 종류는 메일로 보낸다.
 *   (가짜 어댑터로 시연할 때만 "fake:<종류>" 코드를 쓴다)
 * - 심사에 낼 본문 초안은 messages/ko/ext-integrations.json의 graduate.integrations.alimtalk.drafts.<종류>에 있다.
 *   심사에서 문구가 바뀌면 초안도 같게 고친다 (알림톡은 심사 받은 문구와 글자까지 같아야 보낼 수 있다).
 * - {name} 같은 자리 표기는 우리 쪽 표기다. 업체·카카오의 변수 표기(공식 명세 확인 필요)로 바꾸는 일은 어댑터가 한다.
 */
import { formatKstDateTime } from "@/lib/datetime";
import { t, type MessageKey } from "@/lib/i18n";

export interface AlimtalkTemplate {
  /** 심사 통과 후 받은 템플릿 코드. TODO(심사 후 채움) */
  templateCode: string | null;
  /** 본문 초안 문구 키 */
  draftKey: MessageKey;
  /** payload에서 꺼낼 자리 이름 (name은 받는 사람 이름으로 늘 채운다) */
  variables: readonly string[];
  /** 시각 값이라 한국 시간으로 바꿔 넣을 자리 */
  timeVariables?: readonly string[];
  /** 버튼 링크 경로 */
  linkPath: (payload: Record<string, unknown>) => string;
}

const programOrApplications = (p: Record<string, unknown>) =>
  typeof p.program_id === "string" && p.program_id
    ? `/programs/${p.program_id}`
    : "/applications";

export const ALIMTALK_TEMPLATES: Readonly<Record<string, AlimtalkTemplate>> = {
  apply_open_soon: {
    templateCode: null,
    draftKey: "graduate.integrations.alimtalk.drafts.apply_open_soon",
    variables: ["program_title", "apply_opens_at"],
    timeVariables: ["apply_opens_at"],
    linkPath: programOrApplications,
  },
  application_result: {
    templateCode: null,
    draftKey: "graduate.integrations.alimtalk.drafts.application_result",
    variables: ["program_title"],
    linkPath: () => "/applications",
  },
  waitlist_promoted: {
    templateCode: null,
    draftKey: "graduate.integrations.alimtalk.drafts.waitlist_promoted",
    variables: ["program_title", "confirm_due_at"],
    timeVariables: ["confirm_due_at"],
    linkPath: () => "/applications",
  },
  selection_result: {
    templateCode: null,
    draftKey: "graduate.integrations.alimtalk.drafts.selection_result",
    variables: ["program_title"],
    linkPath: () => "/applications",
  },
  confirm_due_soon: {
    templateCode: null,
    draftKey: "graduate.integrations.alimtalk.drafts.confirm_due_soon",
    variables: ["program_title", "confirm_due_at"],
    timeVariables: ["confirm_due_at"],
    linkPath: () => "/applications",
  },
};

export const ALIMTALK_TYPES = Object.keys(ALIMTALK_TEMPLATES);

/** 보낼 수 있는 템플릿 코드. 가짜 어댑터는 심사 전에도 "fake:<종류>"로 보낸다 */
export function templateCodeFor(
  type: string,
  provider: string | null,
): string | null {
  const tpl = Object.hasOwn(ALIMTALK_TEMPLATES, type)
    ? ALIMTALK_TEMPLATES[type]
    : null;
  if (!tpl) return null;
  if (tpl.templateCode) return tpl.templateCode;
  return provider === "fake" ? `fake:${type}` : null;
}

function valueOf(raw: unknown, isTime: boolean): string {
  if (raw === null || raw === undefined) return "";
  if (isTime && (typeof raw === "string" || typeof raw === "number")) {
    const d = new Date(raw);
    if (!Number.isNaN(d.getTime())) return formatKstDateTime(d);
  }
  return String(raw);
}

/** 매핑 표 + 알림 payload → 변수·본문·링크. 표에 없는 종류면 null */
export function buildAlimtalkContent(
  type: string,
  payload: Record<string, unknown> | null,
  recipientName: string | null,
  appUrl: string,
): { variables: Record<string, string>; text: string; linkUrl: string } | null {
  if (!Object.hasOwn(ALIMTALK_TEMPLATES, type)) return null;
  const tpl = ALIMTALK_TEMPLATES[type];
  const p = payload ?? {};
  const variables: Record<string, string> = {
    name:
      recipientName?.trim() || t("graduate.integrations.alimtalk.defaultName"),
  };
  for (const key of tpl.variables) {
    variables[key] = valueOf(p[key], tpl.timeVariables?.includes(key) ?? false);
    if (!variables[key])
      variables[key] = t("graduate.integrations.alimtalk.blankValue");
  }
  const text = t(tpl.draftKey, variables);
  const linkUrl = `${appUrl.replace(/\/+$/, "")}${tpl.linkPath(p)}`;
  return { variables, text, linkUrl };
}
