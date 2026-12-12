// k6 부하 테스트: 실서비스 목표 (설계서 "비기능 요구사항": 동시 1,000명에서 신청 응답 95% 구간 1초 이내, X1)
//
// apply-burst.js(데모 목표 300명)의 변형이다. 두 시나리오를 함께 돌린다.
//   apply  : 가상 사용자 1,000명이 오픈 순간 한꺼번에 apply_to_program을 한 번씩(+ 같은 요청 한 번 더) 부른다.
//   browse : 같은 시간에 프로그램 목록·경쟁률(program_stats)을 초당 READ_RPS번 읽는다 (오픈 직후 새로고침 몰림).
// 통과 기준
//   - 확정(confirmed) 정확히 정원만큼, 중복 신청 0건, 같은 요청 두 번은 같은 결과(멱등)
//   - 신청 응답 95% 구간 1초 이내 (설계서)
//   - 목록·경쟁률 읽기 95% 구간 1초 이내, 오류율 1% 미만 (임의 값: 설계서 "일반 화면 로딩 2초"의 절반을 API 몫으로)
//
// 실행 (staging에만. 운영 DB에 돌리지 않는다. Supabase 요금제의 동시 연결·요청 한도를 먼저 확인한다)
//   1) 가상 사용자 1,000명: LOAD_USER_COUNT=1000 pnpm db:seed-users --load-users   (staging service role 키로)
//   2) 토큰 미리 받기:     VUS=1000 node tests/load/make-tokens.mjs
//   3) k6 run tests/load/preprod-1000.js \
//        -e SUPABASE_URL=https://<ref>.supabase.co -e SUPABASE_ANON_KEY=... \
//        -e PROGRAM_ID=<uuid> -e CAPACITY=30 -e USER_TOKENS_FILE=<2)의 출력 경로>
//   GitHub Actions: docs/ci/load.yml을 script=preprod-1000.js, vus=1000으로 수동 실행
//
// 환경변수 (이름은 apply-burst.js와 같다)
//   SUPABASE_URL, SUPABASE_ANON_KEY, PROGRAM_ID   필수
//   CAPACITY                 기본 30
//   VUS                      기본 1000
//   USER_TOKENS_FILE / USER_TOKENS               사용자 access token (VUS개 이상). 1,000명은 setup() 로그인 대신 미리 받는다
//   READ_RPS                 기본 200. browse 시나리오의 초당 읽기 수 (임의 값)
//   READ_DURATION            기본 60s
//   DOUBLE_SUBMIT            기본 1
//   CONFIRMED_STATUSES       기본 "confirmed,확정"
//   ALLOWED_REJECTIONS       기본 "waitlist_full"
//   SUPABASE_SERVICE_ROLE_KEY  선택. 있으면 teardown()에서 applications를 직접 센다
//
// 실제 개인정보를 쓰지 않는다. 가상 계정(load-001@example.test …)만 쓴다.

import http from "k6/http";
import { check, fail } from "k6";
import { Counter, Rate, Trend } from "k6/metrics";

const SUPABASE_URL = (__ENV.SUPABASE_URL || "").replace(/\/$/, "");
const ANON_KEY = __ENV.SUPABASE_ANON_KEY || "";
const SERVICE_ROLE_KEY = __ENV.SUPABASE_SERVICE_ROLE_KEY || "";
const PROGRAM_ID = __ENV.PROGRAM_ID || "";
const CAPACITY = parseInt(__ENV.CAPACITY || "30", 10);
const VUS = parseInt(__ENV.VUS || "1000", 10);
const READ_RPS = parseInt(__ENV.READ_RPS || "200", 10);
const READ_DURATION = __ENV.READ_DURATION || "60s";
const DOUBLE_SUBMIT = (__ENV.DOUBLE_SUBMIT || "1") === "1";
const list = (v) =>
  v
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
const CONFIRMED = list(__ENV.CONFIRMED_STATUSES || "confirmed,확정");
const ALLOWED_REJECTIONS = list(__ENV.ALLOWED_REJECTIONS || "waitlist_full");

const FILE_TOKENS = __ENV.USER_TOKENS_FILE
  ? open(__ENV.USER_TOKENS_FILE)
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean)
  : [];

const applyConfirmed = new Counter("apply_confirmed");
const applyErrors = new Counter("apply_errors");
const idempotencyMismatch = new Counter("idempotency_mismatch");
const dbConfirmed = new Counter("db_confirmed");
const dbDuplicates = new Counter("db_duplicates");
const applyDuration = new Trend("apply_duration", true);
const readDuration = new Trend("read_duration", true);
const readFailed = new Rate("read_failed");

