/**
 * 화면 노출 최소화 (설계서 "보안 기능 > 화면 노출 최소화").
 * 목록에서는 연락처 가운데를 가리고(010-****-1234, a***@example.com), "전체 보기"를 눌렀을 때만
 * reveal_graduate_contact RPC(20261216004000)로 전체 값을 읽는다(그때 감사 로그가 남는다). 서버·브라우저 어디서나 쓸 수 있다.
 */

/**
 * 전화번호 가운데 자리를 *로 가린다. 마지막 4자리와 앞자리(지역·통신사 번호)만 남긴다.
 *   010-1234-5678 → 010-****-5678, 01012345678 → 010-****-5678, 02-123-4567 → 02-***-4567
 * 형식을 알 수 없으면 7자리 이상은 마지막 4자리, 5~6자리는 마지막 2자리만 남기고, 4자리 이하는 모두 가린다.
 * 빈 값·숫자가 없는 값은 null.
 */
export function maskPhone(phone: string | null | undefined): string | null {
  if (phone == null) return null;
  const raw = phone.trim();
  if (raw === "") return null;
  let digits = raw.replace(/\D/g, "");
  if (raw.startsWith("+82")) digits = "0" + digits.slice(2).replace(/^0/, "");

  if (/^0\d{8,10}$/.test(digits)) {
    const headLen = digits.startsWith("02") ? 2 : 3;
    const head = digits.slice(0, headLen);
    const tail = digits.slice(-4);
    const midLen = digits.length - headLen - 4;
    return `${head}-${"*".repeat(midLen)}-${tail}`;
  }
  if (digits.length === 0) return null;
  if (digits.length <= 4) return "*".repeat(digits.length);
  const keep = digits.length < 7 ? 2 : 4;
  return "*".repeat(digits.length - keep) + digits.slice(-keep);
}

/**
 * 이메일 아이디를 첫 글자만 남기고 가린다. DB의 public.mask_email()과 같은 모양이다.
 *   abc@example.com → a***@example.com
 * @가 없거나 @ 앞이 비었으면 null.
 */
export function maskEmail(email: string | null | undefined): string | null {
  if (email == null) return null;
  const at = email.indexOf("@");
  if (at <= 0) return null;
  // 서로게이트 쌍(이모지 등)을 반으로 자르지 않게 코드 포인트 단위로 첫 글자를 뗀다
  const first = Array.from(email.slice(0, at))[0] ?? "";
  return `${first}***${email.slice(at)}`;
}

/** 이름 가운데를 가린다(내보내기·알림 미리보기용). 홍길동 → 홍*동, 김철 → 김*, 한 글자는 그대로. */
export function maskName(name: string | null | undefined): string | null {
  if (name == null) return null;
  const chars = Array.from(name.trim());
  if (chars.length === 0) return null;
  if (chars.length === 1) return chars[0];
  if (chars.length === 2) return `${chars[0]}*`;
  return chars[0] + "*".repeat(chars.length - 2) + chars[chars.length - 1];
}
