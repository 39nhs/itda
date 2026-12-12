/**
 * 화면 문구 도우미.
 *
 * 문구는 `messages/ko.json`과 영역별 `messages/ko/*.json`(`messages/ko.ts`가 합침)에 키로 모은다 (설계서 "문구 가이드" > 다국어).
 * - `staff.*` 키는 상담사·관리자 화면 문구, 나머지 키는 졸업생에게 보일 수 있는 문구로 본다.
 * - 서버·클라이언트 컴포넌트 어디서나 쓸 수 있다 (JSON을 번들에 넣는다).
 * - 영어 화면(확장)은 같은 구조의 `messages/en.json`을 더하고 locale 인자를 받게 늘린다.
 */
import ko, { type KoMessages } from "@/messages/ko";

export type Messages = KoMessages;

type Join<P extends string, K extends string> = P extends "" ? K : `${P}.${K}`;

/** 문자열 끝 노드까지의 점 경로. 예: "graduate.landing.cta" */
type LeafPaths<T, P extends string = ""> = {
  [K in keyof T & string]: T[K] extends string
    ? Join<P, K>
    : T[K] extends Record<string, unknown>
      ? LeafPaths<T[K], Join<P, K>>
      : never;
}[keyof T & string];

export type MessageKey = LeafPaths<Messages>;

export type MessageValues = Record<string, string | number>;

export const messages: Messages = ko;

function lookup(key: string): string | undefined {
  let node: unknown = messages;
  for (const part of key.split(".")) {
    if (node === null || typeof node !== "object" || !(part in node))
      return undefined;
    node = (node as Record<string, unknown>)[part];
  }
  return typeof node === "string" ? node : undefined;
}

/** `{이름}` 자리에 값을 넣는다. 값이 없는 자리는 그대로 둔다. */
export function interpolate(template: string, values?: MessageValues): string {
  if (!values) return template;
  return template.replace(/\{(\w+)\}/g, (whole, name: string) =>
    Object.hasOwn(values, name) ? String(values[name]) : whole,
  );
}

/**
 * 키로 문구를 찾는다. 없는 키면 키 이름을 그대로 돌려줘 화면이 깨지지 않게 한다
 * (타입 검사로 대부분 막히므로 런타임에는 거의 일어나지 않는다).
 */
export function t(key: MessageKey, values?: MessageValues): string {
  const value = lookup(key);
  return value === undefined ? key : interpolate(value, values);
}

export function hasMessage(key: string): boolean {
  return lookup(key) !== undefined;
}

/** 모든 문구를 `{ key, value }` 목록으로 편다. 금지어 검사와 번역 누락 검사에 쓴다. */
export function listMessages(): { key: string; value: string }[] {
  const out: { key: string; value: string }[] = [];
  const walk = (node: unknown, prefix: string) => {
    if (typeof node === "string") {
      out.push({ key: prefix, value: node });
      return;
    }
    if (node && typeof node === "object") {
      for (const [k, v] of Object.entries(node))
        walk(v, prefix ? `${prefix}.${k}` : k);
    }
  };
  walk(messages, "");
  return out;
}

// ---------------------------------------------------------------------------
// 문구 가이드 금지어
// ---------------------------------------------------------------------------

export type Audience = "graduate" | "staff";

/** 모든 화면에 쓰지 않는 말 (설계서 문구 가이드 "화면에 쓰지 않는 말"). */
export const BANNED_TERMS = [
  "미취업자",
  "장기 미취업",
  "취약",
  "위험군",
  "관리 대상",
] as const;

/**
 * 졸업생 화면과 졸업생에게 가는 메일에 쓰지 않는 말.
 * - "위험도"는 상담사 화면에서만 쓴다.
 * - "미취업"은 졸업생 화면에서 "다음 단계 준비 중" 같은 표현으로 바꾼다.
 * - 나머지는 문구 가이드 표의 "이렇게 쓰지 않음" 예시에서 뽑은 재촉·탓하는 표현이다.
 */
export const GRADUATE_BANNED_TERMS = [
  ...BANNED_TERMS,
  "위험도",
  "미취업",
  "아직 취업하지 못",
  "놓치지 마세요",
  "서두르세요",
  "불합격",
  "!!!",
] as const;

const normalize = (s: string) => s.replace(/\s+/g, "");

/** 문구에 들어 있는 금지어를 돌려준다. 띄어쓰기는 무시한다 ("관리대상"도 찾는다). */
export function findBannedTerms(text: string, audience: Audience): string[] {
  const terms = audience === "staff" ? BANNED_TERMS : GRADUATE_BANNED_TERMS;
  const haystack = normalize(text);
  return terms.filter((term) => haystack.includes(normalize(term)));
}

/** 문구 키가 어느 화면용인지. `staff.`로 시작하는 키만 상담사·관리자용이다. */
export function audienceOfKey(key: string): Audience {
  return key.startsWith("staff.") ? "staff" : "graduate";
}
