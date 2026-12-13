/**
 * 기관 설정 (확장 X13 "다른 대학 적용"). 학교마다 다른 값을 한곳에 모은다 (순수 함수, 서버·테스트 공용).
 *
 * 값의 출처와 우선순위: settings 'institution.profile'(관리자가 화면에서 고침) > 환경변수 INSTITUTION_* > 기본값.
 * - DB 값은 supabase/migrations/20261218007000_institution_profile.sql의 institution_profile()로 읽는다
 *   (lib/data/institution.ts). 빈 문자열·빈 목록은 "설정 안 함"으로 보고 다음 출처를 쓴다.
 * - 학생상담센터·위기 연락처는 이미 있는 설정(students.counseling_center, crisis.help_contacts)을 쓴다.
 * - 설치 순서와 바꿔야 할 값 전체: docs/adopt-another-university.md
 */

export type CareerCenter = {
  name: string;
  nameEn: string;
  phone: string;
  email: string;
  url: string;
  hours: string;
};

export type Institution = {
  /** 학교 이름. 빈 값이면 화면에 학교 이름을 넣지 않는다 */
  name: string;
  nameEn: string;
  /** 로고 주소: "/"로 시작하는 public 경로 또는 https 주소. 안전하지 않으면 빈 값 */
  logoUrl: string;
  careerCenter: CareerCenter;
  /** 학과 목록 (명단 업로드의 dept 값과 같은 이름) */
  departments: string[];
  /** 학기 시작일 "MM-DD" (한국 날짜), 오름차순. 최소 1개 */
  semesterStarts: string[];
};

/** 학기 시작일 기본값: 3월 1일(1학기), 9월 1일(2학기) (임의 값, 학사 일정에 맞춰 바꾼다) */
export const DEFAULT_SEMESTER_STARTS = ["03-01", "09-01"] as const;

export const EMPTY_CAREER_CENTER: CareerCenter = {
  name: "",
  nameEn: "",
  phone: "",
  email: "",
  url: "",
  hours: "",
};

export const DEFAULT_INSTITUTION: Institution = {
  name: "",
  nameEn: "",
  logoUrl: "",
  careerCenter: EMPTY_CAREER_CENTER,
  departments: [],
  semesterStarts: [...DEFAULT_SEMESTER_STARTS],
};

/** 환경변수 이름 (.env.example, docs/adopt-another-university.md) */
export const INSTITUTION_ENV_KEYS = [
  "INSTITUTION_NAME",
  "INSTITUTION_NAME_EN",
  "INSTITUTION_LOGO_URL",
  "INSTITUTION_CAREER_CENTER_NAME",
  "INSTITUTION_CAREER_CENTER_NAME_EN",
  "INSTITUTION_CAREER_CENTER_PHONE",
  "INSTITUTION_CAREER_CENTER_EMAIL",
  "INSTITUTION_CAREER_CENTER_URL",
  "INSTITUTION_CAREER_CENTER_HOURS",
  "INSTITUTION_DEPARTMENTS",
  "INSTITUTION_SEMESTER_STARTS",
] as const;

export type InstitutionEnv = Partial<
  Record<(typeof INSTITUTION_ENV_KEYS)[number], string | undefined>
>;

/** 부분 값: 출처마다 있는 것만 채운다 */
export type InstitutionPatch = {
  name?: string;
  nameEn?: string;
  logoUrl?: string;
  careerCenter?: Partial<CareerCenter>;
  departments?: string[];
  semesterStarts?: string[];
};

const MAX_TEXT = 200;
const MD = /^(\d{2})-(\d{2})$/;
const DAYS_IN_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

function text(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined;
  const s = v.trim().slice(0, MAX_TEXT);
  return s === "" ? undefined : s;
}

/** "MM-DD"가 달력에 있는 날인가 (2월 29일 허용) */
export function isMonthDay(v: string): boolean {
  const m = MD.exec(v);
  if (!m) return false;
  const month = Number(m[1]);
  const day = Number(m[2]);
  return (
    month >= 1 && month <= 12 && day >= 1 && day <= DAYS_IN_MONTH[month - 1]
  );
}

/** 로고 주소: "/"로 시작하는 경로(//는 안 됨) 또는 https 주소만. 나머지(javascript: 등)는 버린다. */
export function safeLogoUrl(v: unknown): string | undefined {
  const s = text(v);
  if (!s) return undefined;
  if (s.startsWith("/") && !s.startsWith("//")) return s;
  try {
    const u = new URL(s);
    return u.protocol === "https:" ? u.toString() : undefined;
  } catch {
    return undefined;
  }
}

function list(v: unknown): string[] | undefined {
  const raw = Array.isArray(v)
    ? v
    : typeof v === "string"
      ? v.split(/[,\n]/)
      : undefined;
  if (!raw) return undefined;
  const out = [
    ...new Set(
      raw
        .map((x) => (typeof x === "string" ? x.trim().slice(0, MAX_TEXT) : ""))
        .filter(Boolean),
    ),
  ];
  return out.length > 0 ? out : undefined;
}

