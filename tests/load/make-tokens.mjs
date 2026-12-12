#!/usr/bin/env node
// k6 부하 테스트(apply-burst.js)에 넘길 사용자 토큰 목록을 만든다.
// staging 시드의 부하 테스트용 가상 졸업생 계정에 비밀번호로 로그인해 access token을 JSON 배열로 쓴다.
//
// 환경변수
//   NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY
//   LOAD_USER_EMAIL_PATTERN  예: load-{n}@example.test  ({n}은 001부터 3자리)
//   LOAD_USER_PASSWORD       시드 계정 공통 비밀번호 (가상 계정 전용)
//   LOAD_USER_COUNT          기본 300
//   OUT                      기본 tests/load/.tokens.json (gitignore)
//   CONCURRENCY              동시 로그인 수, 기본 10
//
// Supabase Auth의 로그인 횟수 제한(기본 5분에 30회/IP)에 걸리면 staging 프로젝트의
// Auth → Rate Limits에서 부하 테스트 동안만 올린다.

import { writeFileSync } from "node:fs";

const url = need("NEXT_PUBLIC_SUPABASE_URL").replace(/\/$/, "");
const anonKey = need("NEXT_PUBLIC_SUPABASE_ANON_KEY");
const pattern = need("LOAD_USER_EMAIL_PATTERN");
const password = need("LOAD_USER_PASSWORD");
const count = Number(process.env.LOAD_USER_COUNT || 300);
const out = process.env.OUT || "tests/load/.tokens.json";
const concurrency = Number(process.env.CONCURRENCY || 10);

function need(name) {
  const v = process.env[name];
  if (!v) {
    console.error(`✖ 환경변수 ${name}가 없다.`);
    process.exit(2);
  }
  return v;
}

async function signIn(email) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    const res = await fetch(`${url}/auth/v1/token?grant_type=password`, {
      method: "POST",
      headers: { apikey: anonKey, "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    if (res.ok) return (await res.json()).access_token;
    if (res.status === 429 && attempt < 3) {
      await new Promise((r) => setTimeout(r, 5000 * attempt));
      continue;
    }
    throw new Error(`${email}: ${res.status} ${await res.text()}`);
  }
}

const emails = Array.from({ length: count }, (_, i) =>
  pattern.replace("{n}", String(i + 1).padStart(3, "0")),
);
const tokens = new Array(count);
let next = 0;
await Promise.all(
  Array.from({ length: concurrency }, async () => {
    while (next < count) {
      const i = next++;
      tokens[i] = await signIn(emails[i]);
    }
  }),
);

writeFileSync(out, JSON.stringify(tokens));
console.log(`✔ 토큰 ${tokens.length}개를 ${out}에 썼다.`);
