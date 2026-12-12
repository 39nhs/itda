/**
 * 로그인 뒤 돌아갈 경로(`next` 파라미터) 다루기.
 *
 * - 같은 사이트 경로만 받는다: "/"로 시작하고 "//", "/\" 로 시작하지 않으며, 제어 문자·역슬래시가 없어야 한다
 *   (브라우저가 역슬래시를 슬래시로 바꿔 다른 사이트로 나가는 것을 막는다).
 * - 역할에 맞지 않는 경로(졸업생이 /staff/..., 상담사가 졸업생 화면)는 버리고 역할의 첫 화면으로 보낸다.
 */
import type { Role } from "@/lib/auth";

const BASE = "http://next.invalid";

/** 같은 사이트 경로면 정리한 경로를, 아니면 null. */
export function safeNextPath(next: unknown): string | null {
  if (typeof next !== "string") return null;
  const s = next.trim();
  if (s.length === 0 || s.length > 512) return null;
  if (!s.startsWith("/") || s.startsWith("//")) return null;
  // 제어 문자와 역슬래시가 있으면 버린다
  if (/[\u0000-\u001f\u007f\\]/.test(s)) return null;
  let url: URL;
  try {
    url = new URL(s, BASE);
  } catch {
    return null;
  }
  if (url.origin !== BASE) return null;
  return `${url.pathname}${url.search}${url.hash}`;
}

/** 역할의 첫 화면 */
export function homeForRole(role: Role): string {
  return role === "graduate" ? "/home" : "/staff/dashboard";
}

function pathnameOf(path: string): string {
  return path.split(/[?#]/, 1)[0];
}

export function isStaffPath(path: string): boolean {
  const p = pathnameOf(path);
  return p === "/staff" || p.startsWith("/staff/");
}

/** 로그인·가입·인증 처리 경로로는 돌려보내지 않는다 (같은 화면을 다시 여는 고리를 막는다). */
function isAuthFlowPath(path: string): boolean {
  const p = pathnameOf(path);
  return (
    p === "/login" ||
    p.startsWith("/login/") ||
    p === "/signup" ||
    p.startsWith("/auth/")
  );
}

/**
 * 로그인 뒤 갈 곳. `next`가 같은 사이트 경로이고 역할에 맞으면 그곳, 아니면 역할의 첫 화면.
 * 졸업생: /staff 밖의 경로, 상담사·관리자: /staff 아래 경로만.
 */
export function destinationAfterLogin(role: Role, next: unknown): string {
  const safe = safeNextPath(next);
  if (safe && !isAuthFlowPath(safe)) {
    const staffPath = isStaffPath(safe);
    if (role === "graduate" ? !staffPath : staffPath) return safe;
  }
  return homeForRole(role);
}
