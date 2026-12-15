/* 잇다 발표: 넘기기, 시연 단계, 발표자 창. 장의 내용은 scenes.js에 있다. */
const SHORT = new URLSearchParams(location.search).has("short");
const say = (text) =>
  SHORT ? text.replace(/⟨[^⟩]*⟩\s*/g, "").trim() : text.replace(/[⟨⟩]/g, "");
const slides = DATA.script
  .filter((s) => !SHORT || s.short)
  .map((s) => ({ ...s, time: SHORT ? s.short : s.sec, steps: [], ...V[s.id] }));
const last = slides.length - 1;

const stage = document.getElementById("stage");
stage.innerHTML =
  slides
    .map(
      (s, i) =>
        `<section class="slide${s.dark ? " ink" : ""}${s.demo ? " demo" : ""}" data-i="${i}" aria-label="${i + 1}장"></section>`,
    )
    .join("") +
  `<p id="tag">가상 데이터로 만든 시연 화면</p>
   <div id="thread" aria-hidden="true"><svg viewBox="0 0 1440 16" fill="none"><path d="M8 8H1432" stroke="#dde3ef" stroke-width="4" stroke-linecap="round"/><path id="done" stroke="#12b076" stroke-width="5" stroke-linecap="round"/>${slides
     .map(
       (_, i) =>
         `<circle data-dot="${i}" cx="${8 + (1424 * i) / last}" cy="8" r="6"/>`,
     )
     .join("")}</svg></div>`;

const cur = { i: -1, step: 0 };
let ctx = null;

/** 한 장에서 쓰는 타이머 묶음. 장을 떠나면 모두 멈춘다 */
function context() {
  const timers = new Set();
  return {
    later(fn, ms) {
      const id = setTimeout(() => {
        timers.delete(id);
        fn();
      }, ms);
      timers.add(id);
    },
    clear() {
      timers.forEach(clearTimeout);
      timers.clear();
    },
  };
}
function draw(i, step, c) {
  const s = slides[i];
  const el = $(`.slide[data-i="${i}"]`);
  el.classList.add("still");
  el.innerHTML = s.html();
  s.init?.(el, c);
  for (let k = 0; k < step; k++) s.steps[k](el, true, c);
  return el;
}
/** i번째 장의 step단계로 간다. 바로 다음 단계면 움직임을 보여 주고, 아니면 그 상태를 바로 만든다 */
function go(i, step) {
  i = Math.max(0, Math.min(last, i));
  const s = slides[i];
  step = Math.max(0, Math.min(s.steps.length, step));
  if (i === cur.i && step === cur.step + 1) {
    const el = $(`.slide[data-i="${i}"]`);
    el.classList.remove("still");
    void el.offsetWidth; // 움직임이 지금 자리에서 시작하게 한다
    cur.step = step;
    s.steps[step - 1](el, false, ctx);
  } else {
    ctx?.clear();
    ctx = context();
    const el = draw(i, step, ctx);
    $$(".slide.on").forEach((x) => x.classList.remove("on"));
    el.classList.add("on");
    Object.assign(cur, { i, step });
    document.body.classList.toggle("dark", !!s.dark);
    $("#tag").hidden = !s.demo;
    $("#done").setAttribute("d", `M8 8H${8 + (1424 * i) / last + 0.01}`);
    $$("[data-dot]").forEach((d) =>
      d.setAttribute("fill", d.dataset.dot <= i ? "#12b076" : "#c6cfe2"),
    );
    try {
      history.replaceState(null, "", `${location.search}#${i + 1}`);
    } catch {
      // 파일로 바로 열었을 때 주소를 못 바꾸는 브라우저가 있다. 새로 고침 위치만 기억하지 못한다
    }
  }
  notes();
}
function next() {
  if (cur.step < slides[cur.i].steps.length) go(cur.i, cur.step + 1);
  else if (cur.i < last) go(cur.i + 1, 0);
}
function prev() {
  if (cur.step > 0) go(cur.i, cur.step - 1);
  else if (cur.i > 0) go(cur.i - 1, slides[cur.i - 1].steps.length);
}
stage.addEventListener("click", (e) => {
  const hit = e.target.closest("[data-go]");
  if (hit && !hit.disabled) next();
});

/* ───────── 대본: 화면 아래 띠와 발표자 창 ───────── */
let win = null;
let started = 0;
const clock = (sec) =>
  `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, "0")}`;
