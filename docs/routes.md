# 화면 경로표

설계서 "화면 설계"의 MVP 18개 화면(졸업생 10, 상담사·관리자 8)과 졸업생 보조 화면 3개, 로그인의 경로다.
화면 제목은 `messages/ko.json`의 키에서 읽는다. "준비 중"은 제목과 "준비 중"만 있는 빈 페이지다.

## 레이아웃

| 묶음             | 폴더                    | 레이아웃                                                                          |
| ---------------- | ----------------------- | --------------------------------------------------------------------------------- |
| 졸업생 흐름 화면 | `app/(graduate)/(flow)` | 모바일 우선(360px 이상), 하단 탭 없음. 한 가지 일에 집중하는 랜딩·가입·체크인     |
| 졸업생 앱 화면   | `app/(graduate)/(tabs)` | 모바일 우선, 상단 막대(알림함·설정·도움말) + 하단 탭(홈·프로그램·내 신청·상담)    |
| 상담사·관리자    | `app/(staff)/staff`     | PC 우선 왼쪽 사이드바(md 이상), 좁은 화면에서는 메뉴가 위로 올라감. 검색엔진 제외 |
| 로그인           | `app/login`             | 졸업생과 상담사·관리자가 함께 씀                                                  |

## 졸업생 (MVP 10개)

| 경로             | 화면             | 파일                                           | 로그인 | 상태    |
| ---------------- | ---------------- | ---------------------------------------------- | ------ | ------- |
| `/`              | 랜딩             | `app/(graduate)/(flow)/page.tsx`               | 불필요 | 완성    |
| `/signup`        | 가입·동의        | `app/(graduate)/(flow)/signup/page.tsx`        | 불필요 | 준비 중 |
| `/checkin`       | 3분 체크인       | `app/(graduate)/(flow)/checkin/page.tsx`       | 필요   | 준비 중 |
| `/home`          | 홈               | `app/(graduate)/(tabs)/home/page.tsx`          | 필요   | 준비 중 |
| `/programs`      | 프로그램 목록    | `app/(graduate)/(tabs)/programs/page.tsx`      | 필요   | 준비 중 |
| `/programs/[id]` | 프로그램 상세    | `app/(graduate)/(tabs)/programs/[id]/page.tsx` | 필요   | 준비 중 |
| `/apply`         | 신청 (수강신청)  | `app/(graduate)/(tabs)/apply/page.tsx`         | 필요   | 준비 중 |
| `/applications`  | 내 신청 현황     | `app/(graduate)/(tabs)/applications/page.tsx`  | 필요   | 준비 중 |
| `/counsel`       | 상담 예약        | `app/(graduate)/(tabs)/counsel/page.tsx`       | 필요   | 준비 중 |
| `/employment`    | 취업 소식 알리기 | `app/(graduate)/(tabs)/employment/page.tsx`    | 필요   | 준비 중 |

## 졸업생 보조 화면 (홈 상단 메뉴, MVP 화면 수에 넣지 않음)

| 경로             | 화면                              | 파일                                           | 로그인 | 상태    |
| ---------------- | --------------------------------- | ---------------------------------------------- | ------ | ------- |
| `/notifications` | 알림함                            | `app/(graduate)/(tabs)/notifications/page.tsx` | 필요   | 준비 중 |
| `/settings`      | 설정 (알림 수신, 연락 중단, 탈퇴) | `app/(graduate)/(tabs)/settings/page.tsx`      | 필요   | 준비 중 |
| `/help`          | 도움말 (FAQ)                      | `app/(graduate)/(tabs)/help/page.tsx`          | 불필요 | 준비 중 |

## 상담사·관리자 (MVP 8개)

| 경로                           | 화면                       | 사용자        | 파일                                               | 상태    |
| ------------------------------ | -------------------------- | ------------- | -------------------------------------------------- | ------- |
| `/staff/dashboard`             | 대시보드                   | 상담사        | `app/(staff)/staff/dashboard/page.tsx`             | 완성    |
| `/staff/graduates/[id]`        | 졸업생 상세                | 상담사        | `app/(staff)/staff/graduates/[id]/page.tsx`        | 완성    |
| `/staff/counseling/[id]`       | 상담 기록 (+ "내 일정" 탭) | 상담사        | `app/(staff)/staff/counseling/[id]/page.tsx`       | 완성    |
| `/staff/outreach`              | 일괄 연락                  | 상담사        | `app/(staff)/staff/outreach/page.tsx`              | 완성    |
| `/staff/selection/[programId]` | 선발 관리                  | 상담사        | `app/(staff)/staff/selection/[programId]/page.tsx` | 준비 중 |
| `/staff/programs`              | 프로그램·공고 관리         | 관리자        | `app/(staff)/staff/programs/page.tsx`              | 준비 중 |
| `/staff/stats`                 | 통계                       | 상담사·관리자 | `app/(staff)/staff/stats/page.tsx`                 | 준비 중 |
| `/staff/system`                | 시스템 (+ "운영" 탭)       | 관리자        | `app/(staff)/staff/system/page.tsx`                | 준비 중 |

`/staff`는 `/staff/dashboard`로 보낸다(`next.config.ts`의 redirects).
`/staff/counseling/schedule`은 상담을 고르지 않고 "내 일정" 탭만 연다(임의). 상담 id가 있으면 `?tab=schedule`.

## 확장 화면

| 경로              | 화면                       | 사용자 | 파일                                          | 비고                                  |
| ----------------- | -------------------------- | ------ | --------------------------------------------- | ------------------------------------- |
| `/career-check`   | 졸업 뒤 계획 확인 (재학생) | 졸업생 | `app/(graduate)/(tabs)/career-check/page.tsx` | X3, 기능 스위치 `students`(기본 꺼짐) |
| `/policies`       | 외부 지원 제도 (자가진단)  | 졸업생 | `app/(graduate)/(tabs)/policies/page.tsx`     | X8, 홈 카드에서 연결                  |
| `/staff/policies` | 외부 지원사업 관리         | 관리자 | `app/(staff)/staff/policies/page.tsx`         | X8, 사이드바 "외부 지원사업"          |

## 공통

| 경로     | 화면   | 파일                 | 로그인 |
| -------- | ------ | -------------------- | ------ |
| `/login` | 로그인 | `app/login/page.tsx` | 불필요 |

## 로그인 확인

- `proxy.ts`(Next.js 16에서 middleware의 새 이름)가 요청마다 Supabase 세션을 갱신한다 (`lib/supabase/proxy.ts`의 `updateSession`).
- 로그인 없이 볼 수 있는 경로: `/`, `/login`, `/signup`, `/help`, `/auth/*`, `/api/*`(예약 작업은 `CRON_SECRET`으로 따로 확인). 나머지는 세션이 없으면 `/login?next=원래경로`로 보낸다.
- Supabase 환경변수가 없으면(빌드, Supabase 없는 미리보기) 확인 없이 통과시킨다.
- 역할(졸업생·상담사·관리자) 확인은 proxy가 아니라 서버 레이아웃·서버 액션·RLS에서 한다 (다음 단계).
