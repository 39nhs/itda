#!/usr/bin/env node
// 빌드 결과물(.next)에 service role 키가 들어갔는지 검사한다 (계획서 CI 5단계 "키 노출 0").
//
// - 브라우저로 가는 정적 파일(.next/static)에 변수 이름 SUPABASE_SERVICE_ROLE_KEY가 있으면 실패.
//   브라우저 코드가 이 키를 읽으려 한다는 뜻이다.
// - 환경변수 SUPABASE_SERVICE_ROLE_KEY에 값이 있으면, 그 값이 .next 어디에든(cache 제외) 있으면 실패.
//   CI는 가짜 표식 값을 넣고 빌드한 뒤 이 스크립트를 돌린다.
//
// 사용: pnpm build && pnpm check:bundle

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const root = process.cwd();
const nextDir = join(root, ".next");
const staticDir = join(nextDir, "static");
const keyName = "SUPABASE_SERVICE_ROLE_KEY";
const keyValue = process.env[keyName]?.trim() ?? "";
const textExt = /\.(js|mjs|cjs|json|html|txt|rsc|map|css|body|meta)$/;

if (!existsSync(nextDir)) {
  console.error("✖ .next가 없다. 먼저 pnpm build를 실행한다.");
  process.exit(2);
}

/** @param {string} dir @param {(file: string) => void} visit */
function walk(dir, visit) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (full === join(nextDir, "cache")) continue;
    const st = statSync(full);
    if (st.isDirectory()) walk(full, visit);
    else if (textExt.test(name)) visit(full);
  }
}

const problems = [];

if (existsSync(staticDir)) {
  walk(staticDir, (file) => {
    if (readFileSync(file, "utf8").includes(keyName)) {
      problems.push(
        `브라우저 번들에 ${keyName} 이름이 있다: ${relative(root, file)}`,
      );
    }
  });
}

if (keyValue.length >= 8) {
  walk(nextDir, (file) => {
    if (readFileSync(file, "utf8").includes(keyValue)) {
      problems.push(
        `빌드 결과물에 service role 키 값이 있다: ${relative(root, file)}`,
      );
    }
  });
} else {
  console.warn(`! ${keyName} 값이 없어 값 검사는 건너뛴다 (이름 검사만 한다).`);
}

if (problems.length > 0) {
  for (const p of problems) console.error(`✖ ${p}`);
  process.exit(1);
}
console.log("✔ 빌드 결과물에 service role 키가 없다.");