const until = (i) => slides.slice(0, i + 1).reduce((a, s) => a + s.time, 0);
function notes() {
  const s = slides[cur.i];
  const now = say(s.beats[cur.step] ?? "");
  $("#cap").textContent = now;
  if (!win || win.closed) return;
  const d = win.document;
  const beat = s.beats[cur.step + 1];
  $("#t", d).textContent = `${cur.i + 1} / ${slides.length}  ${s.title}`;
  $("#now", d).textContent = now;
  $("#nx", d).textContent =
    beat !== undefined
      ? `→ 누른 뒤: ${say(beat)}`
      : cur.i < last
        ? `→ 다음 장: ${slides[cur.i + 1].title}`
        : "마지막 장입니다.";
  $("#goal", d).textContent =
    `이 장은 ${clock(until(cur.i))}까지, 전체 ${clock(until(last))}`;
}
const PRESENTER = `<!doctype html><html lang="ko"><meta charset="utf-8"><title>발표자 창</title><style>
body{margin:0;padding:28px 34px 90px;font:20px/1.6 Pretendard,"Malgun Gothic",sans-serif;color:#18213b;word-break:keep-all}
header{display:flex;justify-content:space-between;align-items:flex-end}#c{font-size:52px;font-weight:800;font-variant-numeric:tabular-nums}
#t{font-size:18px;color:#56607a}#now{font-size:29px;line-height:1.65;margin:18px 0 26px;font-weight:600}
#nx{color:#56607a;border-top:1px solid #dde3ef;padding-top:18px}
footer{position:fixed;left:0;right:0;bottom:0;padding:14px 34px 20px;display:flex;gap:10px;background:#fff}
button{font:inherit;padding:8px 16px;border:1px solid #c6cfe2;border-radius:10px;background:#fff;cursor:pointer}
</style><header><div id="c">0:00</div><div id="goal"></div></header><p id="t"></p><p id="now"></p><p id="nx"></p>
<footer><button id="p">← 이전</button><button id="n">다음 →</button><button id="r">시간 다시 재기</button></footer></html>`;
function presenter() {
  if (win && !win.closed) return win.focus();
  win = window.open("", "itda-presenter", "width=820,height=640");
  // 새 창이 막혔으면 화면 아래 띠로 대신한다
  if (!win) return void $("#cap").classList.add("on");
  win.document.write(PRESENTER);
  win.document.close();
  const d = win.document;
  $("#n", d).onclick = next;
  $("#p", d).onclick = prev;
  $("#r", d).onclick = () => (started = Date.now());
  win.addEventListener("keydown", keys);
  started ||= Date.now();
  const tick = setInterval(() => {
    if (win.closed) return clearInterval(tick);
    $("#c", d).textContent = clock((Date.now() - started) / 1000);
  }, 250);
  notes();
}

const toggle = (id) => () => $(id).classList.toggle("on");
const KEYS = {
  ArrowRight: next,
  PageDown: next,
  Space: next,
  ArrowLeft: prev,
  PageUp: prev,
  Home: () => go(0, 0),
  End: () => go(last, 0),
  KeyP: presenter,
  KeyN: toggle("#cap"),
  KeyH: toggle("#help"),
  Escape: () => $("#help").classList.remove("on"),
  KeyF: () =>
    document.fullscreenElement
      ? document.exitFullscreen()
      : document.documentElement.requestFullscreen(),
};
/** e.code로 보아 한글 입력 상태에서도 글자 단축키가 듣는다 */
function keys(e) {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const run = KEYS[e.code] ?? KEYS[e.key];
  if (!run) return;
  e.preventDefault();
  run();
}
addEventListener("keydown", keys);
$("#help").addEventListener("click", toggle("#help"));

function fit() {
  const k = Math.min(innerWidth / 1600, innerHeight / 900);
  stage.style.transform = `scale(${k}) translate(-50%, -50%)`;
}
addEventListener("resize", fit);
// PDF로 인쇄할 때는 모든 장을 마지막 단계까지 그려 둔다
addEventListener("beforeprint", () => {
  slides.forEach((s, i) => {
    if (i === cur.i) return;
    const c = context();
    draw(i, s.steps.length, c);
    c.clear();
  });
});
fit();
go((parseInt(location.hash.slice(1), 10) || 1) - 1, 0);
