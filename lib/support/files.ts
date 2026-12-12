/**
 * 증빙 파일 검사와 저장 경로 (순수 함수, 서버·클라이언트 공용).
 *
 * 설계서 보안 기능 "파일 업로드": 취업 증빙·불참 이의 증빙은 PDF·이미지, 10MB 이하, 비공개 저장소.
 * 같은 제한을 Storage 버킷(proofs, 20261216003000)에도 걸어 두었다. 브라우저 검사는 빠른 안내용이다.
 */

/** 비공개 증빙 파일 버킷 */
export const PROOF_BUCKET = "proofs";

export const PROOF_MAX_MB = 10;
export const PROOF_MAX_BYTES = PROOF_MAX_MB * 1024 * 1024;

/** 확장자 → MIME. 브라우저가 type을 비워 보낼 때(HEIC 등) 확장자로 판단한다. */
const PROOF_TYPES: Record<string, string> = {
  pdf: "application/pdf",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  heic: "image/heic",
  heif: "image/heif",
};

export const PROOF_MIME_TYPES = [...new Set(Object.values(PROOF_TYPES))];

/** `<input accept>` 값 */
export const PROOF_ACCEPT = [
  ...PROOF_MIME_TYPES,
  ...Object.keys(PROOF_TYPES).map((ext) => `.${ext}`),
].join(",");

export type ProofFileError = "type" | "size" | "empty";

export type FileLike = { name: string; size: number; type: string };

export function fileExtension(name: string): string {
  const m = /\.([A-Za-z0-9]+)$/.exec(name.trim());
  return m ? m[1].toLowerCase() : "";
}

/** 올릴 때 쓸 MIME. 형식이 맞지 않으면 null */
export function proofContentType(file: FileLike): string | null {
  const ext = fileExtension(file.name);
  const byExt = PROOF_TYPES[ext];
  if (!byExt) return null;
  const type = file.type.trim().toLowerCase();
  if (type === "" || type === "application/octet-stream") return byExt;
  return PROOF_MIME_TYPES.includes(type) ? type : null;
}

/** 증빙 파일 검사. 문제가 없으면 null */
export function validateProofFile(file: FileLike): ProofFileError | null {
  if (proofContentType(file) === null) return "type";
  if (file.size <= 0) return "empty";
  if (file.size > PROOF_MAX_BYTES) return "size";
  return null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(v: unknown): v is string {
  return typeof v === "string" && UUID.test(v);
}

/**
 * 저장 경로: `<본인 uid>/employment/<무작위 id>.<확장자>`.
 * 원래 파일 이름은 개인 정보가 들어 있을 수 있어 경로에 넣지 않는다.
 */
export function proofPath(
  userId: string,
  fileName: string,
  id: string,
  folder: "employment" = "employment",
): string {
  if (!isUuid(userId)) throw new Error("userId가 uuid가 아님");
  const ext = fileExtension(fileName);
  if (!PROOF_TYPES[ext]) throw new Error(`올릴 수 없는 확장자: ${ext}`);
  const safeId = id.replace(/[^A-Za-z0-9-]/g, "");
  if (!safeId) throw new Error("파일 id가 비어 있음");
  return `${userId}/${folder}/${safeId}.${ext}`;
}

/** 서버 액션에서 받은 경로가 본인 폴더의 증빙 경로인가 (report_employment도 다시 확인한다) */
export function isOwnProofPath(path: string, userId: string): boolean {
  if (path.includes("..") || path.includes("\\")) return false;
  const parts = path.split("/");
  return (
    parts.length === 3 &&
    parts[0] === userId &&
    parts[1] === "employment" &&
    /^[A-Za-z0-9-]+\.[a-z0-9]+$/.test(parts[2]) &&
    Boolean(PROOF_TYPES[fileExtension(parts[2])])
  );
}
