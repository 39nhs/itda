/**
 * 화면 문구 도우미.
 *
 * 문구는 `messages/ko.json`과 영역별 `messages/ko/*.json`(`messages/ko.ts`가 합침)에 키로 모은다 (설계서 "문구 가이드" > 다국어).
 * - `staff.*` 키는 상담사·관리자 화면 문구, 나머지 키는 졸업생에게 보일 수 있는 문구로 본다.
 * - 서버·클라이언트 컴포넌트 어디서나 쓸 수 있다 (JSON을 번들에 넣는다).
 * - 영어 화면(확장 X13): 같은 구조의 `messages/en.json` + `messages/en/*.json`(`messages/en.ts`가 합침).
 *   - `t(key, values)`는 지금처럼 한국어다 (기본 locale ko). 상담사·관리자 화면은 이것만 쓴다.
 *   - `translate(locale, key, values)` / `createT(locale)`: locale을 받는 버전. 영어에 없는 키는 한국어로 대체한다.
 *   - 졸업생 서버 컴포넌트는 `const t = await getT()`(lib/i18n-server.ts), 클라이언트 컴포넌트는
 *     `const t = useT()`(lib/i18n-client.tsx)로 요청 단위 locale이 묶인 t를 얻는다. 호출 모양은 `t(key, values)` 그대로다.
 */
import ko, { type KoMessages } from "@/messages/ko";
import en from "@/messages/en";
import { DEFAULT_LOCALE, type Locale } from "@/lib/locale";

export { DEFAULT_LOCALE, LOCALES, isLocale, type Locale } from "@/lib/locale";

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

/** locale별 문구 나무. 영어는 한국어보다 키가 적을 수 있다. */
const CATALOGS: Record<Locale, unknown> = { ko, en };

function lookupIn(catalog: unknown, key: string): string | undefined {
  let node: unknown = catalog;
  for (const part of key.split(".")) {
    if (node === null || typeof node !== "object" || !Object.hasOwn(node, part))
      return undefined;
    node = (node as Record<string, unknown>)[part];
  }
  return typeof node === "string" ? node : undefined;
}

/** locale에서 찾고, 없으면 한국어로 대체한다. */
function lookup(
  key: string,
  locale: Locale = DEFAULT_LOCALE,
): string | undefined {
  if (locale !== DEFAULT_LOCALE) {
    const found = lookupIn(CATALOGS[locale], key);
    if (found !== undefined) return found;
  }
  return lookupIn(CATALOGS[DEFAULT_LOCALE], key);
}

/** `{이름}` 자리에 값을 넣는다. 값이 없는 자리는 그대로 둔다. */
export function interpolate(template: string, values?: MessageValues): string {
  if (!values) return template;
  return template.replace(/\{(\w+)\}/g, (whole, name: string) =>
    Object.hasOwn(values, name) ? String(values[name]) : whole,
  );
}

/** locale을 받는 t. 영어에 없는 키는 한국어 문구를 돌려준다. */
export function translate(
  locale: Locale,
  key: MessageKey,
  values?: MessageValues,
): string {
  const value = lookup(key, locale);
  return value === undefined ? key : interpolate(value, values);
}

/** locale이 묶인 t. `t.locale`로 날짜 표시(lib/datetime.ts) 같은 곳에 locale을 넘긴다. */
export type T = ((key: MessageKey, values?: MessageValues) => string) & {
  readonly locale: Locale;
};

const boundT = new Map<Locale, T>();

/** locale이 묶인 t를 만든다. 같은 locale이면 같은 함수를 돌려준다 (React 의존성 배열에 넣어도 안전). */
export function createT(locale: Locale): T {
  let fn = boundT.get(locale);
  if (!fn) {
    fn = Object.assign(
      (key: MessageKey, values?: MessageValues) =>
        translate(locale, key, values),
      { locale },
    );
    boundT.set(locale, fn);
  }
  return fn;
}

/**
 * 키로 문구를 찾는다 (한국어). 없는 키면 키 이름을 그대로 돌려줘 화면이 깨지지 않게 한다
 * (타입 검사로 대부분 막히므로 런타임에는 거의 일어나지 않는다).
 * locale이 묶인 t와 같은 모양이라 `t.locale`은 "ko"다. lib의 문구 도우미는 마지막 인자
 * `t: T = koT`로 locale이 묶인 t를 받을 수 있다.
 */
