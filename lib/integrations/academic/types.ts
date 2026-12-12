/**
 * 학사 명단 자동 반영 어댑터 (확장 X9).
 *
 * 학사 시스템에서 졸업 예정·졸업 명단을 받아 import_roster_rows(명단 업로드와 같은 DB 함수)로 넣는다.
 * 실제 수신 방식(파일 전달·API)은 학교 정보화 부서와 정해지지 않았다. 그래서
 *   - 우리 쪽 인터페이스(AcademicRosterSource): "받은 묶음 목록 → 처리 결과 알림" 두 단계
 *   - 예시 구현: CSV 파일 폴더 감시(csv-folder.ts)
 * 만 둔다. API 방식이 정해지면 같은 인터페이스로 새 구현을 더한다 (공식 명세 확인 필요).
 */
import type { RosterRow } from "@/lib/staff-ops/roster";

/** 학사 시스템에서 받은 명단 한 묶음 (파일 하나, API 응답 한 번) */
export interface RosterBatch {
  /** 묶음 이름 (파일 이름 등). 결과 기록·중복 처리 확인에 쓴다 */
  id: string;
  rows: RosterRow[];
  /** rows[i]가 원본의 몇 번째 줄인지 */
  lines: number[];
}

/** 읽기 단계에서 묶음 전체를 쓸 수 없을 때 (머리글 빠짐 등) */
export interface RosterBatchError {
  id: string;
  error: string;
}

export interface RosterImportResult {
  inserted: number;
  updated: number;
  errors: { row: number; student_no: string | null; code: string }[];
}

export interface AcademicRosterSource {
  /** csv_folder | fake | … */
  readonly kind: string;
  /** 아직 처리하지 않은 묶음을 읽는다 */
  pull(): Promise<{ batches: RosterBatch[]; invalid: RosterBatchError[] }>;
  /** 처리 결과를 알린다 (파일을 옮기거나 API에 완료 표시). 같은 묶음을 다시 읽지 않게 한다 */
  ack(
    batchId: string,
    outcome:
      { ok: true; result: RosterImportResult } | { ok: false; error: string },
  ): Promise<void>;
}
