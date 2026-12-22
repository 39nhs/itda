/**
 * 오류 화면에 보여 줄 오류 번호. Next.js가 서버 오류에 붙이는 digest만 쓰고,
 * 영문·숫자·`-`·`_`·`@`(64자 이내)가 아니면 보여 주지 않는다 (메시지가 새지 않게).
 */
export function errorDigest(error: unknown): string | null {
  if (typeof error !== "object" || error === null || !("digest" in error))
    return null;
  const { digest } = error as { digest: unknown };
  return typeof digest === "string" && /^[\w@-]{1,64}$/.test(digest)
    ? digest
    : null;
}
