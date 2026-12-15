import "server-only";

/**
 * 가명화 (설계서 "AI 사용 설계 > 가명화", 계획서 "AI 처리 흐름" 2~3번).
 *
 * - 전화번호·이메일·학번(·주민등록번호)은 정규식으로 찾아 `[전화1]` 같은 자리표시자로 바꾼다.
 * - 졸업생 이름은 "졸업생"으로 바꾼다. 이 값은 되돌리지 않는다.
 * - 대응표(자리표시자 → 원문)는 이 함수가 돌려준 객체에만 있다. 호출하는 쪽이 요청이
 *   끝날 때까지만 메모리에 들고 있다가 버린다. 어디에도 저장하지 않는다.
 */

export type PiiType = "phone" | "email" | "studentId" | "rrn" | "name";

export interface PseudonymizeOptions {
  /** 졸업생 실명. "졸업생"으로 바뀐다. */
  graduateName?: string;
  /** 졸업생 학번 등 정확히 아는 식별자. 형식과 관계없이 학번 자리표시자로 바뀐다. */
  studentIds?: string[];
  /** 메모에 나올 수 있는 다른 실명(보호자 등). "다른 사람"으로 바뀐다. */
  extraNames?: string[];
}

export interface PseudonymizeResult {
  masked: string;
  /** 자리표시자 → 원문. 요청이 끝나면 버린다. */
  mapping: Map<string, string>;
  counts: Record<PiiType, number>;
}

export interface PiiFinding {
  type: PiiType;
  match: string;
}

export const GRADUATE_ALIAS = "졸업생";
export const OTHER_PERSON_ALIAS = "다른 사람";

const LABELS: Record<Exclude<PiiType, "name">, string> = {
  phone: "전화",
  email: "이메일",
  studentId: "학번",
  rrn: "주민번호",
};

// 순서가 중요하다. 이메일 안의 숫자가 학번으로, 주민번호가 전화번호로 잡히지 않게
// 넓은 패턴부터 바꾼다.
const EMAIL =
  /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
// 주민등록번호: 6자리-7자리(뒷자리 첫 숫자 1~8).
const RRN = /(?<!\d)\d{6}[-\s]?[1-8]\d{6}(?!\d)/g;
// 휴대전화·지역번호·070, +82 표기. 구분자는 -, 공백, 점.
const PHONE =
  /(?<!\d)(?:\+82[-\s.]?|0)(?:1[016789]|2|[3-6][1-5]|70|50\d)[-\s.)]?\d{3,4}[-\s.]?\d{4}(?!\d)/g;
// "학번: A2019-0001"처럼 라벨이 붙은 값.
const LABELED_STUDENT_ID =
  /(학번\s*[:：은는이]?\s*)([A-Za-z]{0,2}\d[\d-]{4,}\d)/g;
// 라벨 없는 학번: 19xx/20xx로 시작하는 8~10자리 숫자. 날짜(20240315)도 잡히지만
// 덜 보내는 쪽이 안전하므로 그대로 둔다.
const BARE_STUDENT_ID = /(?<!\d)(?:19|20)\d{6,8}(?!\d)/g;

const HONORIFIC = "(?:\\s?(?:씨|님|학생|군|양|졸업생))";

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** 두 글자 성 (통계청 성씨 가운데 흔한 것, 임의 목록) */
const COMPOUND_SURNAMES = [
  "남궁",
  "황보",
  "제갈",
  "선우",
  "독고",
  "사공",
  "서문",
  "동방",
];

/**
 * 한글 이름을 찾는 패턴.
 * - 글자 사이를 띄어 쓴 것도 잡는다: "김민수", "김 민수", "이 솔", "남궁 민수"
 * - 성 없이 부른 이름은 일반 낱말("지원")과 겹칠 수 있어 호칭이 붙은 경우만 잡는다: "민수 씨"
 *   한 글자 이름("솔 씨")은 앞이 한글이 아닐 때만 잡는다("사진 님"의 "진"은 잡지 않는다).
 */
