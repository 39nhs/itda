/**
 * 재학생(4학년) 단계 연계 (설계서 "재학생(4학년) 단계 연계", 확장 X3). 화면과 서버 액션이 함께 쓰는 순수 함수.
 * 기능 전체가 기능 스위치 'students'(기본 꺼짐)에 묶여 있다. 설계서 결정 항목 "4학년 재학생도 가입 대상에 넣을지"가 미정이기 때문이다.
 */

/** graduates.status 예비 졸업생 코드 (라이프사이클 "초대됨" 앞 상태) */
export const PRE_GRADUATE = "pre_graduate";

export type CareerOutcome = "employed" | "undecided";
export const CAREER_OUTCOMES: readonly CareerOutcome[] = [
  "employed",
  "undecided",
];

export function isCareerOutcome(v: unknown): v is CareerOutcome {
  return v === "employed" || v === "undecided";
}

export type CounselingCenter = {
  name: string;
  phone: string | null;
  url: string | null;
};

/** my_pre_graduate_status() 결과 */
export type PreGraduateStatus = {
  enabled: boolean;
  preGraduate: boolean;
  status: string | null;
  gradDate: string | null;
  careerCheckOpen: boolean;
  /** 진로 확인을 받기 시작하는 날 (한국 날짜 YYYY-MM-DD) */
  careerCheckOpensOn: string | null;
  outcome: CareerOutcome | null;
  center: CounselingCenter | null;
};

const str = (v: unknown): string | null =>
  typeof v === "string" && v.trim() !== "" ? v.trim() : null;

function toCenter(v: unknown): CounselingCenter | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const name = str(o.name);
  if (!name) return null;
  return { name, phone: str(o.phone), url: str(o.url) };
}

export function parsePreGraduateStatus(raw: unknown): PreGraduateStatus {
  const o =
    raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  return {
    enabled: o.enabled === true,
    preGraduate: o.pre_graduate === true,
    status: str(o.status),
    gradDate: str(o.grad_date),
    careerCheckOpen: o.career_check_open === true,
    careerCheckOpensOn: str(o.career_check_opens_on),
    outcome: isCareerOutcome(o.outcome) ? o.outcome : null,
    center: toCenter(o.counseling_center),
  };
}

/** 홈 카드를 보일지: 스위치가 켜졌고 예비 졸업생일 때만 */
export function showPreGraduateCard(s: PreGraduateStatus): boolean {
  return s.enabled && s.preGraduate;
}

/**
 * 재학생 기간 도움 연락처: 교내 학생상담센터를 맨 앞에 (설계서 "도움이 필요하면 교내 학생상담센터 연계를 먼저 안내").
 * 같은 이름이 이미 있으면 그 항목을 앞으로 옮기고(연락처가 비어 있으면 설정값으로 채움), 없으면 새로 넣는다.
 */
export type HelpContactLike = { name: string; phone: string | null };

export function studentFirstContacts(
  contacts: readonly HelpContactLike[],
  center: CounselingCenter | null,
  fallbackName: string,
): HelpContactLike[] {
  const name = center?.name ?? fallbackName;
  const idx = contacts.findIndex(
    (c) => c.name === name || c.name === fallbackName,
  );
  const rest = contacts.filter((_, i) => i !== idx);
  const existing = idx >= 0 ? contacts[idx] : null;
  return [{ name, phone: existing?.phone ?? center?.phone ?? null }, ...rest];
}
