/**
 * 학사 명단 수신 방식 고르기 (확장 X9).
 *   ACADEMIC_ROSTER_SOURCE  csv_folder (지금 있는 예시 구현). 비우면 꺼짐
 *   ACADEMIC_ROSTER_DIR     csv_folder가 감시할 폴더 (inbox·done·failed를 그 아래에 만든다)
 * API 방식이 정해지면 여기에 kind를 하나 더한다 (공식 명세 확인 필요).
 */
import { createCsvFolderSource } from "./csv-folder";
import type { AcademicRosterSource } from "./types";

export type AcademicSourceKind = "csv_folder";

export function academicSourceKindFromEnv(
  env: Record<string, string | undefined> = process.env,
): AcademicSourceKind | null {
  const kind = env.ACADEMIC_ROSTER_SOURCE?.trim().toLowerCase();
  if (kind === "csv_folder" && env.ACADEMIC_ROSTER_DIR?.trim())
    return "csv_folder";
  return null;
}

export function academicSourceFromEnv(
  env: Record<string, string | undefined> = process.env,
): AcademicRosterSource | null {
  const kind = academicSourceKindFromEnv(env);
  if (kind === "csv_folder")
    return createCsvFolderSource({ dir: env.ACADEMIC_ROSTER_DIR!.trim() });
  return null;
}

export * from "./types";
export { createCsvFolderSource } from "./csv-folder";
export { syncAcademicRoster } from "./sync";
