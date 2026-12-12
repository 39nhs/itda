// k6 동시 신청 부하 테스트 (계획서 CI/CD 9단계, 설계서 "동시 접속 처리"·테스트 계획 "동시 신청").
//
// 가상 사용자 300명이 정원 30 프로그램에 같은 순간 apply_to_program RPC를 부른다.
// 통과 기준
//   - 확정 정확히 정원(30)건: 끝난 뒤 service role 키로 applications를 세어 확인
//   - 중복 0건: 같은 졸업생의 신청 행이 2개 이상인 경우가 없음
//   - apply_to_program 응답 95% 구간 1초 이내, 서버 오류(5xx) 0건
//
// 환경변수 (이름은 .env.example과 같다)
//   NEXT_PUBLIC_SUPABASE_URL       staging Supabase 주소
//   NEXT_PUBLIC_SUPABASE_ANON_KEY  공개 키 (RPC 호출의 apikey)
//   SUPABASE_SERVICE_ROLE_KEY      시작 전·끝난 뒤 검사용 (k6를 돌리는 기계에만, 브라우저 아님)
//   PROGRAM_ID                     부하 테스트 전용 프로그램 id (신청 0건 상태로 시작)
//   USER_TOKENS_FILE               사용자 access token JSON 배열 파일 (make-tokens.mjs가 만듦)
//     또는 USER_TOKENS             쉼표로 구분한 토큰 목록
//   VUS                            가상 사용자 수, 기본 300 (토큰 수보다 많을 수 없음)
//   TAPS                           한 사용자가 동시에 보내는 요청 수, 기본 1
//                                  (설계서 "같은 사람 연타" 테스트는 VUS=1 TAPS=20)
//   EXPECTED_CAPACITY              기대 정원, 기본 30. 프로그램 행의 capacity와 다르면 시작하지 않는다
//   RPC_ARG                        apply_to_program 인자 이름, 기본 program_id
//   CONFIRMED_STATUS               applications.status의 확정 값, 기본 confirmed
//
// 실행: k6 run tests/load/apply-burst.js

import http from "k6/http";
import { check, fail, sleep } from "k6";
import exec from "k6/execution";
import { Counter } from "k6/metrics";

const env = (name, fallback) => {
  const v = __ENV[name];
  if (v !== undefined && v !== "") return v;
  if (fallback !== undefined) return fallback;
  throw new Error(`환경변수 ${name}가 없다.`);
};

const BASE = env("NEXT_PUBLIC_SUPABASE_URL").replace(/\/$/, "");
const ANON_KEY = env("NEXT_PUBLIC_SUPABASE_ANON_KEY");
const SERVICE_KEY = env("SUPABASE_SERVICE_ROLE_KEY");
const PROGRAM_ID = env("PROGRAM_ID");
const RPC_ARG = env("RPC_ARG", "program_id");
const CONFIRMED = env("CONFIRMED_STATUS", "confirmed");
const EXPECTED_CAPACITY = Number(env("EXPECTED_CAPACITY", "30"));
const TAPS = Number(env("TAPS", "1"));

// 토큰은 init 단계에서 한 번 읽는다(open은 init에서만 쓸 수 있다).
const TOKENS = __ENV.USER_TOKENS_FILE
  ? JSON.parse(open(__ENV.USER_TOKENS_FILE))
  : env("USER_TOKENS")
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean);
const VUS = Number(env("VUS", "300"));
if (TOKENS.length < VUS) {
  throw new Error(
    `토큰 ${TOKENS.length}개로는 가상 사용자 ${VUS}명을 만들 수 없다.`,
  );
}

const serverErrors = new Counter("apply_server_errors");
const okResponses = new Counter("apply_ok_responses");
const businessErrors = new Counter("apply_business_errors");

