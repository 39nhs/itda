#!/usr/bin/env node
// 빌드 결과물에 서버 전용 비밀 값이 섞였는지 검사한다 (계획서 CI/CD 5단계 "키 노출 0").
//
//   node scripts/check-build-secrets.mjs                 # .next 기준 기본값
//   node scripts/check-build-secrets.mjs --client .vercel/output/static --all .vercel/output
//
// --client <dir>  브라우저로 내려가는 파일. 비밀 값, 비밀 변수 이름, 키 모양 문자열이 모두 금지.
// --all <dir>     서버 번들을 포함한 전체. 실제 비밀 값만 금지 (서버 코드에는 변수 이름이 있어도 된다).
//
// 실제 값은 환경변수에서 읽는다(.env.example의 서버 전용 항목). 값은 출력하지 않는다.

import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { join, relative } from "node:path";

const SERVER_ONLY_VARS = [
  "SUPABASE_SERVICE_ROLE_KEY",
  "ANTHROPIC_API_KEY",
  "LOCAL_AI_API_KEY",
  "RESEND_API_KEY",
  "CRON_SECRET",
  // X1: CAPTCHA 서버 검증 키, Sentry DSN(공개 키지만 브라우저로 보내지 않는다)
  "TURNSTILE_SECRET_KEY",
  "SENTRY_DSN",
  "QUEUE_PASS_SECRET",
  // X2·X10 외부 연동 키
  "ALIMTALK_API_KEY",
  "ALIMTALK_SENDER_KEY",
  "WORK24_API_KEY",
];

function parseArgs(argv) {
  const client = [];
  const all = [];
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    const value = argv[i + 1];
    if ((flag === "--client" || flag === "--all") && value) {
      (flag === "--client" ? client : all).push(value);
      i += 1;
    } else {
      console.error(`알 수 없는 인자: ${flag}`);
      process.exit(2);
    }
  }
  if (client.length === 0 && all.length === 0) {
    client.push(".next/static");
    all.push(".next");
  }
  return { client, all };
}

// base64(url) 안에서 `"role":"service_role"`을 찾기 위한 조각들.
// 앞에 붙는 바이트 수(0~2)에 따라 인코딩이 달라지므로 세 가지를 만들고,
// 앞뒤 경계에 걸친 글자는 잘라 낸다.
function base64Needles(text) {
  const needles = [];
  for (let offset = 0; offset < 3; offset += 1) {
    const encoded = Buffer.concat([
      Buffer.alloc(offset, 0x20),
      Buffer.from(text),
    ])
      .toString("base64")
      .replace(/=+$/, "");
    const start = offset === 0 ? 0 : offset + 1;
    const usable = encoded.slice(start, encoded.length - 2);
    needles.push(usable, usable.replace(/\+/g, "-").replace(/\//g, "_"));
  }
  return [...new Set(needles)].filter((n) => n.length >= 12);
}

const CLIENT_PATTERNS = [
  ...SERVER_ONLY_VARS.map((name) => ({
    label: `변수 이름 ${name}`,
    re: new RegExp(name),
  })),
  {
    label: "Supabase secret 키(sb_secret_)",
    re: /sb_secret_[A-Za-z0-9_-]{10,}/,
  },
  { label: "Anthropic 키(sk-ant-)", re: /sk-ant-[A-Za-z0-9_-]{20,}/ },
  ...base64Needles('"role":"service_role"').map((needle) => ({
    label: "service_role JWT",
    re: new RegExp(needle.replace(/[+/]/g, (c) => `\\${c}`)),
  })),
];

const secretValues = SERVER_ONLY_VARS.map((name) => ({
  name,
  value: process.env[name] ?? "",
}))
  // 짧은 값은 오탐이 많고, 진짜 키는 충분히 길다.
  .filter(({ value }) => value.length >= 16);

function* walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "cache") continue; // .next/cache: 빌드 캐시, 배포되지 않음
      yield* walk(path);
    } else if (entry.isFile()) {
      yield path;
    }
  }
}

function readText(path) {
  // 너무 큰 파일(이미지 등)은 건너뛴다.
  if (statSync(path).size > 20 * 1024 * 1024) return null;
  return readFileSync(path, "utf8");
}

const { client, all } = parseArgs(process.argv.slice(2));
const findings = [];
let scanned = 0;

for (const dir of all) {
  if (!existsSync(dir)) {
    console.error(`폴더가 없다: ${dir} (빌드를 먼저 실행한다)`);
    process.exit(2);
  }
  for (const file of walk(dir)) {
    const text = readText(file);
    if (text === null) continue;
    scanned += 1;
    for (const { name, value } of secretValues) {
      if (text.includes(value))
        findings.push(`${relative(".", file)}: ${name}의 실제 값`);
    }
  }
}

for (const dir of client) {
  if (!existsSync(dir)) {
    console.error(`폴더가 없다: ${dir} (빌드를 먼저 실행한다)`);
    process.exit(2);
  }
  for (const file of walk(dir)) {
    const text = readText(file);
    if (text === null) continue;
    scanned += 1;
    for (const { name, value } of secretValues) {
      if (text.includes(value))
        findings.push(`${relative(".", file)}: ${name}의 실제 값`);
    }
    for (const { label, re } of CLIENT_PATTERNS) {
      if (re.test(text)) findings.push(`${relative(".", file)}: ${label}`);
    }
  }
}

const unique = [...new Set(findings)];
if (unique.length > 0) {
  console.error(`비밀 값 노출 의심 ${unique.length}건:`);
  for (const f of unique) console.error(`  - ${f}`);
  process.exit(1);
}
console.log(
  `비밀 값 노출 없음 (파일 ${scanned}개, 실제 값 ${secretValues.length}종 대조, 브라우저 폴더: ${client.join(", ") || "없음"})`,
);
