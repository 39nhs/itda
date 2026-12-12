/**
 * 수집한 공고(우리 쪽 모양) → job_postings 행 (확장 X10). 순수 함수.
 *
 * - 지역: 원문에서 시·도 이름을 찾아 ITEM_REGION 코드로 (대구·경북 / 수도권 / 기타 지역 / 온라인). 못 찾으면 null
 * - 마감: "YYYY-MM-DD", "YYYY.MM.DD", "YYYYMMDD" → 그날 23:59:59 한국 시간(UTC로 저장). "채용시까지"·"상시" → null(마감 없음).
 *   그 밖의 모양은 행을 버린다 (마감을 모르는 공고가 계속 남지 않게. 임의 판단)
 * - 직무: 키워드 표(아래, 임의)로 직무 대분류 코드(JOB_CATEGORY)를 고른다. 못 찾으면 빈 배열
 * - 중복: source_url(주소 앞뒤 공백·#뒤 조각 제거, 호스트 소문자)로 판정. 같은 회차 안의 중복은 처음 것만 남기고,
 *   DB에 이미 있는 주소는 upsert_external_job_postings가 고친다.
 */
import type { ItemRegionCode, JobCategoryCode } from "@/lib/codes";
import type { ExternalJobPosting } from "./types";

export interface NormalizedJobPosting {
  company: string;
  title: string;
  tags: JobCategoryCode[];
  region: ItemRegionCode | null;
  /** ISO (UTC) 또는 null(마감 없음) */
  deadline: string | null;
  source_url: string;
}

export type NormalizeResult =
  | { ok: true; row: NormalizedJobPosting }
  | {
      ok: false;
      reason:
        | "invalid_source_url"
        | "invalid_company"
        | "invalid_title"
        | "invalid_deadline";
    };

const COMPANY_MAX = 100;
const TITLE_MAX = 200;
const URL_MAX = 500;

/** 주소 정리. http(s)가 아니면 null */
export function canonicalSourceUrl(
  raw: string | null | undefined,
): string | null {
  const v = raw?.trim();
  if (!v) return null;
  let url: URL;
  try {
    url = new URL(v);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  url.hash = "";
  const out = url.toString();
  return out.length <= URL_MAX ? out : null;
}

const CAPITAL = ["서울", "경기", "인천"];
const DAEGU_GYEONGBUK = ["대구", "경북", "경상북도"];

export function normalizeRegion(
  text: string | null | undefined,
  remote = false,
): ItemRegionCode | null {
  if (remote) return "online";
  const v = text?.replace(/\s+/g, "") ?? "";
  if (!v) return null;
  if (/재택|원격/.test(v)) return "online";
  if (DAEGU_GYEONGBUK.some((k) => v.startsWith(k))) return "daegu_gyeongbuk";
  if (CAPITAL.some((k) => v.startsWith(k))) return "capital";
  return "other";
}

const NO_DEADLINE = /채용\s*시\s*까지|상시|마감\s*시\s*까지/;

/** 마감 원문 → ISO(UTC). undefined = 읽을 수 없음, null = 마감 없음 */
export function normalizeDeadline(
  text: string | null | undefined,
): string | null | undefined {
  const v = text?.trim();
  if (!v) return null;
  if (NO_DEADLINE.test(v)) return null;
  const m =
    /^(\d{4})[.\-/](\d{1,2})[.\-/](\d{1,2})\.?$/.exec(v) ??
    /^(\d{4})(\d{2})(\d{2})$/.exec(v);
  if (!m) return undefined;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  // 23:59:59 KST = 14:59:59 UTC
  const utc = new Date(Date.UTC(y, mo - 1, d, 14, 59, 59));
  if (
    utc.getUTCFullYear() !== y ||
    utc.getUTCMonth() !== mo - 1 ||
    utc.getUTCDate() !== d
  )
    return undefined;
  return utc.toISOString();
}

/** 키워드 → 직무 대분류 (임의 표. 진로취업지원팀 분류가 정해지면 함께 고친다) */
const JOB_KEYWORDS: readonly [JobCategoryCode, RegExp][] = [
  ["it", /개발|소프트웨어|프로그래|IT|데이터|웹|앱|정보통신/i],
  ["design", /디자인|디자이너/],
  ["marketing", /마케팅|광고|홍보/],
  ["sales", /영업|판매/],
  ["planning", /기획/],
  ["office", /사무|경영|회계|인사|총무|재무/],
  ["production", /생산|제조|품질/],
  ["research", /연구/],
  ["education", /교육|강사|교사/],
  ["healthcare", /보건|의료|간호|병원/],
  ["media", /미디어|방송|문화|출판|콘텐츠/],
  ["public_service", /공공|복지|사회복지/],
];

export function normalizeTags(keywords: readonly string[]): JobCategoryCode[] {
  const out = new Set<JobCategoryCode>();
  for (const k of keywords)
    for (const [code, re] of JOB_KEYWORDS) if (re.test(k)) out.add(code);
  return [...out].slice(0, 12);
}

function clean(s: string | null | undefined): string {
  return (s ?? "").replace(/\s+/g, " ").trim();
}

export function normalizePosting(ext: ExternalJobPosting): NormalizeResult {
  const sourceUrl = canonicalSourceUrl(ext.sourceUrl);
  if (!sourceUrl) return { ok: false, reason: "invalid_source_url" };
  const company = clean(ext.company);
  if (!company || company.length > COMPANY_MAX)
    return { ok: false, reason: "invalid_company" };
  let title = clean(ext.title);
  if (!title) return { ok: false, reason: "invalid_title" };
  if (title.length > TITLE_MAX) title = `${title.slice(0, TITLE_MAX - 1)}…`;
  const deadline = normalizeDeadline(ext.deadlineText);
  if (deadline === undefined) return { ok: false, reason: "invalid_deadline" };
  return {
    ok: true,
    row: {
      company,
      title,
      tags: normalizeTags(ext.jobKeywords ?? []),
      region: normalizeRegion(ext.regionText, ext.remote ?? false),
      deadline,
      source_url: sourceUrl,
    },
  };
}

/** 같은 회차 안의 중복 주소: 처음 것만 남긴다 */
export function dedupeBySourceUrl<T extends { source_url: string }>(
  rows: readonly T[],
): { rows: T[]; duplicates: number } {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const r of rows) {
    if (seen.has(r.source_url)) continue;
    seen.add(r.source_url);
    out.push(r);
  }
  return { rows: out, duplicates: rows.length - out.length };
}
