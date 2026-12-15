/**
 * 발표 파일 만들기: node presentation/build.mjs
 *   presentation/src/*  →  presentation/index.html (글꼴까지 든 파일 하나), presentation/script.md (대본)
 * 대본은 src/script.mjs, 화면은 src/scenes.js를 고치고 다시 만든다.
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { BEFORE, QNA, SCRIPT, TOTAL } from "./src/script.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const src = (f) =>
  readFileSync(join(here, "src", f), "utf8").replace(/\r\n/g, "\n");

const countFiles = (dir, name) =>
  readdirSync(dir, { withFileTypes: true }).reduce(
    (n, e) =>
      n +
      (e.isDirectory()
        ? countFiles(join(dir, e.name), name)
        : Number(e.name === name)),
    0,
  );
// 자동 테스트 수는 pnpm test 결과를 facts.json에 적는다. 나머지는 저장소에서 센다
const facts = {
  ...JSON.parse(src("facts.json")),
  pages: countFiles(join(root, "app"), "page.tsx"),
  migrations: readdirSync(join(root, "supabase/migrations")).filter((f) =>
    f.endsWith(".sql"),
  ).length,
};

for (const [key, want] of [
  ["sec", TOTAL.full],
  ["short", TOTAL.short],
]) {
  const got = SCRIPT.reduce((a, s) => a + (s[key] ?? 0), 0);
  if (got !== want)
    throw new Error(
      `대본 시간(${key}) 합계가 ${got}초예요. ${want}초여야 해요.`,
    );
}

const fonts = [
  ["Regular", 400],
  ["SemiBold", 600],
  ["ExtraBold", 800],
]
  .map(([name, weight]) => {
    const data = readFileSync(
      join(here, "fonts", `Pretendard-${name}.subset.woff2`),
    ).toString("base64");
    return `@font-face{font-family:"Pretendard";font-weight:${weight};src:url(data:font/woff2;base64,${data}) format("woff2")}`;
  })
  .join("\n");

const json = JSON.stringify({ script: SCRIPT, facts }).replace(/</g, "\\u003c");
const js = `${src("scenes.js")}\n${src("deck.js")}`.replace(
  /<\/script/gi,
  "<\\/script",
);
const html = [
  ["/*FONTS*/", fonts],
  ["/*CSS*/", src("deck.css")],
  ["/*SCRIPT*/", json],
  ["/*JS*/", js],
].reduce(
  (out, [slot, text]) => out.replace(slot, () => text),
  src("template.html"),
);
writeFileSync(join(here, "index.html"), html);

const mmss = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
let at = 0;
const parts = SCRIPT.map((s, i) => {
  const from = at;
  at += s.sec;
  const beats = s.beats.map((b, n) => (n === 0 ? b : `**[→ ${n}]** ${b}`));
  return `## ${i + 1}. ${s.title}\n\n${mmss(from)}~${mmss(at)} (${s.sec}초), 5분 발표에서는 ${s.short ? `${s.short}초` : "건너뜀"}\n\n${beats.join("\n\n")}`;
});
const md = `# 잇다 발표 대본

발표 화면은 [index.html](index.html)이에요. 이 파일은 \`presentation/src/script.mjs\`에서 만들어져요. 고칠 때는 그 파일을 고치고 \`node presentation/build.mjs\`를 실행하세요.

- **[→ 1]** 은 → 키를 한 번 누르면 시연이 나아간다는 표시예요. 누르고 나서 그 문장을 말해요.
- ⟨ ⟩ 안은 5분 발표에서 빼는 말이에요.
- 시연에 나오는 이름과 숫자는 모두 가상이에요.

## 발표 전에 바꿀 곳

${BEFORE.map((b) => `- ${b}`).join("\n")}

${parts.join("\n\n")}

## 질의응답 준비

${QNA.map(([q, a], i) => `**${i + 1}. ${q}**\n\n${a}`).join("\n\n")}
`;
writeFileSync(join(here, "script.md"), md);
console.log(
  `index.html ${(html.length / 1e6).toFixed(1)}MB, script.md ${md.length}자, 화면 ${facts.pages}, 마이그레이션 ${facts.migrations}`,
);
