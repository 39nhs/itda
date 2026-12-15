"use strict";
/* 잇다 발표: 장마다 보이는 것. V[id] = { html, init?, steps?, demo?, dark? }
 * steps[n](el, still, ctx): 시연을 n+1단계로 나아가게 한다. still이면 움직임 없이 그 상태로 만든다. */
const DATA = JSON.parse(document.getElementById("script").textContent);
const $ = (q, el = document) => el.querySelector(q);
const $$ = (q, el = document) => [...el.querySelectorAll(q)];

/* ───────── 공용 조각 ───────── */
const mark = (w = 84) =>
  `<svg width="${w}" height="${(w * 16) / 28}" viewBox="0 0 28 16" fill="none" aria-hidden="true"><path d="M5 11C9 11 10 5 14 5s5 6 9 6" stroke="#12b076" stroke-width="2.5" stroke-linecap="round"/><circle cx="4.5" cy="11" r="3.5" fill="#5b86ff"/><circle cx="23.5" cy="11" r="3.5" fill="#12b076"/></svg>`;
const phone = (who, body) =>
  `<section class="phone" aria-label="${who} 휴대폰"><div class="ph">잇다 <small class="who">${who}</small></div><div class="pb">${body}</div></section>`;
const pc = (title, sub, body, btn = "") =>
  `<section class="pc" aria-label="${title}"><div class="pch">${title} <small>${sub}</small>${btn}</div><div class="pcb">${body}</div></section>`;
const demo = (id, left, right) =>
  `<h1>${DATA.script.find((s) => s.id === id).title}</h1>${left}<svg class="wire" viewBox="0 0 100 656" aria-hidden="true"><path d="M0 330C60 330 40 200 100 200"/></svg>${right}`;
const live = (el) => $(".wire", el).classList.add("live");

/* ───────── 체크인과 대시보드 ───────── */
const LV = { u: "긴급", c: "주의", w: "관심" };
const ROWS = [
  [
    "me",
    "c",
    3,
    "김하늘",
    ["6개월 이상 미취업", "상담 이력 없음"],
    "경영 · 2025",
    "35일 전",
  ],
  [
    "a",
    "c",
    5,
    "정지민",
    ["12개월 이상 미취업", "쉬는 중"],
    "경제 · 2024",
    "41일 전",
  ],
  [
    "b",
    "c",
    5,
    "한서윤",
    ["12개월 이상 미취업", "60일 이상 무응답"],
    "국문 · 2023",
    "72일 전",
  ],
  [
    "c",
    "c",
    4,
    "오도윤",
    ["12개월 이상 미취업", "상담 이력 없음"],
    "영문 · 2024",
    "18일 전",
  ],
  ["d", "c", 3, "신채원", ["12개월 이상 미취업"], "경영 · 2023", "9일 전"],
  ["e", "w", 2, "안현우", ["6개월 이상 미취업"], "경제 · 2025", "4일 전"],
];
const rowCells = (lv, n, name, tags, dept, last) =>
  `<span><span class="lv ${lv}">${LV[lv]}</span> ${n}</span><b>${name}</b><span class="tags">${tags.map((t) => `<i>${t}</i>`).join("")}</span><span>${dept}</span><span>${last}</span>`;
const board = () =>
  pc(
    "담당 졸업생",
    "상담사 윤서진",
    `<div class="kpis"><div class="hot"><b data-k="u">0명</b>긴급</div><div><b data-k="c">14명</b>주의</div><div><b>3명</b>60일 무응답</div></div>
     <div class="rows">${ROWS.map(([id, ...r]) => `<div class="row" data-r="${id}">${rowCells(...r)}</div>`).join("")}</div>`,
  );
const place = (el, order) =>
  order.forEach((id, i) => {
    $(`[data-r=${id}]`, el).style.top = `${i * 68}px`;
  });
