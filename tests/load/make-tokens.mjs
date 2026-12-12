#!/usr/bin/env node
// k6 부하 테스트(apply-burst.js)에 넘길 토큰 파일(USER_TOKENS_FILE)을 미리 만든다.
//
// apply-burst.js는 setup()에서 가상 계정 300개로 바로 로그인할 수도 있지만, Supabase Auth의
// 로그인 속도 제한에 걸리면 테스트가 시작도 못 한다. 이 스크립트는 동시 로그인 수를 낮추고
// 429가 오면 기다렸다 다시 시도해, 테스트 전에 천천히 토큰을 받아 둔다.
// access token은 기본 1시간 유효하므로 만든 뒤 바로 k6를 돌린다.
//
// 실행 (staging에만. 가상 계정만 쓴다)
//   SUPABASE_URL=https://<ref>.supabase.co SUPABASE_ANON_KEY=... \
//   LOAD_USER_EMAIL_PATTERN='load-{n3}@example.test' LOAD_TEST_PASSWORD=... \
//   node tests/load/make-tokens.mjs
//   k6 run -e USER_TOKENS_FILE=<출력된 경로> ... tests/load/apply-burst.js
//
// 환경변수 (이름은 apply-burst.js와 같다)
//   SUPABASE_URL, SUPABASE_ANON_KEY   필수. 없으면 NEXT_PUBLIC_SUPABASE_URL/ANON_KEY를 쓴다
//   LOAD_USER_EMAIL_PATTERN           필수. {n} → 1..VUS, {n3} → 001..300
//   LOAD_TEST_PASSWORD                필수. 가상 계정 공통 비밀번호
//   VUS                               기본 300. 만들 토큰 수
//   OUT                               기본 <OS 임시 폴더>/itda-k6-tokens.txt. 한 줄에 토큰 하나.
//                                     토큰이 저장소에 섞이지 않도록 기본값을 저장소 밖에 둔다
//   CONCURRENCY                       기본 5. 동시 로그인 수

import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const url = need("SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_URL").replace(/\/$/, "");
const anonKey = need("SUPABASE_ANON_KEY", "NEXT_PUBLIC_SUPABASE_ANON_KEY");
const pattern = need("LOAD_USER_EMAIL_PATTERN");
const password = need("LOAD_TEST_PASSWORD");
const count = parseInt(process.env.VUS || "300", 10);
const out = process.env.OUT || join(tmpdir(), "itda-k6-tokens.txt");
const concurrency = parseInt(process.env.CONCURRENCY || "5", 10);
const maxAttempts = 5;

function need(name, fallback) {
  const v = process.env[name] || (fallback && process.env[fallback]);
  if (!v) {
    console.error(`✖ 환경변수 ${name}가 없다.`);
    process.exit(2);
  }
  return v;
}

const emailFor = (n) =>
  pattern.replace("{n3}", String(n).padStart(3, "0")).replace("{n}", String(n));

async function signIn(email) {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(`${url}/auth/v1/token?grant_type=password`, {
      method: "POST",
      headers: { apikey: anonKey, "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    if (res.ok) return (await res.json()).access_token;
    if (res.status === 429 && attempt < maxAttempts) {
      await new Promise((r) => setTimeout(r, 10_000 * attempt));
      continue;
    }
    // 응답 본문에 비밀 값은 없지만, 로그에는 이메일과 상태만 남긴다.
    throw new Error(`${email}: 로그인 실패 (HTTP ${res.status})`);
  }
}

const tokens = new Array(count);
let next = 0;
await Promise.all(
  Array.from({ length: concurrency }, async () => {
    while (next < count) {
      const i = next++;
      tokens[i] = await signIn(emailFor(i + 1));
    }
  }),
);

writeFileSync(out, tokens.join("\n") + "\n");
console.log(`✔ 토큰 ${tokens.length}개를 ${out}에 썼다.`);
