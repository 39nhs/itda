import "server-only";

/**
 * 로그인 5회 실패 15분 잠금, 가입 본인 확인 3회 실패 10분 잠금 (설계서 "보안 기능 > 로그인", 온보딩 2단계).
 *
 * Supabase Auth에 비밀번호를 보내기 전에 DB의 잠금 표(auth_lockouts)를 보고, 결과를 다시 기록한다.
 * 잠금 RPC(auth_guard_check / auth_guard_fail / auth_guard_reset)는 service_role 전용이다.
 * 그래서 이 파일은 서버(서버 액션)에서만 쓴다. 숫자(5회·15분, 3회·10분)는 settings의 security.*_lock에서 읽는다.
 *
 * 화면(로그인·가입 서버 액션)에서 부르는 방법은 docs/security.md "로그인 잠금".
 */
import {
  parseInput,
  loginInputSchema,
  identityInputSchema,
} from "./validation";
import { asRpcClient, callRpc, type RpcClient } from "./rpc";

export type GuardKind = "login" | "identity";

export type GuardStatus = {
  locked: boolean;
  /** 잠금이 풀리는 시각(UTC ISO). 잠기지 않았으면 null */
  lockedUntil: string | null;
  /** 잠금이 풀릴 때까지 남은 초 */
  retryAfterSeconds: number;
  /** 잠기기까지 남은 실패 횟수 */
  remaining: number;
};

type GuardRow = {
  locked: boolean;
  locked_until: string | null;
  retry_after_seconds: number;
  remaining: number;
};

function toStatus(r: GuardRow): GuardStatus {
  return {
    locked: Boolean(r.locked),
    lockedUntil: r.locked_until ?? null,
    retryAfterSeconds: Number(r.retry_after_seconds ?? 0),
    remaining: Number(r.remaining ?? 0),
  };
}

/** 로그인 잠금 열쇠: 소문자 이메일 (DB에는 SHA-256으로만 저장된다) */
export function loginKey(email: string): string {
  return email.trim().toLowerCase();
}

/** 본인 확인 잠금 열쇠: 계정과 학번 둘 다. 어느 하나라도 잠기면 막는다(계정을 바꿔 가며 남의 학번을 맞히는 것 방지). */
export function identityKeys(userId: string, studentNo: string): string[] {
  return [`user:${userId}`, `student:${studentNo.trim().toUpperCase()}`];
}

export async function checkLock(
  admin: RpcClient,
  kind: GuardKind,
  key: string,
): Promise<GuardStatus> {
  return toStatus(
    await callRpc<GuardRow>(admin, "auth_guard_check", {
      p_kind: kind,
      p_key: key,
    }),
  );
}

export async function recordFailure(
  admin: RpcClient,
  kind: GuardKind,
  key: string,
): Promise<GuardStatus> {
  return toStatus(
    await callRpc<GuardRow>(admin, "auth_guard_fail", {
      p_kind: kind,
      p_key: key,
    }),
  );
}

export async function clearFailures(
  admin: RpcClient,
  kind: GuardKind,
  key: string,
): Promise<void> {
  await callRpc<boolean>(admin, "auth_guard_reset", {
    p_kind: kind,
    p_key: key,
  });
}

/** 여러 열쇠 중 가장 늦게 풀리는 잠금을 고른다 */
function worst(statuses: GuardStatus[]): GuardStatus {
  const locked = statuses.filter((s) => s.locked);
  if (locked.length) {
    return locked.reduce((a, b) =>
      a.retryAfterSeconds >= b.retryAfterSeconds ? a : b,
    );
  }
  return statuses.reduce((a, b) => (a.remaining <= b.remaining ? a : b));
}

// ───────────── 로그인 ─────────────

export type SignInResult =
  | { ok: true }
  | { ok: false; code: "invalid_input"; fields: Record<string, string> }
  | {
      ok: false;
      code: "locked";
      lockedUntil: string | null;
      retryAfterSeconds: number;
    }
  | { ok: false; code: "invalid_credentials"; remaining: number }
  /** 이메일 미인증, Supabase 요청 한도 등. 실패 횟수에 넣지 않는다 */
  | { ok: false; code: "auth_error"; authCode: string | null };

