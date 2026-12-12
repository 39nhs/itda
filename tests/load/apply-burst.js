// k6 부하 테스트: 신청 오픈 순간 동시 신청 (계획서 CI/CD 9단계, E21)
//
// 가상 사용자 300명이 정원 30인 선착순 프로그램에 동시에 apply_to_program RPC를 부른다.
// 통과 기준
//   - 확정(confirmed) 정확히 정원만큼 (기본 30)
//   - 중복 신청 0건 (같은 사람이 두 번 눌러도 신청은 하나 = 멱등)
//   - 신청 응답 95% 구간 1초 이내
//
// 실행 (staging에만. 운영 DB에 돌리지 않는다)
//   k6 run tests/load/apply-burst.js \
//     -e SUPABASE_URL=https://<ref>.supabase.co -e SUPABASE_ANON_KEY=... \
//     -e PROGRAM_ID=<uuid> -e USER_TOKENS_FILE=./tokens.txt
//
// 환경변수
//   SUPABASE_URL, SUPABASE_ANON_KEY     필수. (.env.example의 NEXT_PUBLIC_SUPABASE_URL/ANON_KEY 값)
//   PROGRAM_ID                          필수. 신청 오픈 상태인 선착순 프로그램
//   CAPACITY                            기본 30. 프로그램 행의 정원과 같아야 한다
//   VUS                                 기본 300
//   사용자 토큰 (셋 중 하나, VUS개 이상):
//     USER_TOKENS_FILE                  한 줄에 access token 하나
//     USER_TOKENS                       쉼표로 구분한 access token
//     LOAD_USER_EMAIL_PATTERN + LOAD_TEST_PASSWORD
//                                       setup()에서 비밀번호 로그인으로 토큰을 받는다.
//                                       예: load-{n}@example.test → load-1@…, load-300@…
//                                           load-{n3}@example.test → load-001@…, load-300@…
//                                       Supabase Auth 로그인 속도 제한에 걸리면 staging에서 한도를 올린다.
//   DOUBLE_SUBMIT                       기본 1. 1이면 같은 사용자가 같은 요청을 한 번 더 보내 결과가 같은지 본다
//   CONFIRMED_STATUSES                  기본 "confirmed,확정". 응답·DB에서 확정으로 볼 상태 값
//   ALLOWED_REJECTIONS                  기본 "waitlist_full". 오류 응답이어도 정상으로 볼 RPC 오류 코드
//                                       (대기 한도가 VUS - CAPACITY보다 작으면 waitlist_full이 나온다)
//   RPC_PROGRAM_ARG                     기본 "p_program_id". apply_to_program 인자 이름
//                                       (20261215001000_program_apply_engine.sql: apply_to_program(p_program_id uuid))
//   SUPABASE_SERVICE_ROLE_KEY           선택. 있으면 teardown()에서 applications를 직접 세어 DB 기준으로 확인한다
//                                       (k6는 서버 쪽 스크립트다. 이 키를 브라우저 코드에 넣지 않는다)
//
// 준비물: staging 시드에 가상 사용자 VUS명(가입·승인 완료, 자격 충족, 제한 없음)과 위 프로그램.
// 실제 개인정보를 쓰지 않는다.

import http from "k6/http";
import { check, fail } from "k6";
import { Counter, Trend } from "k6/metrics";

const SUPABASE_URL = (__ENV.SUPABASE_URL || "").replace(/\/$/, "");
const ANON_KEY = __ENV.SUPABASE_ANON_KEY || "";
const SERVICE_ROLE_KEY = __ENV.SUPABASE_SERVICE_ROLE_KEY || "";
const PROGRAM_ID = __ENV.PROGRAM_ID || "";
const CAPACITY = parseInt(__ENV.CAPACITY || "30", 10);
const VUS = parseInt(__ENV.VUS || "300", 10);
const DOUBLE_SUBMIT = (__ENV.DOUBLE_SUBMIT || "1") === "1";
const RPC_PROGRAM_ARG = __ENV.RPC_PROGRAM_ARG || "p_program_id";
const list = (value) =>
  value
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
const CONFIRMED = list(__ENV.CONFIRMED_STATUSES || "confirmed,확정");
const ALLOWED_REJECTIONS = list(__ENV.ALLOWED_REJECTIONS || "waitlist_full");

