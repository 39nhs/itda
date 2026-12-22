#!/usr/bin/env node
// 데모 로그인 계정에 비밀번호를 넣는다 (계획서 E20). `supabase db reset`(seed.sql 적용) 뒤에 한 번 돌린다.
//
//   pnpm db:seed-users                 # 데모 계정 14개 (supabase/seed-demo-accounts.json)
//   pnpm db:seed-users --load-users    # + 데모 4단계·부하 테스트용 가상 사용자 (기본 300명)
//
// 환경변수 (.env.local에서 읽지 않는다. 셸에서 넘긴다)
//   SUPABASE_URL                 없으면 NEXT_PUBLIC_SUPABASE_URL. 로컬은 http://127.0.0.1:54321
//   SUPABASE_SERVICE_ROLE_KEY    서버 전용 키. 이 스크립트는 개발자 PC·CI에서만 돌리고 브라우저 코드에 넣지 않는다
//   DEMO_USER_PASSWORD           데모 계정 공통 비밀번호 (8자 이상). 저장소에 적지 않는다
//   DEMO_STAFF_PASSWORD          (선택) 직원 계정만 다른 비밀번호로 둘 때
//   --load-users일 때
//     LOAD_TEST_PASSWORD         가상 사용자 공통 비밀번호 (tests/load/make-tokens.mjs와 같은 값)
//     LOAD_USER_COUNT            기본 300 (최대 1999, 실서비스 목표 부하는 1000). 이메일은 load-001@example.test … load-1000@example.test (LOAD_USER_EMAIL_PATTERN 'load-{n3}@example.test')
//   APP_ENV=production이면 실행하지 않는다.
//
// 하는 일
//   1. seed.sql이 비밀번호 없이 만든 데모 계정(고정 id)에 Admin API로 비밀번호를 넣고 이메일 확인 처리한다.
//      계정이 없으면(seed.sql이 적용되지 않음) 멈춘다. 몇 번을 돌려도 결과가 같다(멱등).
//   2. --load-users: 가상 사용자 계정을 만들거나(고정 id 90000000-…) 비밀번호를 다시 넣고, 졸업생 행을 만든다.
//      가상 사용자는 학과 "부하 테스트", 상태 종결(closed)로 둔다. 종결이면 신청은 되지만 위험도 목록·추천·
//      메일 발송에서 빠지므로 데모 대시보드와 알림이 300명으로 덮이지 않는다. 데모가 끝나면 docs/demo.md대로 지운다.

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createClient } from "@supabase/supabase-js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const args = new Set(process.argv.slice(2));

function need(name, fallback) {
  const v = process.env[name] || (fallback && process.env[fallback]);
  if (!v) {
    console.error(`✖ 환경변수 ${name}가 없다. (docs/demo.md 참고)`);
    process.exit(2);
  }
  return v;
}

if ((process.env.APP_ENV || "").toLowerCase() === "production") {
  console.error("✖ APP_ENV=production 에서는 데모 계정을 만들지 않는다.");
  process.exit(2);
}

const url = need("SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_URL").replace(/\/$/, "");
const serviceKey = need("SUPABASE_SERVICE_ROLE_KEY");
const password = need("DEMO_USER_PASSWORD");
const staffPassword = process.env.DEMO_STAFF_PASSWORD || password;
for (const [name, value] of [
  ["DEMO_USER_PASSWORD", password],
  ["DEMO_STAFF_PASSWORD", staffPassword],
]) {
  if (value.length < 8) {
    console.error(`✖ ${name}는 8자 이상이어야 한다.`);
    process.exit(2);
  }
}

const supabase = createClient(url, serviceKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});

const { accounts } = JSON.parse(
  readFileSync(join(root, "supabase", "seed-demo-accounts.json"), "utf8"),
);

async function getUser(id) {
  const { data, error } = await supabase.auth.admin.getUserById(id);
  if (error) {
    if (error.status === 404 || /not found/i.test(error.message)) return null;
    throw error;
  }
  return data.user;
}

async function setPassword(id, email, pw) {
  const { error } = await supabase.auth.admin.updateUserById(id, {
    email,
    password: pw,
    email_confirm: true,
  });
  if (error) throw new Error(`${email}: ${error.message}`);
}

async function seedDemoAccounts() {
  console.log(`대상: ${url}`);
  const missing = [];
  for (const a of accounts) {
    const user = await getUser(a.id);
    if (!user) {
      missing.push(a.email);
      continue;
    }
    await setPassword(
      a.id,
      a.email,
      a.role === "graduate" ? password : staffPassword,
    );
    console.log(`  ✔ ${a.role.padEnd(9)} ${a.email.padEnd(28)} ${a.name}`);
  }
  if (missing.length > 0) {
    console.error(
      `✖ 계정 ${missing.length}개가 없다: ${missing.join(", ")}\n  먼저 seed.sql과 seed-extensions.sql을 적용한다 (pnpm db:reset).`,
    );
    process.exit(1);
  }
}

const pad3 = (n) => String(n).padStart(3, "0");
const loadId = (n) => `90000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

async function seedLoadUsers() {
  const loadPassword = need("LOAD_TEST_PASSWORD");
  const count = parseInt(process.env.LOAD_USER_COUNT || "300", 10);
  if (!(count > 0 && count <= 1999)) {
    console.error("✖ LOAD_USER_COUNT는 1~1999");
    process.exit(2);
  }
  console.log(`가상 사용자 ${count}명 (load-001@example.test …)`);

  const concurrency = 5;
  let next = 1;
  let created = 0;
  async function worker() {
    while (next <= count) {
      const n = next++;
      const id = loadId(n);
      const email = `load-${pad3(n)}@example.test`;
      if (await getUser(id)) {
        await setPassword(id, email, loadPassword);
        continue;
      }
      const { error } = await supabase.auth.admin.createUser({
        id,
        email,
        password: loadPassword,
        email_confirm: true,
        app_metadata: { role: "graduate" },
        user_metadata: { name: `부하 테스트 ${pad3(n)}` },
      });
      if (error) throw new Error(`${email}: ${error.message}`);
      created += 1;
    }
  }
  await Promise.all(Array.from({ length: concurrency }, worker));

  const now = new Date().toISOString();
  const rows = Array.from({ length: count }, (_, i) => ({
    user_id: loadId(i + 1),
    student_no: `LOAD-${pad3(i + 1)}`,
    dept: "부하 테스트",
    degree: "bachelor",
    grad_date: "2025-02-20",
    status: "closed",
    approval_status: "approved",
    consent_at: now,
    consent_optional: { notifications: false },
  }));
  for (let i = 0; i < rows.length; i += 100) {
    const { error } = await supabase
      .from("graduates")
      .upsert(rows.slice(i, i + 100), {
        onConflict: "user_id",
        ignoreDuplicates: true,
      });
    if (error) throw new Error(`graduates: ${error.message}`);
  }
  console.log(`  ✔ 새로 만든 계정 ${created}개, 졸업생 행 ${count}개`);
}

try {
  await seedDemoAccounts();
  if (args.has("--load-users")) await seedLoadUsers();
  console.log("완료. 비밀번호는 출력하지 않는다.");
} catch (e) {
  console.error(`✖ ${e instanceof Error ? e.message : e}`);
  process.exit(1);
}
