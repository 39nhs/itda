/**
 * 불참 제한 이의 신청 증빙 파일 (Supabase Storage).
 *
 * - 버킷: 취업 증빙과 같은 비공개 버킷 `proofs` (20261216003000_graduate_support.sql). 파일 형식·크기 검사는
 *   lib/support/files.ts를 그대로 쓴다 (PDF·이미지, 10MB 이하).
 * - 경로: `<본인 uid>/appeals/<무작위 id>.<확장자>`. submit_appeal이 첫 폴더가 본인 uid인지, `..`가 없는지,
 *   500자 이하인지 다시 확인한다. 원래 파일 이름은 개인 정보가 들어 있을 수 있어 경로에 넣지 않는다.
 */
import { fileExtension, isUuid, proofContentType } from "@/lib/support/files";

export {
  PROOF_ACCEPT as EVIDENCE_ACCEPT,
  PROOF_BUCKET as APPEAL_EVIDENCE_BUCKET,
  PROOF_MAX_MB as EVIDENCE_MAX_MB,
  validateProofFile as checkEvidenceFile,
} from "@/lib/support/files";

/** 이의 신청 사유 최대 글자 수 (submit_appeal의 reason_too_long 기준과 같음) */
export const APPEAL_REASON_MAX = 1000;

/** `<uid>/appeals/<무작위 id>.<확장자>`. 형식이 맞지 않는 파일이면 오류 */
export function evidencePath(
  uid: string,
  fileName: string,
  id: string,
): string {
  if (!isUuid(uid)) throw new Error("uid가 uuid가 아님");
  const ext = fileExtension(fileName);
  if (proofContentType({ name: fileName, size: 1, type: "" }) === null) {
    throw new Error(`올릴 수 없는 확장자: ${ext}`);
  }
  const safeId = id.replace(/[^A-Za-z0-9-]/g, "");
  if (!safeId) throw new Error("파일 id가 비어 있음");
  return `${uid}/appeals/${safeId}.${ext}`;
}

/** 서버 액션에서 받은 경로가 본인 폴더의 이의 신청 증빙 경로인가 */
export function isOwnEvidencePath(uid: string, path: string): boolean {
  if (path.length > 500 || path.includes("..") || path.includes("\\"))
    return false;
  const parts = path.split("/");
  return (
    parts.length === 3 &&
    parts[0] === uid &&
    parts[1] === "appeals" &&
    /^[A-Za-z0-9-]+\.[a-z0-9]+$/.test(parts[2]) &&
    proofContentType({ name: parts[2], size: 1, type: "" }) !== null
  );
}