export type SignInDeps = {
  /** service role로 감싼 RPC 클라이언트 */
  admin: RpcClient;
  /** Supabase Auth 로그인. 사용자 세션 클라이언트의 signInWithPassword를 그대로 넘긴다 */
  signIn: (
    email: string,
    password: string,
  ) => Promise<{ error: { code?: string | null; message: string } | null }>;
};

/** Supabase가 "아이디나 비밀번호가 틀림"으로 돌려준 오류인가 */
export function isInvalidCredentials(error: {
  code?: string | null;
  message: string;
}): boolean {
  return (
    error.code === "invalid_credentials" ||
    /invalid login credentials/i.test(error.message)
  );
}

/**
 * 잠금을 확인하고 로그인한다.
 *   1. 형식이 틀리면 invalid_input (실패로 세지 않음)
 *   2. 잠겨 있으면 Supabase에 보내지 않고 locked
 *   3. 비밀번호가 틀리면 실패를 기록하고 invalid_credentials(남은 횟수) 또는 locked
 *   4. 성공하면 실패 기록을 지운다
 */
export async function signInWithLockout(
  input: { email: unknown; password: unknown },
  deps: SignInDeps,
): Promise<SignInResult> {
  const parsed = parseInput(loginInputSchema, input);
  if (!parsed.ok)
    return { ok: false, code: "invalid_input", fields: parsed.fields };
  const { email, password } = parsed.data;
  const key = loginKey(email);

  const before = await checkLock(deps.admin, "login", key);
  if (before.locked) {
    return {
      ok: false,
      code: "locked",
      lockedUntil: before.lockedUntil,
      retryAfterSeconds: before.retryAfterSeconds,
    };
  }

  const { error } = await deps.signIn(email, password);
  if (!error) {
    await clearFailures(deps.admin, "login", key);
    return { ok: true };
  }
  if (!isInvalidCredentials(error)) {
    return { ok: false, code: "auth_error", authCode: error.code ?? null };
  }
  const after = await recordFailure(deps.admin, "login", key);
  if (after.locked) {
    return {
      ok: false,
      code: "locked",
      lockedUntil: after.lockedUntil,
      retryAfterSeconds: after.retryAfterSeconds,
    };
  }
  return { ok: false, code: "invalid_credentials", remaining: after.remaining };
}

// ───────────── 가입 본인 확인 (register_graduate) ─────────────

export type IdentityInput = {
  studentNo: unknown;
  name: unknown;
  birth: unknown;
  email: unknown;
};

export type RegisterResult =
  | {
      ok: true;
      data: {
        graduate_id: string;
        approval_status: string;
        code: string | null;
        counselor_id: string | null;
      };
    }
  | { ok: false; code: "invalid_input"; fields: Record<string, string> }
  | {
      ok: false;
      code: "locked";
      lockedUntil: string | null;
      retryAfterSeconds: number;
    }
  /** 명단의 학번은 있는데 이름·생년월일이 다름 */
  | { ok: false; code: "identity_mismatch"; remaining: number }
  /** register_graduate의 다른 오류: not_authenticated, forbidden, already_registered(detail: a***@...) 등 */
  | { ok: false; code: string; detail: string | null };

export type RegisterDeps = {
  /** service role로 감싼 RPC 클라이언트 (잠금 기록) */
  admin: RpcClient;
  /** 로그인한 사용자 세션의 RPC 클라이언트 (register_graduate는 본인으로 불러야 한다) */
  user: RpcClient;
  /** 로그인한 사용자 id */
  userId: string;
};

/**
 * 잠금을 확인하고 register_graduate를 부른다. 이름·생년월일이 명단과 다르면(roster_not_found / identity_mismatch)
 * 계정과 학번 두 열쇠에 실패를 기록한다. 3회 실패하면 10분 잠금 → 화면은 "상담사 확인 요청"을 안내한다.
 */
