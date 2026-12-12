/**
 * 불참 제한 이의 신청 증빙 파일 (Supabase Storage).
 *
 * - 버킷: 마이그레이션에 Storage 버킷 정의가 없어 이름을 여기 상수로 둔다(임의). 버킷과 Storage RLS
 *   (본인 uid 폴더에만 올리기·읽기, 상담사 읽기)는 Storage 설정에서 만들어야 한다.
 * - 경로: submit_appeal이 받는 형식 `<본인 uid>/...` (첫 폴더가 본인 uid, `..` 금지, 500자 이하).
 * - 파일 이름은 원래 이름을 쓰지 않고 시각과 확장자만 남긴다(개인정보·특수문자 방지).
 */
export const APPEAL_EVIDENCE_BUCKET = "appeal-evidence";

/** 올릴 수 있는 크기 (임의 값) */
export const EVIDENCE_MAX_MB = 10;
export const EVIDENCE_MAX_BYTES = EVIDENCE_MAX_MB * 1024 * 1024;

/** 받는 형식 (임의): PDF와 사진 */
export const EVIDENCE_TYPES: Record<string, string> = {
  "application/pdf": "pdf",
  "image/jpeg": "jpg",
  "image/png": "png",
};

export const EVIDENCE_ACCEPT = Object.keys(EVIDENCE_TYPES).join(",");

/** 이의 신청 사유 최대 글자 수 (submit_appeal의 reason_too_long 기준과 같음) */
export const APPEAL_REASON_MAX = 1000;

export type EvidenceCheck =
  { ok: true; ext: string } | { ok: false; reason: "too_large" | "type" };

export function checkEvidenceFile(file: {
  size: number;
  type: string;
  name: string;
}): EvidenceCheck {
  if (file.size > EVIDENCE_MAX_BYTES) return { ok: false, reason: "too_large" };
  const byType = EVIDENCE_TYPES[file.type];
  if (byType) return { ok: true, ext: byType };
  // 형식 정보가 비어 오는 브라우저가 있어 확장자로 한 번 더 본다
  const ext = /\.([a-z0-9]+)$/i.exec(file.name)?.[1]?.toLowerCase();
  if (ext === "pdf" || ext === "png") return { ok: true, ext };
  if (ext === "jpg" || ext === "jpeg") return { ok: true, ext: "jpg" };
  return { ok: false, reason: "type" };
}

/** `<uid>/appeals/<penaltyId>/<시각>.<확장자>` */
export function evidencePath(
  uid: string,
  penaltyId: string,
  ext: string,
  now: number,
): string {
  return `${uid}/appeals/${penaltyId}/${now}.${ext}`;
}

/** submit_appeal이 받아들이는 경로인지 (SQL: like '<uid>/_%', '..' 금지, 500자 이하) */
export function isOwnEvidencePath(uid: string, path: string): boolean {
  return (
    path.length <= 500 &&
    path.startsWith(`${uid}/`) &&
    path.length > uid.length + 1 &&
    !path.includes("..")
  );
}