function namePatterns(fullName: string): RegExp[] {
  const name = fullName.replace(/\s+/g, "");
  if (name.length < 2) return [];
  if (!/^[가-힣]+$/.test(name)) return [new RegExp(escapeRegExp(name), "gi")];

  const patterns = [new RegExp([...name].join("\\s?"), "g")];
  const givenNames = new Set([name.slice(1)]);
  if (name.length >= 3 && COMPOUND_SURNAMES.includes(name.slice(0, 2)))
    givenNames.add(name.slice(2));
  for (const given of [...givenNames].sort((x, y) => y.length - x.length)) {
    const boundary = given.length === 1 ? "(?<![가-힣])" : "";
    patterns.push(new RegExp(`${boundary}${given}(?=${HONORIFIC})`, "g"));
  }
  return patterns;
}

function emptyCounts(): Record<PiiType, number> {
  return { phone: 0, email: 0, studentId: 0, rrn: 0, name: 0 };
}

export function pseudonymize(
  text: string,
  options: PseudonymizeOptions = {},
): PseudonymizeResult {
  const mapping = new Map<string, string>();
  const reverse = new Map<string, string>();
  const counts = emptyCounts();
  const seq: Record<string, number> = {};

  const placeholderFor = (
    type: Exclude<PiiType, "name">,
    original: string,
  ): string => {
    const key = `${type}:${original}`;
    const existing = reverse.get(key);
    if (existing) return existing;
    seq[type] = (seq[type] ?? 0) + 1;
    const placeholder = `[${LABELS[type]}${seq[type]}]`;
    mapping.set(placeholder, original);
    reverse.set(key, placeholder);
    return placeholder;
  };

  const replace = (input: string, re: RegExp, type: Exclude<PiiType, "name">) =>
    input.replace(re, (m) => {
      counts[type] += 1;
      return placeholderFor(type, m);
    });

  let out = text;

  for (const id of options.studentIds ?? []) {
    const trimmed = id.trim();
    if (trimmed.length < 4) continue;
    out = replace(out, new RegExp(escapeRegExp(trimmed), "g"), "studentId");
  }
  out = replace(out, EMAIL, "email");
  out = replace(out, RRN, "rrn");
  out = replace(out, PHONE, "phone");
  out = out.replace(LABELED_STUDENT_ID, (_m, label: string, id: string) => {
    counts.studentId += 1;
    return `${label}${placeholderFor("studentId", id)}`;
  });
  out = replace(out, BARE_STUDENT_ID, "studentId");

  const nameRules: Array<[string | undefined, string]> = [
    [options.graduateName, GRADUATE_ALIAS],
    ...(options.extraNames ?? []).map((n): [string, string] => [
      n,
      OTHER_PERSON_ALIAS,
    ]),
  ];
  for (const [name, alias] of nameRules) {
    if (!name) continue;
    for (const re of namePatterns(name)) {
      out = out.replace(re, () => {
        counts.name += 1;
        return alias;
      });
    }
  }

  return { masked: out, mapping, counts };
}

/** 응답 안의 자리표시자를 원문으로 되돌린다. 모르는 자리표시자는 그대로 둔다. */
export function restore(text: string, mapping: Map<string, string>): string {
  if (mapping.size === 0) return text;
  return text.replace(
    /\[(?:전화|이메일|학번|주민번호)\d+\]/g,
    (m) => mapping.get(m) ?? m,
  );
}

/**
 * 보낼 본문에 남은 개인정보 패턴을 찾는다. 하나라도 있으면 보내지 않는다.
 * 자리표시자(`[전화1]`)와 "졸업생"은 개인정보가 아니므로 잡지 않는다.
 */
export function findPii(
  text: string,
  options: PseudonymizeOptions = {},
): PiiFinding[] {
  const findings: PiiFinding[] = [];
  const collect = (re: RegExp, type: PiiType) => {
    for (const m of text.matchAll(new RegExp(re.source, re.flags))) {
      findings.push({ type, match: m[2] ?? m[0] });
    }
  };
  collect(EMAIL, "email");
  collect(RRN, "rrn");
  collect(PHONE, "phone");
  collect(LABELED_STUDENT_ID, "studentId");
  collect(BARE_STUDENT_ID, "studentId");
  for (const id of options.studentIds ?? []) {
    const trimmed = id.trim();
    if (trimmed.length >= 4 && text.includes(trimmed)) {
      findings.push({ type: "studentId", match: trimmed });
    }
  }
  for (const name of [options.graduateName, ...(options.extraNames ?? [])]) {
    if (!name) continue;
    for (const re of namePatterns(name)) collect(re, "name");
  }
  return findings;
}

