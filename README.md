# 잇다 (가칭)

미취업 졸업생과 대학 취업지원을 다시 잇는 웹 서비스. 졸업생은 3분 체크인과 수강신청식 프로그램 신청을, 상담사는 위험도 순 대시보드와 선발·상담 기록을 쓴다.

- 설계서: https://claude.ai/artifact/QRtJhFyyH8JSQ8YksVqSch
- 구현 계획과 파이프라인: https://claude.ai/artifact/35NH8u8X2rtwvFZYyAmnoc
- 프로젝트 보고서: [docs/report.md](docs/report.md)
- 사용 설명서: [docs/manual.md](docs/manual.md)

## 발표와 시연

[presentation/index.html](presentation/index.html)을 내려받아 브라우저로 열면 발표와 시연이 한 화면에서 이어진다. 인터넷이 없어도 된다.

- `→` 다음 조작 또는 다음 장, `←` 이전, `P` 발표자 창(대본·시간), `F` 전체 화면, `H` 도움말
- 5분 발표는 주소 끝에 `?short`를 붙인다.
- 대본과 예상 질문은 [presentation/script.md](presentation/script.md). 고칠 때는 `presentation/src`를 고치고 `node presentation/build.mjs`를 실행한다.
- 시연 화면은 가상 데이터로 만든 목업이다. 실제 서비스와 연결되어 있지 않다.

## 시작하기

```bash
pnpm install
cp .env.example .env.local   # 값 채우기
pnpm dev
```

DB는 Docker와 Supabase CLI가 필요하다: `pnpm db:start`, `pnpm db:reset`, `pnpm db:test`.

커밋하기 전에 `pnpm check`(린트·타입·테스트)와 `pnpm format:check`(서식)를 돌린다. AI를 어디서 돌릴지 고르는 법과 상담 요약 평가(`pnpm ai:eval`)는 [docs/local-ai.md](docs/local-ai.md).

데모 준비(시드, 데모 계정, 5분 시나리오)는 `docs/demo.md`. 데모와 테스트에는 가상 데이터만 쓴다. 개발 규칙은 `CLAUDE.md`를 따른다.