export const options = {
  scenarios: {
    apply: {
      executor: "per-vu-iterations",
      exec: "applyOnce",
      vus: VUS,
      iterations: 1,
      maxDuration: "3m",
    },
    browse: {
      executor: "constant-arrival-rate",
      exec: "browse",
      rate: READ_RPS,
      timeUnit: "1s",
      duration: READ_DURATION,
      preAllocatedVUs: Math.min(READ_RPS, 300),
      maxVUs: Math.max(READ_RPS * 2, 50),
    },
  },
  setupTimeout: "2m",
  thresholds: {
    apply_duration: ["p(95)<1000"],
    apply_confirmed: [`count==${CAPACITY}`],
    apply_errors: ["count==0"],
    idempotency_mismatch: ["count==0"],
    db_duplicates: ["count==0"],
    read_duration: ["p(95)<1000"],
    read_failed: ["rate<0.01"],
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

function resolveTokens() {
  if (FILE_TOKENS.length > 0) return FILE_TOKENS;
  if (__ENV.USER_TOKENS) return list(__ENV.USER_TOKENS);
  return [];
}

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

function rejectionCode(res) {
  if (res.status < 400 || res.status >= 500) return null;
  const body = String(res.body || "");
  return ALLOWED_REJECTIONS.find((code) => body.includes(code)) ?? null;
}

function apply(token, round) {
  return http.post(
    `${SUPABASE_URL}/rest/v1/rpc/apply_to_program`,
    JSON.stringify({ p_program_id: PROGRAM_ID }),
    { headers: headers(token), tags: { name: "apply_to_program", round } },
  );
}

export function setup() {
  if (!SUPABASE_URL || !ANON_KEY || !PROGRAM_ID) {
    fail("SUPABASE_URL, SUPABASE_ANON_KEY, PROGRAM_ID가 필요하다");
  }
  const tokens = resolveTokens();
  if (tokens.length < VUS) {
    fail(
      `사용자 토큰이 ${VUS}개 필요한데 ${tokens.length}개다 (VUS=${VUS} node tests/load/make-tokens.mjs)`,
    );
  }
  applyConfirmed.add(0);
  applyErrors.add(0);
  idempotencyMismatch.add(0);
  dbDuplicates.add(0);
  if (SERVICE_ROLE_KEY) dbConfirmed.add(0);
  return { tokens: tokens.slice(0, VUS) };
}

export function applyOnce(data) {
  const token = data.tokens[(__VU - 1) % data.tokens.length];
  const res = apply(token, "first");
  applyDuration.add(res.timings.duration);
  const rejection = rejectionCode(res);
  if (
    !check(res, {
      "신청 응답 2xx 또는 허용된 거절": (r) =>
        (r.status >= 200 && r.status < 300) || rejection !== null,
    })
  ) {
    applyErrors.add(1);
    return;
  }
  const status = rejection ?? resultStatus(res);
  if (!rejection && CONFIRMED.includes(status)) applyConfirmed.add(1);

  if (DOUBLE_SUBMIT) {
    const again = apply(token, "second");
    applyDuration.add(again.timings.duration);
    const againStatus = rejectionCode(again) ?? resultStatus(again);
    if (
      !check(again, {
        "두 번째 신청도 같은 결과(멱등)": () =>
          again.status < 500 && againStatus === status,
      })
    ) {
      idempotencyMismatch.add(1);
    }
  }
}

// 졸업생이 오픈 직후 목록·경쟁률을 새로고침하는 모양 (RLS가 걸린 사용자 토큰으로)
export function browse(data) {
  const token = data.tokens[Math.floor(Math.random() * data.tokens.length)];
  const responses = http.batch([
    [
      "GET",
      `${SUPABASE_URL}/rest/v1/program_stats?program_id=eq.${encodeURIComponent(PROGRAM_ID)}&select=*`,
      null,
      { headers: headers(token), tags: { name: "program_stats" } },
    ],
    [
      "GET",
      `${SUPABASE_URL}/rest/v1/programs?select=id,title,capacity,apply_opens_at,apply_closes_at&order=apply_opens_at.desc&limit=20`,
      null,
      { headers: headers(token), tags: { name: "programs_list" } },
    ],
  ]);
  for (const r of responses) {
    readDuration.add(r.timings.duration);
    readFailed.add(r.status !== 200);
  }
}

export function teardown() {
  if (!SERVICE_ROLE_KEY) {
    console.log("SUPABASE_SERVICE_ROLE_KEY가 없어 DB 직접 확인은 건너뜀");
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