function semesterList(v: unknown): string[] | undefined {
  const l = list(v)?.filter(isMonthDay);
  return l && l.length > 0 ? [...l].sort() : undefined;
}

function careerPatch(v: Record<string, unknown>): Partial<CareerCenter> {
  const out: Partial<CareerCenter> = {};
  const set = (k: keyof CareerCenter, value: unknown) => {
    const s = k === "url" ? safeHttpsUrl(value) : text(value);
    if (s) out[k] = s;
  };
  set("name", v.name);
  set("nameEn", v.nameEn ?? v.name_en);
  set("phone", v.phone);
  set("email", v.email);
  set("url", v.url);
  set("hours", v.hours);
  return out;
}

function safeHttpsUrl(v: unknown): string | undefined {
  const s = text(v);
  if (!s) return undefined;
  try {
    const u = new URL(s);
    return u.protocol === "https:" || u.protocol === "http:"
      ? u.toString()
      : undefined;
  } catch {
    return undefined;
  }
}

/** 환경변수 → 부분 값 */
export function institutionFromEnv(
  env: InstitutionEnv | Record<string, string | undefined>,
): InstitutionPatch {
  const e = env as InstitutionEnv;
  return {
    name: text(e.INSTITUTION_NAME),
    nameEn: text(e.INSTITUTION_NAME_EN),
    logoUrl: safeLogoUrl(e.INSTITUTION_LOGO_URL),
    careerCenter: careerPatch({
      name: e.INSTITUTION_CAREER_CENTER_NAME,
      nameEn: e.INSTITUTION_CAREER_CENTER_NAME_EN,
      phone: e.INSTITUTION_CAREER_CENTER_PHONE,
      email: e.INSTITUTION_CAREER_CENTER_EMAIL,
      url: e.INSTITUTION_CAREER_CENTER_URL,
      hours: e.INSTITUTION_CAREER_CENTER_HOURS,
    }),
    departments: list(e.INSTITUTION_DEPARTMENTS),
    semesterStarts: semesterList(e.INSTITUTION_SEMESTER_STARTS),
  };
}

/** institution_profile() 반환값(또는 settings 값) → 부분 값. 모양이 틀리면 그 칸만 버린다. */
export function institutionFromSetting(raw: unknown): InstitutionPatch {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const v = raw as Record<string, unknown>;
  const cc =
    v.career_center && typeof v.career_center === "object"
      ? careerPatch(v.career_center as Record<string, unknown>)
      : {};
  return {
    name: text(v.name),
    nameEn: text(v.name_en),
    logoUrl: safeLogoUrl(v.logo_url),
    careerCenter: cc,
    departments: list(v.departments),
    semesterStarts: semesterList(v.semester_starts),
  };
}

/** 앞의 것이 이긴다: resolveInstitution(DB 값, 환경변수 값) */
export function resolveInstitution(
  ...patches: InstitutionPatch[]
): Institution {
  const pick = <K extends keyof InstitutionPatch>(k: K) =>
    patches.find((p) => p[k] !== undefined)?.[k];
  const careerCenter = { ...EMPTY_CAREER_CENTER };
  for (const key of Object.keys(
    EMPTY_CAREER_CENTER,
  ) as (keyof CareerCenter)[]) {
    const found = patches.find((p) => p.careerCenter?.[key])?.careerCenter?.[
      key
    ];
    if (found) careerCenter[key] = found;
  }
  return {
    name: pick("name") ?? DEFAULT_INSTITUTION.name,
    nameEn: pick("nameEn") ?? DEFAULT_INSTITUTION.nameEn,
    logoUrl: pick("logoUrl") ?? DEFAULT_INSTITUTION.logoUrl,
    careerCenter,
    departments: pick("departments") ?? [],
    semesterStarts: pick("semesterStarts") ?? [...DEFAULT_SEMESTER_STARTS],
  };
}

/** 화면 언어에 맞는 학교 이름 (영어 이름이 없으면 한국어 이름) */
export function institutionName(i: Institution, locale: "ko" | "en"): string {
  return locale === "en" ? i.nameEn || i.name : i.name;
}

/** 화면 언어에 맞는 진로취업 부서 이름 */
export function careerCenterName(i: Institution, locale: "ko" | "en"): string {
  const c = i.careerCenter;
  return locale === "en" ? c.nameEn || c.name : c.name;
}

/** 연락처 칸이 하나라도 있는가 */
export function hasCareerContact(i: Institution): boolean {
  const c = i.careerCenter;
  return Boolean(c.phone || c.email || c.url || c.hours);
}

/** 학과 목록 순서로 정렬 (목록에 없는 학과는 뒤에 가나다순) */
export function sortByDepartments<T>(
  rows: readonly T[],
  deptOf: (row: T) => string,
  departments: readonly string[],
): T[] {
  const order = new Map(departments.map((d, i) => [d, i]));
  return [...rows].sort((a, b) => {
    const da = deptOf(a);
    const db = deptOf(b);
    const ia = order.get(da) ?? Number.MAX_SAFE_INTEGER;
    const ib = order.get(db) ?? Number.MAX_SAFE_INTEGER;
    return ia !== ib ? ia - ib : da.localeCompare(db, "ko");
  });
}
