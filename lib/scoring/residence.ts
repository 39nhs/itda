/**
 * 체류 자격 (설계서 "예외 상황 > 외국인 유학생 졸업생": 자격 조건에 체류 자격 항목, 확장).
 *
 * - graduates.residence_status: 아래 코드 중 하나. 비어 있으면 내국인(citizen)으로 본다.
 * - programs.eligibility.residence_statuses: 신청할 수 있는 체류 자격 코드 목록. 비어 있으면 조건 없음.
 * - 코드 목록과 라벨은 임의 값이다. SQL residence_label(20261217005000_ext_exceptions.sql)과 같아야 한다.
 */

export const RESIDENCE_STATUS_CODES = [
  "citizen",
  "d2",
  "d10",
  "e7",
  "f2",
  "f4",
  "f5",
  "f6",
  "other",
] as const;
export type ResidenceStatus = (typeof RESIDENCE_STATUS_CODES)[number];

/** 체류 자격이 기록되지 않았을 때 */
export const DEFAULT_RESIDENCE_STATUS: ResidenceStatus = "citizen";

export const RESIDENCE_LABELS: Record<ResidenceStatus, string> = {
  citizen: "내국인",
  d2: "D-2(유학)",
  d10: "D-10(구직)",
  e7: "E-7(특정활동)",
  f2: "F-2(거주)",
  f4: "F-4(재외동포)",
  f5: "F-5(영주)",
  f6: "F-6(결혼이민)",
  other: "기타 체류 자격",
};

export function isResidenceStatus(v: unknown): v is ResidenceStatus {
  return (
    typeof v === "string" &&
    (RESIDENCE_STATUS_CODES as readonly string[]).includes(v)
  );
}

/** 코드 → 라벨. 모르는 코드는 그대로 */
export function residenceLabel(code: string): string {
  return isResidenceStatus(code) ? RESIDENCE_LABELS[code] : code;
}

/** 체류 자격 조건을 못 맞추면 true. 조건이 없거나 비어 있으면 false */
export function residenceIneligible(
  residenceStatus: string | null | undefined,
  allowed: readonly string[] | null | undefined,
): boolean {
  if (!allowed || allowed.length === 0) return false;
  return !allowed.includes(residenceStatus || DEFAULT_RESIDENCE_STATUS);
}

/** 미달 이유 문구 ("D-10(구직)·F-2(거주) 체류 자격만 가능"). SQL residence_message와 같다 */
export function residenceMessage(allowed: readonly string[]): string {
  return `${allowed.map(residenceLabel).join("·")} 체류 자격만 가능`;
}