export const t: T = createT(DEFAULT_LOCALE);

/** `t`의 다른 이름. lib 도우미가 `t` 인자의 기본값으로 쓴다 (이름이 겹치지 않게). */
export const koT: T = t;

export function hasMessage(key: string): boolean {
  return lookup(key) !== undefined;
}

/** 해당 locale 파일에 그 키가 직접 있는지 (한국어 대체 없이). 번역 누락 검사에 쓴다. */
export function hasOwnMessage(locale: Locale, key: string): boolean {
  return lookupIn(CATALOGS[locale], key) !== undefined;
}

/**
 * 모든 문구를 `{ key, value }` 목록으로 편다. 금지어 검사와 번역 누락 검사에 쓴다.
 * locale을 주면 그 locale 파일에 실제로 있는 문구만 편다 (한국어 대체 없이).
 */
export function listMessages(
  locale: Locale = DEFAULT_LOCALE,
): { key: string; value: string }[] {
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
  walk(CATALOGS[locale], "");
  return out;
}

// ---------------------------------------------------------------------------
// 번역 범위와 누락 검사
// ---------------------------------------------------------------------------

/** 영어로 옮기는 키: 졸업생에게 보이는 문구. `staff.*`는 한국어 그대로 둔다. */
export function isTranslatableKey(key: string): boolean {
  return /^(graduate|common|auth)\./.test(key);
}

export type TranslationReport = {
  /** 한국어에만 있는 졸업생용 키 (영어 화면에서 한국어로 대체되어 보인다). 경고. */
  missing: string[];
  /** 영어에만 있는 키 (한국어 키 이름이 바뀌었거나 오타). 경고. */
  extra: string[];
  /** 자리표시자(`{이름}`)가 한국어와 다른 키. 영어 화면에 `{이름}`이 그대로 보이므로 오류. */
  placeholderMismatch: string[];
  /** 옮길 대상 키 수와 옮긴 키 수. */
  total: number;
  translated: number;
};

const placeholdersOf = (s: string) =>
  [...s.matchAll(/\{(\w+)\}/g)]
    .map((m) => m[1])
    .sort()
    .join(",");

/** 한국어와 다른 locale의 문구를 견준다. 다른 작업자가 한국어 키를 계속 더하므로 누락은 경고로만 쓴다. */
export function translationReport(
  locale: Exclude<Locale, "ko">,
): TranslationReport {
  const koMap = new Map(listMessages("ko").map((m) => [m.key, m.value]));
  const target = listMessages(locale);
  const targetMap = new Map(target.map((m) => [m.key, m.value]));
  const scope = [...koMap.keys()].filter(isTranslatableKey);
  const missing = scope.filter((k) => !targetMap.has(k));
  const extra = target
    .map((m) => m.key)
    .filter((k) => !koMap.has(k) || !isTranslatableKey(k));
  const placeholderMismatch = target
    .filter((m) => koMap.has(m.key))
    .filter(
      (m) => placeholdersOf(m.value) !== placeholdersOf(koMap.get(m.key)!),
    )
    .map((m) => m.key);
  return {
    missing,
    extra,
    placeholderMismatch,
    total: scope.length,
    translated: scope.length - missing.length,
  };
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

/**
 * 영어 졸업생 화면에 쓰지 않는 말 (문구 가이드 금지어를 영어로 옮긴 것, 임의로 정함).
 * 대소문자를 가리지 않는다.
 */
export const GRADUATE_BANNED_TERMS_EN = [
  "unemployed",
  "unemployment",
  "jobless",
  "at risk",
  "at-risk",
  "risk level",
  "vulnerable",
  "hurry",
  "don't miss",
  "last chance",
  "rejected",
  "!!!",
] as const;

/** 영어 문구에 들어 있는 금지어를 돌려준다. */
export function findBannedTermsEn(text: string): string[] {
  const haystack = text.toLowerCase().replace(/\s+/g, " ");
  return GRADUATE_BANNED_TERMS_EN.filter((term) => haystack.includes(term));
}
