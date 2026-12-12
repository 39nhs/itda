/**
 * 채용공고 수집 어댑터 구현 (확장 X10).
 *
 * 환경변수 (없으면 꺼짐, .env.example에 이름만):
 *   WORK24_SOURCE   fake | api. 비우면 수집하지 않는다
 *   WORK24_API_KEY  고용24 Open API 인증키 (서버 전용, 공공 API 이용 신청 후 발급)
 */
import type {
  ExternalJobPosting,
  FetchParams,
  JobPostingSource,
} from "./types";

/** 가짜 수집기: 고정된 가상 공고를 돌려준다 (테스트·로컬 시연용. 회사·주소는 모두 가짜) */
export const FAKE_POSTINGS: readonly ExternalJobPosting[] = [
  {
    sourceUrl: "https://example.test/work24/fake-1",
    company: "가상 소프트웨어",
    title: "웹 서비스 개발자 (신입)",
    regionText: "대구광역시 북구",
    deadlineText: "2099-01-31",
    jobKeywords: ["소프트웨어 개발", "웹"],
  },
  {
    sourceUrl: "https://example.test/work24/fake-2",
    company: "가상 제조",
    title: "생산관리 사원",
    regionText: "경상북도 구미시",
    deadlineText: "채용시까지",
    jobKeywords: ["생산관리"],
  },
  {
    sourceUrl: "https://example.test/work24/fake-3",
    company: "가상 마케팅",
    title: "온라인 마케팅 담당",
    regionText: "서울특별시 강남구",
    remote: true,
    deadlineText: "20990215",
    jobKeywords: ["마케팅", "광고"],
  },
];

export function createFakeJobPostingSource(
  postings: readonly ExternalJobPosting[] = FAKE_POSTINGS,
): JobPostingSource {
  return {
    kind: "fake",
    async fetchPostings(params: FetchParams) {
      return postings.slice(0, params.limit);
    },
  };
}

/**
 * 고용24 Open API 수집기 자리.
 * TODO(공식 명세 확인 필요): 공공 API 이용 신청 → 인증키 발급 → 고용24 Open API 공식 문서에서
 *   요청 주소·인자(지역·직종·건수·쪽)·응답 형식(XML/JSON)·필드 이름·호출 한도를 확인한 뒤,
 *   응답 한 건을 ExternalJobPosting으로 바꾸는 코드를 채운다. 명세를 확인하기 전에는 요청을 만들지 않는다.
 */
export function createWork24ApiSource(config: {
  apiKey: string;
}): JobPostingSource {
  void config;
  return {
    kind: "api",
    async fetchPostings() {
      throw new Error("not_implemented: work24 api (공식 명세 확인 필요)");
    },
  };
}

export type Work24SourceKind = "fake" | "api";

export function work24SourceKindFromEnv(
  env: Record<string, string | undefined> = process.env,
): Work24SourceKind | null {
  const kind = env.WORK24_SOURCE?.trim().toLowerCase();
  if (kind === "fake" && env.APP_ENV?.trim() !== "production") return "fake";
  if (kind === "api" && env.WORK24_API_KEY?.trim()) return "api";
  return null;
}

export function work24SourceFromEnv(
  env: Record<string, string | undefined> = process.env,
): JobPostingSource | null {
  const kind = work24SourceKindFromEnv(env);
  if (kind === "fake") return createFakeJobPostingSource();
  if (kind === "api")
    return createWork24ApiSource({ apiKey: env.WORK24_API_KEY!.trim() });
  return null;
}
