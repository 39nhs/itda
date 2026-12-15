/**
 * 졸업생 FAQ (설계서 "졸업생 FAQ" 12문항). 도움말 화면과 신청 화면의 물음표 버튼이 같이 쓴다.
 *
 * 숫자(참여 확정 48시간, 선발형 동시 신청 3개, 자유 취소 3일, 탈퇴 뒤 파일 보관 6개월)는 규칙 설정값에서 읽어 넣는다.
 * 관리자가 설정값을 바꾸면 FAQ도 함께 바뀐다.
 */
import { fileKeepMonths } from "@/lib/support/rules";
import { koT, type MessageKey, type T } from "@/lib/i18n";

export const FAQ_IDS = [
  "ratio",
  "selectionTypes",
  "waitlist",
  "selected",
  "selectiveLimit",
  "cancel",
  "myScore",
  "checkinRequired",
  "checkinVisibility",
  "stopContact",
  "employed",
  "withdraw",
] as const;
export type FaqId = (typeof FAQ_IDS)[number];

/** FAQ 답에 넣는 규칙 숫자 (settings 키는 lib/data/support.ts의 RULE_SETTING_KEYS) */
export type FaqRuleValues = {
  confirmHours: number;
  selectiveLimit: number;
  cancelDays: number;
  fileMonths: number;
};

/** 답 아래에 붙이는 바로가기 */
const FAQ_LINKS: Partial<Record<FaqId, { href: string; label: MessageKey }>> = {
  myScore: {
    href: "/applications",
    label: "graduate.support.help.links.applications",
  },
  stopContact: {
    href: "/settings",
    label: "graduate.support.help.links.settings",
  },
  employed: {
    href: "/employment",
    label: "graduate.support.help.links.employment",
  },
};

export type FaqItem = {
  id: FaqId;
  question: string;
  answer: string;
  link: { href: string; label: string } | null;
};

export function isFaqId(v: unknown): v is FaqId {
  return typeof v === "string" && (FAQ_IDS as readonly string[]).includes(v);
}

/** FAQ 문항을 만든다. ids를 주면 그 순서대로 그 문항만. `t`는 locale이 묶인 t (기본 한국어). */
export function buildFaqItems(
  rules: FaqRuleValues,
  ids: readonly FaqId[] = FAQ_IDS,
  t: T = koT,
): FaqItem[] {
  const values = {
    confirmHours: rules.confirmHours,
    selectiveLimit: rules.selectiveLimit,
    cancelDays: rules.cancelDays,
    fileMonths: fileKeepMonths(rules.fileMonths),
  };
  return ids.map((id) => {
    const link = FAQ_LINKS[id];
    return {
      id,
      question: t(`graduate.support.help.faq.${id}.q` as MessageKey),
      answer: t(`graduate.support.help.faq.${id}.a` as MessageKey, values),
      link: link ? { href: link.href, label: t(link.label) } : null,
    };
  });
}