// open()은 init 단계에서만 쓸 수 있다.
const FILE_TOKENS = __ENV.USER_TOKENS_FILE
  ? open(__ENV.USER_TOKENS_FILE)
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean)
  : [];

const applyConfirmed = new Counter("apply_confirmed");
const applyOther = new Counter("apply_other_result");
const applyRejected = new Counter("apply_rejected");
const applyErrors = new Counter("apply_errors");
const idempotencyMismatch = new Counter("idempotency_mismatch");
const dbConfirmed = new Counter("db_confirmed");
const dbDuplicates = new Counter("db_duplicates");
const applyDuration = new Trend("apply_duration", true);

export const options = {
  scenarios: {
    burst: {
      // 모든 가상 사용자가 한꺼번에 시작해 각자 한 번씩 신청한다.
      executor: "per-vu-iterations",
      vus: VUS,
      iterations: 1,
      maxDuration: "2m",
    },
  },
  setupTimeout: "5m",
  thresholds: {
    apply_duration: ["p(95)<1000"],
    apply_confirmed: [`count==${CAPACITY}`],
    apply_errors: ["count==0"],
    idempotency_mismatch: ["count==0"],
    db_duplicates: ["count==0"],
    // DB 직접 확인은 service role 키가 있을 때만
    ...(SERVICE_ROLE_KEY ? { db_confirmed: [`count==${CAPACITY}`] } : {}),
  },
  summaryTrendStats: ["avg", "min", "med", "p(90)", "p(95)", "p(99)", "max"],
};

function headers(token) {
  return {
    apikey: ANON_KEY,
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
  };
}

function signIn(email, password) {
  const res = http.post(
    `${SUPABASE_URL}/auth/v1/token?grant_type=password`,
    JSON.stringify({ email, password }),
    {
      headers: { apikey: ANON_KEY, "Content-Type": "application/json" },
      tags: { name: "sign_in" },
    },
  );
  if (res.status !== 200) fail(`로그인 실패 (${email}): HTTP ${res.status}`);
  return res.json("access_token");
}

function resolveTokens() {
  if (FILE_TOKENS.length > 0) return FILE_TOKENS;
  if (__ENV.USER_TOKENS) {
    return __ENV.USER_TOKENS.split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  }
  const pattern = __ENV.LOAD_USER_EMAIL_PATTERN;
  const password = __ENV.LOAD_TEST_PASSWORD;
  if (pattern && password) {
    const tokens = [];
    for (let n = 1; n <= VUS; n += 1) {
      const email = pattern
        .replace("{n3}", String(n).padStart(3, "0"))
        .replace("{n}", String(n));
      tokens.push(signIn(email, password));
    }
    return tokens;
  }
  return [];
}

// apply_to_program은 {"application_id", "program_id", "status", "waitlist_no", ...} jsonb를 돌려준다.
// status: "confirmed"(확정) / "waitlisted"(대기) / "submitted"(선발형 접수). 오류는 HTTP 400 본문의 message에
// 오류 코드(waitlist_full 등)가 들어 있다. 다른 모양(문자열·배열)도 그대로 받아 둔다.
function resultStatus(res) {
  let body;
  try {
    body = res.json();
  } catch {
    return String(res.body || "");
  }
  if (Array.isArray(body)) body = body[0];
  if (body && typeof body === "object")
    return String(body.status ?? body.result ?? "");
  return String(body ?? "");
}

