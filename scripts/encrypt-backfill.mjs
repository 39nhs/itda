#!/usr/bin/env node
// 컬럼 암호화 이관 (X1, docs/encryption.md 2단계). 평문은 있는데 암호문이 없는 행을 묶음씩 암호화한다.
//
//   node scripts/encrypt-backfill.mjs                  # 연락처·상담 메모 둘 다, 끝날 때까지
//   node scripts/encrypt-backfill.mjs --status         # 진행 상황만 (encryption_status)
//   node scripts/encrypt-backfill.mjs --verify         # 끝난 뒤 암호문을 풀어 평문과 비교 (느림)
//   node scripts/encrypt-backfill.mjs --target graduates.phone --batch 200
//
// 환경변수 (.env.local에서 읽지 않는다. 셸에서 넘긴다)
//   SUPABASE_URL                 없으면 NEXT_PUBLIC_SUPABASE_URL
//   SUPABASE_SERVICE_ROLE_KEY    서버 전용 키. 개발자 PC·CI에서만 쓴다
//
// 먼저 할 일: Vault에 키(column_encryption_key)를 넣고 기능 스위치 column_encryption을 켠다.
// 꺼져 있으면 DB가 encryption_inactive로 거절한다. 몇 번을 돌려도 결과가 같다(멱등). 중간에 멈춰도 다시 돌리면 된다.
// 키 값은 이 스크립트를 지나가지 않는다(암호화는 DB 안에서 한다).

import { createClient } from "@supabase/supabase-js";

const TARGETS = ["graduates.phone", "counseling_sessions.note"];

function need(name, fallback) {
  const v = process.env[name] || (fallback && process.env[fallback]);
  if (!v) {
    console.error(`✖ 환경변수 ${name}가 없다. (docs/encryption.md 참고)`);
    process.exit(2);
  }
  return v;
}

function argValue(flag) {
  const i = process.argv.indexOf(flag);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const supabase = createClient(
  need("SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_URL"),
  need("SUPABASE_SERVICE_ROLE_KEY"),
  { auth: { persistSession: false, autoRefreshToken: false } },
);

async function status(verify) {
  const { data, error } = await supabase.rpc("encryption_status", {
    p_verify: verify,
  });
  if (error) throw new Error(`encryption_status: ${error.message}`);
  console.log(JSON.stringify(data, null, 2));
  return data;
}

async function backfill(target, batch) {
  let total = 0;
  for (;;) {
    const { data, error } = await supabase.rpc("encrypt_backfill", {
      p_target: target,
      p_batch: batch ?? null,
    });
    if (error) throw new Error(`encrypt_backfill(${target}): ${error.message}`);
    total += data.processed;
    console.log(`${target}: +${data.processed} (남음 ${data.remaining})`);
    if (data.remaining === 0 || data.processed === 0) return total;
  }
}

const target = argValue("--target");
const batch = argValue("--batch") ? Number(argValue("--batch")) : undefined;

try {
  if (process.argv.includes("--status")) {
    await status(false);
  } else {
    const targets = target ? [target] : TARGETS;
    for (const t of targets) {
      if (!TARGETS.includes(t)) throw new Error(`모르는 대상: ${t}`);
      await backfill(t, batch);
    }
    const s = await status(process.argv.includes("--verify"));
    const bad = s.targets.filter(
      (x) => x.pending > 0 || (x.mismatched ?? 0) > 0,
    );
    if (bad.length > 0) {
      console.error(
        "✖ 남은 행이나 어긋난 행이 있다. 다시 돌리거나 docs/encryption.md를 본다.",
      );
      process.exit(1);
    }
    console.log("✔ 이관 끝");
  }
} catch (e) {
  console.error(`✖ ${e.message}`);
  process.exit(1);
}