export const options = {
  scenarios: {
    burst: {
      executor: "per-vu-iterations",
      vus: VUS,
      iterations: 1,
      maxDuration: "2m",
    },
  },
  thresholds: {
    "http_req_duration{name:apply_to_program}": ["p(95)<1000"],
    apply_server_errors: ["count==0"],
    checks: ["rate==1"],
  },
  setupTimeout: "60s",
  teardownTimeout: "60s",
};

const serviceHeaders = {
  apikey: SERVICE_KEY,
  Authorization: `Bearer ${SERVICE_KEY}`,
  "Content-Type": "application/json",
};

function getJson(path, tag) {
  const res = http.get(`${BASE}/rest/v1/${path}`, {
    headers: serviceHeaders,
    tags: { name: tag },
  });
  if (res.status !== 200) fail(`${tag}: ${res.status} ${res.body}`);
  return res.json();
}

export function setup() {
  const programs = getJson(
    `programs?id=eq.${PROGRAM_ID}&select=id,capacity`,
    "setup_program",
  );
  if (programs.length !== 1) fail(`프로그램 ${PROGRAM_ID}가 없다.`);
  const capacity = programs[0].capacity;
  if (capacity !== EXPECTED_CAPACITY) {
    fail(
      `프로그램 정원이 ${capacity}다. 정원 ${EXPECTED_CAPACITY} 프로그램으로 돌린다.`,
    );
  }
  const existing = getJson(
    `applications?program_id=eq.${PROGRAM_ID}&select=id`,
    "setup_applications",
  );
  if (existing.length !== 0) {
    fail(
      `프로그램에 신청이 이미 ${existing.length}건 있다. 신청 0건 상태에서 시작한다.`,
    );
  }
  // 모든 가상 사용자가 같은 순간에 출발하도록 시작 시각을 맞춘다(오픈 순간 재현).
  return { capacity, startAt: Date.now() + 5000 };
}

export default function applyBurst(data) {
  const token = TOKENS[exec.vu.idInTest - 1];
  const wait = data.startAt - Date.now();
  if (wait > 0) sleep(wait / 1000);

  const req = {
    method: "POST",
    url: `${BASE}/rest/v1/rpc/apply_to_program`,
    body: JSON.stringify({ [RPC_ARG]: PROGRAM_ID }),
    params: {
      headers: {
        apikey: ANON_KEY,
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      tags: { name: "apply_to_program" },
    },
  };
  const responses = http.batch(Array.from({ length: TAPS }, () => req));

  for (const res of responses) {
    if (res.status >= 500 || res.status === 0) serverErrors.add(1);
    else if (res.status === 200) okResponses.add(1);
    else businessErrors.add(1); // not_open, waitlist_full 같은 정상적인 거절
  }
  check(responses, {
    "서버 오류 없음": (rs) => rs.every((r) => r.status > 0 && r.status < 500),
    // 같은 사람이 연타해도 모두 같은 결과(멱등)
    "같은 사용자의 응답이 모두 같음": (rs) =>
      rs.every((r) => r.body === rs[0].body),
  });
}

export function teardown(data) {
  const rows = getJson(
    `applications?program_id=eq.${PROGRAM_ID}&select=graduate_id,status`,
    "teardown_applications",
  );
  const confirmed = rows.filter((r) => r.status === CONFIRMED).length;
  const seen = new Set();
  let duplicates = 0;
  for (const r of rows) {
    if (seen.has(r.graduate_id)) duplicates++;
    seen.add(r.graduate_id);
  }
  console.log(
    `신청 행 ${rows.length}건, 확정 ${confirmed}건(정원 ${data.capacity}), 중복 ${duplicates}건`,
  );
  if (confirmed !== data.capacity) {
    exec.test.fail(
      `확정이 ${confirmed}건이다. 정원 ${data.capacity}건과 같아야 한다.`,
    );
  }
  if (duplicates !== 0)
    exec.test.fail(`같은 졸업생의 신청이 ${duplicates}건 중복됐다.`);
}
