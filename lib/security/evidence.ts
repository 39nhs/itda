import "server-only";

/**
 * 증빙 파일 열람 (설계서 "보안 기능 > 파일 업로드": 비공개 저장소, 10분짜리 만료 링크로만 열람).
 *
 * - 저장소는 Storage 버킷 proofs(비공개, 10MB, PDF·이미지, 20261216003000_graduate_support.sql).
 *   올리기는 졸업생 브라우저가 본인 폴더에 바로 한다(lib/support/files.ts, 정책 proofs_insert_own).
 * - 경로: 취업 증빙 `<졸업생 uid>/employment/<id>.<확장자>`, 불참 이의 증빙 `<졸업생 uid>/appeals/<id>.<확장자>`.
 *   DB(employments.proof_file_url, appeals.file_url)에는 URL이 아니라 이 경로를 넣는다.
 * - 확장 X6 이력서 PDF: `<졸업생 uid>/resumes/<id>.pdf` (PDF만). 상담사 읽기는 정책 proofs_select_resume_staff
 *   (20261218001000_ext_documents_interview.sql: 담당 상담사, 그 첨삭을 맡은 상담사, 그 신청서의 운영 상담사·관리자).
 * - 서명 URL은 사용자 세션 클라이언트로 만든다. 그래서 Storage 정책(본인, 담당 상담사, 그 이의 신청을 다루는
 *   운영 상담사·관리자만 읽기 — proofs_select_own, proofs_select_staff)이 그대로 적용된다. service role을 쓰지 않는다.
 */
import { PROOF_BUCKET } from "@/lib/support/files";

export { PROOF_BUCKET };
export const EVIDENCE_SIGNED_URL_SECONDS = 10 * 60;

export type EvidenceKind = "employment" | "appeals" | "resumes";

/** DB public.proof_owner()와 같은 경로 규칙 (+ 이력서 PDF: public.resume_file_readable_by_staff) */
export const EVIDENCE_PATH =
  /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/(?:(?:employment|appeals)\/[A-Za-z0-9-]{1,64}\.(?:pdf|jpg|jpeg|png|webp|heic|heif)|resumes\/[A-Za-z0-9-]{1,64}\.pdf)$/;

const EXTENSIONS = new Set([
  "pdf",
  "jpg",
  "jpeg",
  "png",
  "webp",
  "heic",
  "heif",
]);

/**
 * 새 증빙 경로. 원래 파일 이름은 넣지 않는다(개인 정보가 들어 있을 수 있음).
 * 취업 증빙은 lib/support/files.ts의 proofPath와 같은 모양이고, 이의 증빙은 appeals 폴더를 쓴다.
 */
export function evidencePath(
  userId: string,
  kind: EvidenceKind,
  ext: string,
  id: string = crypto.randomUUID(),
): string {
  const e = ext.toLowerCase().replace(/^\./, "");
  if (!EXTENSIONS.has(e)) throw new Error("invalid_evidence_path");
  const path = `${userId.toLowerCase()}/${kind}/${id}.${e}`;
  if (!EVIDENCE_PATH.test(path)) throw new Error("invalid_evidence_path");
  return path;
}

/** 경로의 주인(졸업생 uid). 형식이 틀리면 null */
export function evidenceOwner(path: string): string | null {
  const m = EVIDENCE_PATH.exec(path);
  return m ? m[1] : null;
}

/** 이 도우미가 쓰는 Storage API 모양 (supabase.storage) */
export type StorageLike = {
  from(bucket: string): {
    createSignedUrl(
      path: string,
      expiresIn: number,
      opts?: { download?: boolean | string },
    ): PromiseLike<{
      data: { signedUrl: string } | null;
      error: { message: string } | null;
    }>;
  };
};

/**
 * 10분짜리 서명 URL. 읽을 권한이 없거나(정책에 막힘) 경로 형식이 틀리면 null.
 * storage는 사용자 세션 클라이언트의 supabase.storage여야 한다(권한 판단을 Storage 정책에 맡긴다).
 * 내려받기로 열어(Content-Disposition: attachment) 브라우저가 파일 안의 스크립트를 이 사이트 문맥에서 실행하지 않게 한다.
 */
export async function createEvidenceSignedUrlWith(
  storage: StorageLike,
  path: string | null | undefined,
): Promise<string | null> {
  if (!path || !EVIDENCE_PATH.test(path)) return null;
  const { data, error } = await storage
    .from(PROOF_BUCKET)
    .createSignedUrl(path, EVIDENCE_SIGNED_URL_SECONDS, { download: true });
  if (error || !data) return null;
  return data.signedUrl;
}

/**
 * 서버 컴포넌트·서버 액션에서 로그인한 사용자 권한으로 10분 서명 URL을 만든다. 권한이 없으면 null.
 *   const url = await createEvidenceSignedUrl(employment.proof_file_url);
 */
export async function createEvidenceSignedUrl(
  path: string | null | undefined,
): Promise<string | null> {
  const { createServerSupabaseClient } = await import("@/lib/supabase/server");
  const supabase = await createServerSupabaseClient();
  return createEvidenceSignedUrlWith(
    supabase.storage as unknown as StorageLike,
    path,
  );
}
