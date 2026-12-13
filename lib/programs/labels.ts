/**
 * 프로그램 화면의 코드 → 라벨 (서버·클라이언트 공용).
 * 유형·선발 방식·직무는 lib/codes.ts 라벨, 신청 상태는 졸업생 화면용 문구(messages)를 쓴다.
 */
import {
  APPLICATION_STATUS,
  ITEM_REGION,
  JOB_CATEGORY,
  PROGRAM_TYPE,
  SELECTION_TYPE,
} from "@/lib/codes";
import { hasMessage, koT, type MessageKey, type T } from "@/lib/i18n";

export const programTypeLabel = (code: string) =>
  PROGRAM_TYPE.label(code) ?? code;
export const selectionTypeLabel = (code: string) =>
  SELECTION_TYPE.label(code) ?? code;
export const jobLabel = (code: string) => JOB_CATEGORY.label(code) ?? code;
export const regionLabel = (code: string) => ITEM_REGION.label(code) ?? code;

/** 신청 상태 → 졸업생 화면 라벨 ("선발됨", "대기", "접수 완료" …) */
export function applicationStatusLabel(status: string, t: T = koT): string {
  const key = `graduate.programs.applications.status.${status}`;
  if (hasMessage(key)) return t(key as MessageKey);
  return APPLICATION_STATUS.label(status) ?? status;
}