// 4xx 응답 본문에 허용된 RPC 오류 코드가 있으면 그 코드를, 아니면 null.
function rejectionCode(res) {
  if (res.status < 400 || res.status >= 500) return null;
  const body = String(res.body || "");
  return ALLOWED_REJECTIONS.find((code) => body.includes(code)) ?? null;
}

function apply(token, round) {
  return http.post(
    `${SUPABASE_URL}/rest/v1/rpc/apply_to_program`,
    JSON.stringify({ [RPC_PROGRAM_ARG]: PROGRAM_ID }),
    { headers: headers(token), tags: { name: "apply_to_program", round } },
  );
}

export function setup() {
  if (!SUPABASE_URL || !ANON_KEY || !PROGRAM_ID) {
    fail("SUPABASE_URL, SUPABASE_ANON_KEY, PROGRAM_ID가 필요하다");
  }
  const tokens = resolveTokens();
  if (tokens.length < VUS) {
    fail(`사용자 토큰이 ${VUS}개 필요한데 ${tokens.length}개다`);
  }
  // 임곗값이 "데이터 없음"으로 건너뛰지 않게 0을 한 번 기록한다.
  applyConfirmed.add(0);
  applyErrors.add(0);
  idempotencyMismatch.add(0);
  dbDuplicates.add(0);
  if (SERVICE_ROLE_KEY) dbConfirmed.add(0);
  return { tokens: tokens.slice(0, VUS) };
}

export default function applyBurst(data) {
  const token = data.tokens[__VU - 1];

  const res = apply(token, "first");
  applyDuration.add(res.timings.duration);

  const rejection = rejectionCode(res);
  const ok = check(res, {
    "신청 응답 2xx 또는 허용된 거절": (r) =>
      (r.status >= 200 && r.status < 300) || rejection !== null,
  });
  if (!ok) {
    applyErrors.add(1);
    return;
  }

  const status = rejection ?? resultStatus(res);
  if (rejection) applyRejected.add(1, { code: rejection });
  else if (CONFIRMED.includes(status)) applyConfirmed.add(1);
  else applyOther.add(1, { status });

  if (DOUBLE_SUBMIT) {
    // 같은 사람이 버튼을 두 번 누른 경우: 새 신청이 생기지 않고 같은 결과여야 한다.
    const again = apply(token, "second");
    applyDuration.add(again.timings.duration);
    const againStatus = rejectionCode(again) ?? resultStatus(again);
    const sameResult = again.status < 500 && againStatus === status;
    if (!check(again, { "두 번째 신청도 같은 결과(멱등)": () => sameResult })) {
      idempotencyMismatch.add(1);
    }
  }
}

export function teardown() {
  if (!SERVICE_ROLE_KEY) {
    console.log(
      "SUPABASE_SERVICE_ROLE_KEY가 없어 DB 직접 확인은 건너뜀 (응답 기준으로만 판정)",
    );
    return;
  }
  const res = http.get(
    `${SUPABASE_URL}/rest/v1/applications?program_id=eq.${encodeURIComponent(PROGRAM_ID)}&select=graduate_id,status`,
    {
      headers: {
        apikey: SERVICE_ROLE_KEY,
        Authorization: `Bearer ${SERVICE_ROLE_KEY}`,
      },
      tags: { name: "verify" },
    },
  );
  if (res.status !== 200) fail(`applications 조회 실패: HTTP ${res.status}`);

  const rows = res.json();
  const seen = {};
  let duplicates = 0;
  let confirmed = 0;
  for (const row of rows) {
    if (seen[row.graduate_id]) duplicates += 1;
    seen[row.graduate_id] = true;
    if (CONFIRMED.includes(row.status)) confirmed += 1;
  }
  dbDuplicates.add(duplicates);
  dbConfirmed.add(confirmed);
  console.log(
    `DB 확인: 신청 ${rows.length}건, 확정 ${confirmed}건(정원 ${CAPACITY}), 중복 ${duplicates}건`,
  );
}
