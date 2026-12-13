#!/usr/bin/env node
/**
 * 번역 누락 검사 (확장 X13 영어 화면). `pnpm i18n:check`
 *
 * messages/ko.json + messages/ko/*.json 과 messages/<locale>.json + messages/<locale>/*.json 을 견주어
 * - 한국어에만 있는 졸업생용 키(graduate.*, common.*, auth.*)  → 경고 (영어 화면에서 한국어로 대체되어 보임)
 * - 영어에만 있는 키(한국어 키 이름이 바뀌었거나 오타)          → 경고
 * - 자리표시자({이름})가 한국어와 다른 키                        → 오류 (영어 화면에 {이름}이 그대로 보임)
 * - ko/에는 있는데 en/에 같은 이름 파일이 없음                   → 경고
 * 다른 작업자가 한국어 키를 계속 더하므로 누락은 실패로 치지 않는다. `--strict`를 주면 누락도 실패(종료 코드 1).
 * `--json`을 주면 결과를 JSON으로 낸다. 같은 규칙의 단위 테스트: tests/unit/i18n-en.test.ts
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "messages");
const args = process.argv.slice(2);
const strict = args.includes("--strict");
const asJson = args.includes("--json");
const locale = args.find((a) => !a.startsWith("--")) ?? "en";

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
function deepMerge(a, b) {
  const out = { ...a };
  for (const [k, v] of Object.entries(b))
    out[k] = isObj(v) && isObj(out[k]) ? deepMerge(out[k], v) : v;
  return out;
}
const readJson = (p) => JSON.parse(readFileSync(p, "utf8").replace(/^﻿/, ""));
function partFiles(loc) {
  const dir = join(root, loc);
  return existsSync(dir)
    ? readdirSync(dir)
        .filter((f) => f.endsWith(".json"))
        .sort()
    : [];
}
function load(loc) {
  const basePath = join(root, `${loc}.json`);
  let tree = existsSync(basePath) ? readJson(basePath) : {};
  for (const f of partFiles(loc))
    tree = deepMerge(tree, readJson(join(root, loc, f)));
  return tree;
}
function leaves(node, prefix = "", out = new Map()) {
  if (typeof node === "string") out.set(prefix, node);
  else if (isObj(node))
    for (const [k, v] of Object.entries(node))
      leaves(v, prefix ? `${prefix}.${k}` : k, out);
  return out;
}
const translatable = (k) => /^(graduate|common|auth)\./.test(k);
const placeholders = (s) =>
  [...s.matchAll(/\{(\w+)\}/g)]
    .map((m) => m[1])
    .sort()
    .join(",");

const ko = leaves(load("ko"));
const target = leaves(load(locale));
const scope = [...ko.keys()].filter(translatable);
const missing = scope.filter((k) => !target.has(k));
const extra = [...target.keys()].filter((k) => !ko.has(k) || !translatable(k));
const placeholderMismatch = [...target.entries()]
  .filter(([k, v]) => ko.has(k) && placeholders(v) !== placeholders(ko.get(k)))
  .map(([k]) => k);
// staff-*.json은 상담사 화면 문구라 옮기지 않는다
const missingFiles = partFiles("ko").filter(
  (f) => !f.startsWith("staff-") && !partFiles(locale).includes(f),
);

// 누락을 파일·영역별로 묶어 보기 쉽게
const byArea = {};
for (const k of missing) {
  const area = k.split(".").slice(0, 2).join(".");
  (byArea[area] ??= []).push(k);
}

const result = {
  locale,
  total: scope.length,
  translated: scope.length - missing.length,
  missing,
  extra,
  placeholderMismatch,
  missingFiles,
};

if (asJson) {
  console.log(JSON.stringify(result, null, 2));
} else {
  console.log(
    `[i18n:${locale}] 졸업생용 문구 ${result.translated}/${result.total}개 번역됨`,
  );
  if (missingFiles.length)
    console.warn(
      `경고: ${locale}/에 없는 영역 파일: ${missingFiles.join(", ")}`,
    );
  if (missing.length) {
    console.warn(
      `경고: 한국어에만 있는 키 ${missing.length}개 (화면에는 한국어로 보임)`,
    );
    for (const [area, keys] of Object.entries(byArea)) {
      console.warn(`  ${area} (${keys.length})`);
      for (const k of keys) console.warn(`    ${k}`);
    }
  }
  if (extra.length) {
    console.warn(
      `경고: 한국어에 없거나 옮길 대상이 아닌 ${locale} 키 ${extra.length}개`,
    );
    for (const k of extra) console.warn(`    ${k}`);
  }
  if (placeholderMismatch.length) {
    console.error(
      `오류: 자리표시자가 한국어와 다른 키 ${placeholderMismatch.length}개`,
    );
    for (const k of placeholderMismatch) console.error(`    ${k}`);
  }
}

const failed = placeholderMismatch.length > 0 || (strict && missing.length > 0);
process.exit(failed ? 1 : 0);