export async function registerGraduateWithLockout(
  input: IdentityInput,
  deps: RegisterDeps,
): Promise<RegisterResult> {
  const parsed = parseInput(identityInputSchema, input);
  if (!parsed.ok)
    return { ok: false, code: "invalid_input", fields: parsed.fields };
  const { studentNo, name, birth, email } = parsed.data;
  const keys = identityKeys(deps.userId, studentNo);

  const before = worst(
    await Promise.all(keys.map((k) => checkLock(deps.admin, "identity", k))),
  );
  if (before.locked) {
    return {
      ok: false,
      code: "locked",
      lockedUntil: before.lockedUntil,
      retryAfterSeconds: before.retryAfterSeconds,
    };
  }

  const { data, error } = await deps.user.rpc("register_graduate", {
    p_student_no: studentNo,
    p_name: name,
    p_birth: birth,
    p_email: email,
  });
  if (!error) {
    await Promise.all(
      keys.map((k) => clearFailures(deps.admin, "identity", k)),
    );
    return {
      ok: true,
      data: data as Extract<RegisterResult, { ok: true }>["data"],
    };
  }
  if (
    error.message === "roster_not_found" &&
    error.details === "identity_mismatch"
  ) {
    const after = worst(
      await Promise.all(
        keys.map((k) => recordFailure(deps.admin, "identity", k)),
      ),
    );
    if (after.locked) {
      return {
        ok: false,
        code: "locked",
        lockedUntil: after.lockedUntil,
        retryAfterSeconds: after.retryAfterSeconds,
      };
    }
    return { ok: false, code: "identity_mismatch", remaining: after.remaining };
  }
  return { ok: false, code: error.message, detail: error.details ?? null };
}

// ───────────── 서버 액션에서 바로 쓰는 묶음 ─────────────

async function serviceRpc(): Promise<RpcClient> {
  const { createServiceRoleClient } = await import("@/lib/supabase/admin");
  return asRpcClient(createServiceRoleClient());
}

type AuthClient = {
  auth: {
    signInWithPassword: (c: {
      email: string;
      password: string;
      options?: { captchaToken?: string };
    }) => Promise<{
      error: { code?: string | null; message: string } | null;
    }>;
  };
};

/**
 * 로그인 서버 액션용: 쿠키 세션 클라이언트로 로그인하고 잠금을 적용한다.
 * 성공하면 세션 쿠키가 심어지므로 호출한 쪽에서 redirect 하면 된다.
 * 로그인 뒤 같은 요청에서 역할 등을 읽으려면 그 세션 클라이언트를 `supabase`로 넘겨 같은 클라이언트를 쓴다.
 */
export async function signInWithPasswordGuarded(
  email: unknown,
  password: unknown,
  client?: AuthClient,
  /** CAPTCHA(X1): `supabaseCaptchaOptions(form)` (lib/security/captcha.ts). 틀리면 auth_error(captcha_failed), 실패로 세지 않음 */
  options: { captchaToken?: string } = {},
): Promise<SignInResult> {
  let supabase: AuthClient;
  if (client) supabase = client;
  else {
    const { createServerSupabaseClient } =
      await import("@/lib/supabase/server");
    supabase = await createServerSupabaseClient();
  }
  return signInWithLockout(
    { email, password },
    {
      admin: await serviceRpc(),
      signIn: async (e, p) => {
        const { error } = await supabase.auth.signInWithPassword({
          email: e,
          password: p,
          ...(options.captchaToken ? { options } : {}),
        });
        return {
          error: error
            ? { code: error.code ?? null, message: error.message }
            : null,
        };
      },
    },
  );
}

/**
 * 가입 2단계 서버 액션용: 로그인한 사용자로 register_graduate를 부르고 잠금을 적용한다.
 * 같은 요청에서 막 로그인(verifyOtp·signUp)한 경우처럼 이미 세션 클라이언트와 사용자 id가 있으면 `session`으로 넘긴다
 * (새 클라이언트가 방금 심은 쿠키를 못 읽는 일을 피한다).
 */
export async function registerGraduateGuarded(
  input: IdentityInput,
  session?: {
    supabase: Parameters<typeof asRpcClient>[0];
    userId: string;
  },
): Promise<RegisterResult> {
  let user: RpcClient;
  let userId: string;
  if (session) {
    user = asRpcClient(session.supabase);
    userId = session.userId;
  } else {
    const { createServerSupabaseClient } =
      await import("@/lib/supabase/server");
    const supabase = await createServerSupabaseClient();
    const { data } = await supabase.auth.getUser();
    if (!data.user)
      return { ok: false, code: "not_authenticated", detail: null };
    user = asRpcClient(supabase);
    userId = data.user.id;
  }
  return registerGraduateWithLockout(input, {
    admin: await serviceRpc(),
    user,
    userId,
  });
}