const ORDER = ["a", "b", "c", "me", "d", "e"];
function rise(el) {
  const me = $("[data-r=me]", el);
  me.classList.add("me", "hot");
  me.innerHTML = rowCells(
    "u",
    6,
    "김하늘",
    ["6개월 이상 미취업", "마음 상태 낮음", "상담 이력 없음"],
    "경영 · 2025",
    "오늘",
  );
  $("[data-k=u]", el).textContent = "1명";
  $("[data-k=c]", el).textContent = "13명";
  place(el, ["me", "a", "b", "c", "d", "e"]);
}
const ask = (n, title, body) =>
  `<div class="bar"><i style="width:${n * 20}%"></i></div><span class="s">5개 중 ${n}번째</span><h2>${title}</h2>${body}`;
const opt = (t, on) =>
  `<button class="opt${on ? " on" : ""}" tabindex="-1">${t}</button>`;
const go1 = (t) => `<button class="cta next" data-go>${t}</button>`;
const HOME = `<div class="ok">체크인을 마쳤어요</div><h2>하늘님께 맞춘 추천 3개</h2>
  <div class="rec"><b>실전 면접 집중 특강</b><span>희망하신 사무 직무와 같고, 서류 다음 단계인 면접을 미리 준비할 수 있어요.</span></div>
  <div class="rec"><b>엑셀·데이터 실무 교육</b><span>사무 직무에서 바로 쓰는 교육이에요.</span></div>
  <div class="rec"><b>협력 기업 채용 추천 (사무직)</b><span>희망 직무와 같아요.</span></div>
  <button class="cta" tabindex="-1">상담 예약하기</button>`;

/* ───────── 신청 오픈 ───────── */
const CAP = 30;
const CROWD = 299;
/** 가상 졸업생이 누르는 시각(ms). 늘 같은 값이 나온다 */
const arrivals = (() => {
  let x = 20270201;
  const rnd = () => (x = (x * 48271) % 2147483647) / 2147483647;
  return Array.from({ length: CROWD }, () => 300 + 5700 * rnd() ** 0.6).sort(
    (a, b) => a - b,
  );
})();
function applyView(el, st) {
  const ok = Math.min(st.n, CAP);
  const wait = Math.min(Math.max(st.n - CAP, 0), CAP);
  $$(".seats i", el).forEach((c, i) => {
    const on = i < st.n;
    c.className = on ? (i < CAP ? "f" : "w") : "";
    c.textContent = on && i >= CAP ? i - CAP + 1 : "";
    if (st.mine !== null && i === st.mine - 1) {
      c.className = "me";
      c.textContent = "나";
    }
  });
  $("[data-ok]", el).textContent = ok;
  $("[data-wait]", el).textContent = wait;
  $("[data-all]", el).textContent = st.n;
  $("[data-ratio]", el).textContent = `${((ok + wait) / CAP).toFixed(1)} : 1`;
}
function applyResult(el, rank) {
  const r = $("[data-res]", el);
  r.hidden = false;
  if (rank <= CAP) {
    r.className = "result";
    r.textContent = "확정됐어요.";
  } else if (rank <= CAP * 2) {
    r.className = "result wait";
    r.textContent = `대기 ${rank - CAP}번이에요. 앞사람이 취소하면 순서대로 알려 드려요.`;
  } else {
    r.className = "result full";
    r.textContent = "대기도 마감됐어요. 다음 회차가 열리면 알려 드릴까요?";
  }
  const b = $("[data-apply]", el);
  b.disabled = true;
  b.classList.remove("next");
  b.textContent = "신청했어요";
}
function startCountdown(el, still, c) {
  $("[data-start]", el)?.remove();
  const face = $("[data-clock]", el);
  const btn = $("[data-apply]", el);
  c.mine = () => {
    c.st.mine =
      arrivals.filter((a) => a <= performance.now() - c.st.open).length + 1;
    applyResult(el, c.st.mine);
  };
  const open = () => {
    face.textContent = "열렸어요";
    face.style.fontSize = "42px";
    $(".inkbox small", el).textContent = "신청 중";
    btn.disabled = false;
    btn.textContent = "신청하기";
    btn.classList.add("next");
    c.st.open = performance.now();
    live(el);
    if (c.st.want) c.mine();
    const tick = () => {
      const others = arrivals.filter(
        (a) => a <= performance.now() - c.st.open,
      ).length;
      c.st.n = others + (c.st.mine !== null ? 1 : 0);
      applyView(el, c.st);
      if (others < CROWD || c.st.mine === null) c.later(tick, 60);
    };
    tick();
  };
  if (still) return open();
  let left = 5;
  const down = () => {
    face.textContent = `00:0${left}`;
    if (left === 0) return open();
    left -= 1;
    c.later(down, 1000);
  };
  down();
}