export function containsPii(
  text: string,
  options: PseudonymizeOptions = {},
): boolean {
  return findPii(text, options).length > 0;
}

// ---------------------------------------------------------------------------
// 요약 전 미리보기
// ---------------------------------------------------------------------------

export interface PseudonymizePreview {
  /** AI로 보낼 본문 (가명화 결과). */
  masked: string;
  counts: Record<PiiType, number>;
  /** 남아 있는 다른 사람 이름 후보. 상담사가 확인하고 extraNames로 넘길 수 있다. */
  personCandidates: string[];
  /** 남아 있는 회사·기관명 후보. */
  companyCandidates: string[];
  /** 가명화 뒤에도 개인정보 패턴이 남아 있으면 false. 이때는 요약 버튼을 막는다. */
  safeToSend: boolean;
}

// 이름·회사명 뒤에 붙는 조사. 후보를 찾을 때 이 조사까지는 낱말 끝으로 본다.
const PARTICLES =
  "(?:에서|에게|한테|으로|로|은|는|이|가|을|를|과|와|의|에|도|랑|이랑)?";

const TITLES =
  "씨|님|선생님|교수님|대표님?|이사님?|부장님?|차장님?|과장님?|대리님?|팀장님?|실장님?|주임님?|사원|매니저|담당자|학생|선배|후배|어머님|아버님";
const PERSON_WITH_TITLE = new RegExp(
  `(?<![가-힣])([가-힣]{2,4})\\s?(?:${TITLES})(?=${PARTICLES}(?![가-힣]))`,
  "g",
);
const NOT_A_NAME = new Set([
  "졸업생",
  "사람",
  "상담사",
  "선생",
  "교수",
  "학생",
  "담당",
  "담당자",
  "고객",
  "사장",
  "부모",
  "어머",
  "아버",
  "회사",
  "인사",
  "면접관",
  "팀장",
  "과장",
  "대리",
  "부장",
  "차장",
  "실장",
  "주임",
  "대표",
  "이사",
  "선배",
  "후배",
  "친구",
  "여러분",
]);

const COMPANY_SUFFIX =
  "전자|그룹|은행|증권|건설|화학|제약|물산|상사|통신|산업|홀딩스|코리아|랩스|컴퍼니|테크|소프트|게임즈|엔터|에너지|자동차|생명|보험|카드|공사|공단|재단|병원|푸드|제과|유통|백화점|마트|항공|해운|중공업|바이오|증권사|은행권";
const COMPANY_WITH_SUFFIX = new RegExp(
  `(?<![가-힣A-Za-z0-9])([가-힣A-Za-z0-9&]{1,12}(?:${COMPANY_SUFFIX}))(?=${PARTICLES}(?![가-힣]))`,
  "g",
);
const COMPANY_WITH_MARK =
  /(?:주식회사|\(주\)|㈜)\s?([가-힣A-Za-z0-9&]{2,15})|([가-힣A-Za-z0-9&]{2,15})\s?(?:주식회사|\(주\)|㈜)/g;
const COMPANY_PARTICLE = /(?:에서|에게|으로|로|은|는|이|가|을|를|과|와|의|에)$/;

function uniq(values: string[]): string[] {
  return [...new Set(values.filter((v) => v.length > 0))];
}

/**
 * 상담사가 "요약" 버튼을 누르기 전에 보는 미리보기. 가명화 결과와, 정규식이 지우지
 * 못한 다른 사람 이름·회사명 후보를 돌려준다. 후보는 추정이므로 상담사가 판단한다.
 */
export function previewPseudonymization(
  text: string,
  options: PseudonymizeOptions = {},
): PseudonymizePreview {
  const { masked, counts } = pseudonymize(text, options);

  const people = [...masked.matchAll(PERSON_WITH_TITLE)]
    .map((m) => m[1])
    .filter((name) => !NOT_A_NAME.has(name));

  const companies = [
    ...[...masked.matchAll(COMPANY_WITH_SUFFIX)].map((m) => m[1]),
    ...[...masked.matchAll(COMPANY_WITH_MARK)].map((m) =>
      (m[1] ?? m[2] ?? "").replace(COMPANY_PARTICLE, ""),
    ),
  ];

  return {
    masked,
    counts,
    personCandidates: uniq(people),
    companyCandidates: uniq(companies),
    safeToSend: !containsPii(masked, options),
  };
}
