/**
 * 화면 노출 최소화 (설계서 보안 기능): 목록·상세에서 연락처 가운데를 가린다. 010-1234-5678 → 010-****-5678.
 * 전체 번호는 "보기"를 눌러 reveal_graduate_contact RPC(감사 로그)로만 받는다.
 */

/** 전화번호 가운데를 가린다. 숫자가 7자리 미만이면 끝 2자리만 남긴다. 값이 없으면 null. */
export function maskPhone(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, "");
  if (digits.length === 0) return null;
  if (digits.length < 7) {
    return `${"*".repeat(Math.max(digits.length - 2, 1))}${digits.slice(-2)}`;
  }
  const last = digits.slice(-4);
  // 서울(02)은 앞 2자리, 나머지는 앞 3자리
  const headLen = digits.startsWith("02") ? 2 : 3;
  const head = digits.slice(0, headLen);
  const middleLen = digits.length - headLen - 4;
  return `${head}-${"*".repeat(Math.max(middleLen, 1))}-${last}`;
}

/** abc@example.com → a***@example.com (DB의 mask_email과 같은 모양) */
export function maskEmail(email: string | null | undefined): string | null {
  if (!email) return null;
  const at = email.indexOf("@");
  if (at <= 0) return null;
  return `${email.slice(0, 1)}***${email.slice(at)}`;
}