/* ───────── 선발 ───────── */
const PICK = [
  [1, "최하은", "경영학과", 96],
  [2, "이준서", "경제학과", 92],
  [3, "정도윤", "국어국문학과", 92],
  [4, "강지민", "경영학과", 91],
  [10, "오건우", "영어영문학과", 86],
  [11, "박서윤", "경영학과", 72],
  [12, "송민서", "경제학과", 58],
  [13, "류정우", "국어국문학과", 57],
];
const pickTable = () =>
  `<table><thead><tr><th>순위</th><th>이름</th><th>학과</th><th>선발 점수</th><th>결과</th></tr></thead><tbody>${PICK.map(
    ([r, n, d, s]) =>
      `<tr data-p="${n}"${r === 11 ? ' class="cut"' : ""}><td data-rank="${r}">–</td><td><b>${n}</b></td><td>${d}</td><td data-score="${s}">–</td><td class="st no">접수</td></tr>`,
  ).join("")}</tbody></table>`;
function setSt(el, name, cls, text) {
  const td = $(`[data-p="${name}"] .st`, el);
  td.className = `st ${cls}`;
  td.textContent = text;
}
const myApp = (state) =>
  `<span class="s">내 신청</span><h2>지역 기업 인턴십 (상반기)</h2><p class="s">선발형 · 정원 10명 · 25명 신청</p>${state}`;
const doneMsg = (t) => `<small class="said">${t}</small>`;

/* ───────── 상담 기록 ───────── */
const memo = (n, p) =>
  `${n} 님과 전화 상담(${p}). 최근 서류 탈락이 이어져 의욕이 많이 떨어졌다고 함. 하루 생활 리듬은 유지하고 있음.<br />사무직을 원하고 자기소개서 첨삭을 받고 싶어 함.<br />다음 주 화요일까지 자기소개서 1개를 보내기로 하고, 2주 뒤 다시 통화하기로 함.`;

