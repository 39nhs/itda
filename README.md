# 잇다 (가칭)

미취업 졸업생과 대학 취업지원을 다시 잇는 웹 서비스. 졸업생은 3분 체크인과 수강신청식 프로그램 신청을, 상담사는 위험도 순 대시보드와 선발·상담 기록을 쓴다.

- 설계서: https://claude.ai/artifact/QRtJhFyyH8JSQ8YksVqSch
- 구현 계획과 파이프라인: https://claude.ai/artifact/35NH8u8X2rtwvFZYyAmnoc

## 시작하기

```bash
pnpm install
cp .env.example .env.local   # 값 채우기
pnpm dev
```

DB는 Docker와 Supabase CLI가 필요하다: `pnpm db:start`, `pnpm db:reset`, `pnpm db:test`.

데모 준비(시드, 데모 계정, 5분 시나리오)는 `docs/demo.md`. 데모와 테스트에는 가상 데이터만 쓴다. 개발 규칙은 `CLAUDE.md`를 따른다.
