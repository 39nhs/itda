/**
 * 채용공고 수집 어댑터 (확장 X10 고용24 채용정보).
 *
 * ExternalJobPosting은 우리 쪽 모양이다. 고용24 Open API의 실제 응답 모양이 아니다.
 * 실제 어댑터(api.ts)는 공공 API 이용 신청이 끝나고 공식 명세를 확인한 뒤, 응답을 이 모양으로 바꾸는 일만 한다.
 * 이 모양 → job_postings 행 변환은 normalize.ts가 맡는다.
 */

export interface ExternalJobPosting {
  /** 공고 원문 주소. 중복 판정 기준 (job_postings.source_url) */
  sourceUrl: string;
  company: string;
  title: string;
  /** 근무 지역 원문 (예: "대구광역시 북구") */
  regionText: string | null;
  /** 재택·원격 근무 공고인지 (원문에서 알 수 있을 때) */
  remote?: boolean;
  /** 마감일 원문 (예: "2027-01-31", "20270131", "채용시까지") */
  deadlineText: string | null;
  /** 직종·키워드 원문 (직무 대분류 코드로 바꿀 때 쓴다) */
  jobKeywords: string[];
}

export interface FetchParams {
  /** 한 번에 가져올 최대 건수 */
  limit: number;
}

export interface JobPostingSource {
  /** fake | api */
  readonly kind: string;
  fetchPostings(params: FetchParams): Promise<ExternalJobPosting[]>;
}