/* ───────── 장 ───────── */
// deck.js가 쓴다 (build.mjs가 두 파일을 이어 붙인다)
// eslint-disable-next-line @typescript-eslint/no-unused-vars
const V = {
  cover: {
    dark: true,
    html: () =>
      `<svg class="bigthread" viewBox="0 0 1600 900" fill="none" aria-hidden="true"><path d="M-20 250C260 250 330 120 560 120" stroke="#5b86ff" stroke-width="9" stroke-linecap="round"/><circle cx="560" cy="120" r="17" fill="#5b86ff"/><path d="M1010 330C1200 330 1270 210 1620 210" stroke="#12b076" stroke-width="9" stroke-linecap="round"/><circle cx="1010" cy="330" r="17" fill="#12b076"/><path d="M584 134C720 206 850 300 986 324" stroke="#b9c4e2" stroke-width="5" stroke-linecap="round" stroke-dasharray="2 18"/></svg>
       <div class="coverbox"><div class="brand">${mark()}잇다</div><h1>졸업하면 끊기는 연결을 다시 잇습니다</h1><p class="lead">졸업생과 대학 취업지원을 잇는 서비스</p></div>`,
  },
  problem: {
    html: () =>
      `<h1>졸업하는 날, 학교와의 연결이 끊깁니다</h1><p class="lead">포털과 학과 공지에서 멀어지는 순간, 양쪽 모두 서로를 볼 수 없게 됩니다.</p>
       <svg class="gap" viewBox="0 0 1440 150" fill="none" aria-hidden="true"><path d="M10 100H470" stroke="#12b076" stroke-width="9" stroke-linecap="round"/><path d="M470 100c40 0 46-34 74-44M470 100c36 2 52 22 70 34" stroke="#12b076" stroke-width="5" stroke-linecap="round"/><path d="M690 100H1430" stroke="#c6cfe2" stroke-width="7" stroke-linecap="round" stroke-dasharray="2 20"/><circle cx="10" cy="100" r="13" fill="#1d4ed8"/><text x="0" y="52" font-size="26" font-weight="600" fill="#18213b">재학생</text><text x="612" y="52" font-size="26" font-weight="600" fill="#18213b" text-anchor="middle">졸업</text><text x="1430" y="52" font-size="26" font-weight="600" fill="#18213b" text-anchor="end">연락이 닿지 않는 졸업생</text></svg>
       <div class="hyp"><div><h2>학교는 모른다</h2><p>누가 아직 일자리를 찾고 있는지 알 길이 없습니다.</p></div><div><h2>졸업생도 모른다</h2><p>졸업 후에도 상담과 교육을 받을 수 있다는 걸 듣지 못했습니다.</p></div><div><h2>기록이 흩어진다</h2><p>엑셀과 전화로 챙기다 담당자가 바뀌면 사라집니다.</p></div><div><h2>말하기가 어렵다</h2><p>"아직 취업하지 못했다"고 학교에 알리는 일 자체가 부담입니다.</p></div></div>
       <p class="foot">네 가지 모두 설계할 때 세운 가설이며, 졸업생과 상담사 인터뷰로 확인합니다.</p>`,
  },
  solution: {
    html: () =>
      `<h1>묻고, 먼저 연락하고, 공정하게 연결합니다</h1><p class="lead">졸업생과 상담사가 같은 데이터를 봅니다.</p>
       <div class="three"><svg viewBox="0 0 1440 120" fill="none" aria-hidden="true"><path d="M16 70C260 70 260 30 520 30S760 92 1024 92s220-44 410-44" stroke="#12b076" stroke-width="8" stroke-linecap="round"/><circle cx="16" cy="70" r="16" fill="#1d4ed8"/><circle cx="520" cy="30" r="16" fill="#1d4ed8"/><circle cx="1024" cy="92" r="16" fill="#1d4ed8"/></svg>
       <ol><li><h2>3분 체크인</h2><p>지금 상태, 하고 싶은 일, 준비 단계, 필요한 도움, 마음 상태. 다섯 가지만 묻습니다.</p><span class="who">졸업생 휴대폰</span></li><li><h2>위험도 목록</h2><p>도움이 급한 사람부터, 왜 급한지 이유와 함께 보여 줍니다.</p><span class="who">상담사 PC</span></li><li><h2>수강신청식 신청</h2><p>정해진 시각에 열리고, 경쟁률과 남은 자리를 모두에게 공개합니다.</p><span class="who">졸업생과 상담사 모두</span></li></ol></div>`,
  },
  checkin: {
    demo: true,
    html: () =>
      demo(
        "checkin",
        phone(
          "김하늘",
          `<h2>하늘님, 요즘 어떻게 지내세요?</h2><p>3분이면 돼요. 지금 상황을 알려 주시면 맞는 프로그램과 상담을 이어 드려요.</p>${go1("3분 체크인 시작")}<p class="s">마지막 체크인 35일 전</p>`,
        ),
        board(),
      ),
    init: (el) => place(el, ORDER),
    steps: [
      (el) => {
        $(".pb", el).innerHTML = ask(
          1,
          "지금 어떤 상태인가요?",
          `${opt("구직 중", true)}${opt("취업 준비 (시험·자격증)")}${opt("공무원·공기업 준비")}${opt("진학 준비")}${opt("잠시 쉬는 중")}${go1("다음")}`,
        );
      },
      (el) => {
        $(".pb", el).innerHTML = ask(
          3,
          "지금 어느 단계인가요?",
          `${opt("서류 준비", true)}${opt("지원 중")}${opt("면접 진행 중")}<h2>어떤 도움이 필요하세요?</h2>${opt("서류 첨삭", true)}${opt("면접 연습")}${go1("다음")}`,
        );
      },
      (el) => {
        $(".pb", el).innerHTML = ask(
          5,
          "요즘 마음은 어떤가요?",
          `<p class="s">1은 많이 지친 상태, 5는 괜찮은 상태예요.</p><div class="moods">${[1, 2, 3, 4, 5].map((n) => opt(n, n === 2)).join("")}</div><p class="keep">이 답은 담당 상담사만 봐요.</p>${go1("체크인 마치기")}`,
        );
      },
      (el) => {
        $(".pb", el).innerHTML = HOME;
        live(el);
      },
    ],
  },
  dashboard: {
    demo: true,
    html: () => demo("dashboard", phone("김하늘", HOME), board()),
    init: (el) => {
      place(el, ORDER);
      const me = $("[data-r=me]", el);
      me.classList.add("me", "next");
      me.dataset.go = "";
    },
    steps: [
      (el) => {
        $("[data-r=me]", el).classList.remove("next");
        live(el);
        rise(el);
      },
      (el) => {
        $(".pcb", el).insertAdjacentHTML(
          "beforeend",
          `<div class="why"><span class="sum">6점</span><div><b>2</b><span>6개월 이상 미취업</span></div><div><b>+ 3</b><span>마음 상태 2점 이하</span></div><div><b>+ 1</b><span>상담 이력 없음</span></div><div class="rule"><span>정해 둔 규칙으로 계산</span><span>6점부터 긴급</span></div></div>`,
        );
        delete $("[data-r=me]", el).dataset.go;
      },
    ],
  },
  apply: {
    demo: true,
    html: () => {
      const seats = `<div class="seats">${"<i></i>".repeat(CAP)}</div>`;
      return demo(
        "apply",
        phone(
          "체험 계정",
          `<div class="inkbox"><small>다음 오픈까지</small><div class="n" data-clock>00:05</div></div><h2>실전 면접 집중 특강</h2><p class="s">선착순 · 정원 30명 · 대기 30명</p><p>관심 담은 사람 45명<br />예상 경쟁률 1.5 : 1</p><button class="cta" data-apply disabled>오픈되면 열려요</button><div data-res hidden></div><button class="opt next mid" data-go data-start>카운트다운 시작</button>`,
        ),
        pc(
          "신청 현황",
          "실전 면접 집중 특강",
          `<b>확정 자리 30</b>${seats}<b>대기 자리 30</b>${seats}<div class="tot"><div><b data-all>0</b>신청을 누른 사람</div><div><b data-ok>0</b>확정</div><div><b data-wait>0</b>대기</div><div class="zero"><b>0</b>정원 초과</div><div class="end"><b data-ratio>0.0 : 1</b>경쟁률</div></div>`,
        ),
      );
    },
    init: (el, c) => {
      c.st = { n: 0, mine: null, open: 0, want: false };
      $("[data-apply]", el).dataset.go = "";
    },
    steps: [
      startCountdown,
      (el, still, c) => {
        if (still) {
          c.clear();
          Object.assign(c.st, { mine: 12, n: CROWD + 1 });
          applyView(el, c.st);
          applyResult(el, 12);
        } else if (c.st.open) c.mine();
        else {
          // 열리기 전에 눌렀으면 열리자마자 보낸다
          c.st.want = true;
          $("[data-apply]", el).textContent = "열리면 바로 신청해요";
        }
      },
    ],
  },
  selection: {
    demo: true,
    html: () =>
      demo(
        "selection",
        phone(
          "이준서",
          myApp(
            `<div class="result full">접수 완료. 마감 후 선발 결과를 알려 드려요.</div>`,
          ),
        ),
        pc(
          "선발 관리",
          "지역 기업 인턴십 (상반기) · 정원 10 · 신청 25",
          pickTable(),
          `<button class="cta next" data-go data-run>선발 실행</button>`,
        ),
      ),
    steps: [
      (el) => {
        $$("[data-rank]", el).forEach((t) => (t.textContent = t.dataset.rank));
        $$("[data-score]", el).forEach(
          (t) => (t.innerHTML = `<b>${t.dataset.score}</b>`),
        );
        PICK.forEach(([r, n]) =>
          r <= 10
            ? setSt(el, n, "sel", "선발")
            : setSt(el, n, "wait", `대기 ${r - 10}번`),
        );
        $("[data-run]", el).textContent = "결과 발표";
      },
      (el) => {
        $("[data-run]", el).outerHTML = doneMsg("신청자 모두에게 알렸어요");
        $(".pb", el).innerHTML = myApp(
          `<div class="result">선발됐어요. 48시간 안에 참여를 확정해 주세요.</div><button class="cta" tabindex="-1">참여 확정</button><button class="cta ghost next" data-go>참여 취소</button>`,
        );
        live(el);
      },
      (el) => {
        $(".pb", el).innerHTML = myApp(
          `<div class="result full">참여를 취소했어요.</div><p class="s">이 자리는 다음 분께 바로 이어져요.</p><button class="opt next mid" data-go>박서윤 님 휴대폰 보기</button>`,
        );
        $('[data-p="이준서"]', el).classList.add("out");
        setSt(el, "이준서", "no", "취소");
      },
      (el) => {
        $(".who", el).textContent = "박서윤";
        $(".pb", el).innerHTML =
          `<span class="s">알림함</span><div class="result"><span class="big">자리가 생겼어요</span><span class="thin">지역 기업 인턴십 (상반기) 참여 확정을 48시간 안에 눌러 주세요.</span></div><button class="cta" tabindex="-1">참여 확정</button><p class="s">방금</p>`;
        const w = $('[data-p="박서윤"]', el);
        w.classList.add("up");
        setSt(el, "박서윤", "sel", "선발 (대기 1번에서)");
        setSt(el, "송민서", "wait", "대기 1번");
        setSt(el, "류정우", "wait", "대기 2번");
      },
    ],
  },
  note: {
    demo: true,
    html: () =>
      demo(
        "note",
        phone(
          "김하늘",
          `<div class="lock"><b>졸업생 화면에는 나오지 않습니다</b>상담 기록과 위험도는 담당 상담사만 봅니다.</div>`,
        ),
        pc(
          "상담 기록",
          "김하늘 · 전화 상담",
          `<div class="note"><div><h3>메모</h3><div class="paper empty" data-memo>통화하며 적은 메모를 붙여넣으세요.</div></div><div><h3 data-aih>AI 요약</h3><div class="paper empty" data-ai>메모를 넣으면 요약할 수 있어요.</div></div></div>`,
          `<button class="cta next" data-go data-run>메모 붙여넣기</button>`,
        ),
      ),
    steps: [
      (el) => {
        const m = $("[data-memo]", el);
        m.classList.remove("empty");
        m.innerHTML = memo("<mark>김하늘</mark>", "<mark>010-0000-0001</mark>");
        $("[data-run]", el).textContent = "보낼 글 미리보기";
      },
      (el) => {
        $("[data-memo]", el).innerHTML = memo(
          '<mark class="gone">졸업생</mark>',
          '<mark class="gone">[전화1]</mark>',
        );
        $("[data-run]", el).textContent = "AI 요약";
      },
      (el) => {
        $("[data-aih]", el).innerHTML =
          `AI 요약 초안 <span class="ex">예시</span>`;
        const a = $("[data-ai]", el);
        a.classList.remove("empty");
        a.innerHTML = `<ul><li>서류 탈락이 이어져 의욕이 떨어졌지만 생활 리듬은 유지</li><li>사무직을 희망하고 자기소개서 첨삭을 원함</li><li>다음 주 화요일까지 자기소개서 1개를 보내기로 함</li></ul><b>다음에 할 일</b><ul><li>자기소개서를 받으면 첨삭하기</li><li>2주 뒤 전화하기</li></ul>`;
        $("[data-run]", el).textContent = "확인하고 저장";
      },
      (el) => {
        $("[data-run]", el).outerHTML = doneMsg("상담사 확인 후 저장했어요");
        $("[data-aih]", el).textContent = "저장된 요약";
        $("[data-memo]", el).innerHTML = memo("김하늘", "010-0000-0001");
      },
    ],
  },
  fair: {
    html: () => {
      const P = [
        ["희망 직무 일치", 40, "#1d4ed8"],
        ["자격과 서류", 20, "#4a72e0"],
        ["기다린 기간", 20, "#0a7650"],
        ["최근 참여", 20, "#12936a"],
      ];
      const bar = (v) =>
        `<div class="b">${v.map((n, i) => `<i style="width:${n}%;background:${P[i][2]}"></i>`).join("")}</div>`;
      return `<h1>점수를 공개하고, 오래 기다린 사람에게 먼저 기회를 줍니다</h1>
       <div class="score"><div class="sb">${P.map(([n, v, c]) => `<span style="width:${v}%;background:${c}">${n}<b>${v}</b></span>`).join("")}</div>
       <div class="cmp"><b>이준서</b>${bar([40, 20, 20, 12])}<span class="t">92</span><b>박서윤</b>${bar([20, 20, 20, 12])}<span class="t">72</span></div></div>
       <div class="say"><p><b>최근에 다른 프로그램에 뽑혔다면 10점을 뺍니다</b>기회가 한 사람에게 몰리지 않도록 합니다. 본인은 항목별 점수를 볼 수 있습니다.</p><p><b>동시에 눌러도 정원을 넘지 않습니다</b>데이터베이스가 신청을 한 건씩 차례로 처리하고, 같은 사람의 중복 신청은 저장하지 않습니다.</p></div>`;
    },
  },
  privacy: {
    html: () => {
      const y = (t) => `<td class="y">${t}</td>`;
      const f = (t) => `<td class="y f">${t}</td>`;
      const n = `<td class="n">볼 수 없음</td>`;
      return `<h1>마음 상태는 담당 상담사만 봅니다</h1><p class="lead">화면에서 감추는 데 그치지 않고, 데이터베이스가 한 줄씩 권한을 확인합니다.</p>
       <div class="perm"><table><thead><tr><th style="width:30%">정보</th><th>졸업생 본인</th><th class="f">담당 상담사</th><th>다른 상담사</th><th>관리자</th></tr></thead><tbody>
       <tr><td>마음 상태와 메모</td>${y("읽기")}${f("읽기")}${n}${n}</tr>
       <tr><td>상담 기록과 AI 요약</td>${n}${f("읽기, 쓰기")}${n}${n}</tr>
       <tr><td>위험도와 이유</td>${n}${f("읽기")}${n}${y("집계만")}</tr>
       <tr><td>신청 내역</td>${y("본인 것")}${f("읽기")}${n}${y("읽기")}</tr></tbody></table></div>
       <div class="say low"><p><b>탈퇴하면</b>이름, 연락처, 직접 쓴 글은 바로 지웁니다. 올린 파일은 정해진 기간만 보관합니다.</p><p><b>AI로 보내기 전에</b>이름, 전화번호, 학번, 이메일을 지웁니다. 남아 있으면 보내지 않습니다.</p></div>`;
    },
  },
  made: {
    html: () =>
      `<h1>사람이 정하고, AI가 만들고, 다른 AI가 검수했습니다</h1>
       <div class="lane"><svg viewBox="0 0 1440 46" fill="none" aria-hidden="true"><path d="M14 24C250 24 250 12 502 12s250 23 503 23 180-12 425-12" stroke="#12b076" stroke-width="7" stroke-linecap="round"/><circle cx="14" cy="24" r="13" fill="#1d4ed8"/><circle cx="502" cy="12" r="13" fill="#1d4ed8"/><circle cx="1005" cy="35" r="13" fill="#1d4ed8"/></svg>
       <div><h2>사람</h2><p>무엇을 만들고 무엇을 뺄지, 개인정보를 얼마나 보관할지 정했습니다.</p></div><div><h2>Claude Code</h2><p>설계서를 따라 화면과 데이터베이스, 자동 테스트를 함께 썼습니다.</p></div><div><h2>Gemini</h2><p>검수를 맡겼습니다. 파일이 남았는데 탈퇴가 끝난 것으로 처리되는 문제를 찾아 고쳤습니다.</p></div></div>
       <div class="nums"><div><b>${DATA.facts.pages}</b>화면</div><div><b>${DATA.facts.tests.toLocaleString("ko")}</b>통과한 자동 테스트</div><div><b>${DATA.facts.migrations}</b>데이터베이스 변경 기록</div><p>탈퇴한 뒤 본인이 쓴 글이 남지 않는지도 자동 테스트로 확인합니다.</p></div>`,
  },
  adopt: {
    html: () =>
      `<h1>졸업생 명단 파일 하나로 시작할 수 있습니다</h1><p class="lead">학사 시스템을 연결하지 않아도 첫 체크인까지 갈 수 있습니다.</p>
       <div class="road"><svg width="1440" height="40" viewBox="0 0 1440 40" fill="none" aria-hidden="true"><path d="M14 20H1430" stroke="#12b076" stroke-width="7" stroke-linecap="round"/>${[14, 384, 754, 1124].map((x) => `<circle cx="${x}" cy="20" r="13" fill="#1d4ed8"/>`).join("")}</svg>
       <ol><li><h2>명단 올리기</h2><p>학번, 이름, 학과, 졸업일, 이메일이 든 CSV 파일</p></li><li><h2>초대 메일</h2><p>답이 없으면 정해진 간격으로 다시 보냅니다.</p></li><li><h2>첫 체크인</h2><p>본인 확인 뒤 3분 동안 다섯 가지에 답합니다.</p></li><li><h2>상담사 화면</h2><p>급한 사람부터 채워지고, 바로 연락할 수 있습니다.</p></li></ol></div>
       <p class="before"><b>실제 졸업생 정보를 넣기 전에</b> 동시 접속 300명 시험, 학교의 개인정보 검토와 보안 점검을 먼저 받습니다.</p>`,
  },
  end: {
    dark: true,
    html: () =>
      `<svg class="bigthread" viewBox="0 0 1600 900" fill="none" aria-hidden="true"><path d="M-20 250C260 250 330 120 560 120S850 330 1010 330s260-120 610-120" stroke="#12b076" stroke-width="9" stroke-linecap="round"/><circle cx="560" cy="120" r="17" fill="#5b86ff"/><circle cx="1010" cy="330" r="17" fill="#12b076"/></svg>
       <div class="coverbox"><div class="brand">${mark()}잇다</div><h1>졸업은 끝이 아니라, 다음 연결의 시작입니다</h1><p class="lead">고맙습니다</p></div>`,
  },
};
