# 화면 경로표

설계서 "화면 설계"의 MVP 18개 화면(졸업생 10, 상담사·관리자 8)과 졸업생 보조 화면 3개, 로그인의 경로다.
화면 제목은 `messages/ko.json`의 키에서 읽는다. "준비 중"은 제목과 "준비 중"만 있는 빈 페이지다(지금은 없음).
링크·`redirect`·`router.push` 대상이 이 표의 실제 경로인지는 `tests/unit/routes.test.ts`가 `app/` 폴더 구조와 대조해 검사한다.

## 레이아웃

| 묶음             | 폴더                    | 레이아웃                                                                          |
| ---------------- | ----------------------- | --------------------------------------------------------------------------------- |
| 졸업생 흐름 화면 | `app/(graduate)/(flow)` | 모바일 우선(360px 이상), 하단 탭 없음. 한 가지 일에 집중하는 랜딩·가입·체크인     |
| 졸업생 앱 화면   | `app/(graduate)/(tabs)` | 모바일 우선, 상단 막대(알림함·설정·도움말) + 하단 탭(홈·프로그램·내 신청·상담)    |
| 상담사·관리자    | `app/(staff)/staff`     | PC 우선 왼쪽 사이드바(md 이상), 좁은 화면에서는 메뉴가 위로 올라감. 검색엔진 제외 |
| 로그인           | `app/login`             | 졸업생과 상담사·관리자가 함께 씀                                                  |

## 졸업생 (MVP 10개)

| 경로             | 화면             | 파일                                           | 로그인 | 상태 |
| ---------------- | ---------------- | ---------------------------------------------- | ------ | ---- |
| `/`              | 랜딩             | `app/(graduate)/(flow)/page.tsx`               | 불필요 | 완성 |
| `/signup`        | 가입·동의        | `app/(graduate)/(flow)/signup/page.tsx`        | 불필요 | 완성 |
| `/checkin`       | 3분 체크인       | `app/(graduate)/(flow)/checkin/page.tsx`       | 필요   | 완성 |
| `/home`          | 홈               | `app/(graduate)/(tabs)/home/page.tsx`          | 필요   | 완성 |
| `/programs`      | 프로그램 목록    | `app/(graduate)/(tabs)/programs/page.tsx`      | 필요   | 완성 |
| `/programs/[id]` | 프로그램 상세    | `app/(graduate)/(tabs)/programs/[id]/page.tsx` | 필요   | 완성 |
| `/apply`         | 신청 (수강신청)  | `app/(graduate)/(tabs)/apply/page.tsx`         | 필요   | 완성 |
| `/applications`  | 내 신청 현황     | `app/(graduate)/(tabs)/applications/page.tsx`  | 필요   | 완성 |
| `/counsel`       | 상담 예약        | `app/(graduate)/(tabs)/counsel/page.tsx`       | 필요   | 완성 |
| `/employment`    | 취업 소식 알리기 | `app/(graduate)/(tabs)/employment/page.tsx`    | 필요   | 완성 |

## 졸업생 보조 화면 (홈 상단 메뉴, MVP 화면 수에 넣지 않음)

| 경로             | 화면                              | 파일                                           | 로그인 | 상태                       |
| ---------------- | --------------------------------- | ---------------------------------------------- | ------ | -------------------------- |
| `/notifications` | 알림함                            | `app/(graduate)/(tabs)/notifications/page.tsx` | 필요   | 완성                       |
| `/settings`      | 설정 (알림 수신, 연락 중단, 탈퇴) | `app/(graduate)/(tabs)/settings/page.tsx`      | 필요   | 완성 (탈퇴 버튼은 준비 중) |
| `/help`          | 도움말 (FAQ)                      | `app/(graduate)/(tabs)/help/page.tsx`          | 불필요 | 완성                       |

## 상담사·관리자 (MVP 8개)

| 경로                           | 화면                       | 사용자        | 파일                                               | 상태    |
| ------------------------------ | -------------------------- | ------------- | -------------------------------------------------- | ------- |
| `/staff/dashboard`             | 대시보드                   | 상담사        | `app/(staff)/staff/dashboard/page.tsx`             | 완성    |
| `/staff/graduates/[id]`        | 졸업생 상세                | 상담사        | `app/(staff)/staff/graduates/[id]/page.tsx`        | 완성    |
| `/staff/counseling/[id]`       | 상담 기록 (+ "내 일정" 탭) | 상담사        | `app/(staff)/staff/counseling/[id]/page.tsx`       | 완성    |
| `/staff/counseling/schedule`   | 내 일정 (상담 없이)        | 상담사        | `app/(staff)/staff/counseling/[id]/page.tsx`       | 완성    |
| `/staff/outreach`              | 일괄 연락                  | 상담사        | `app/(staff)/staff/outreach/page.tsx`              | 완성    |
| `/staff/selection/[programId]` | 선발 관리                  | 상담사        | `app/(staff)/staff/selection/[programId]/page.tsx` | 완성    |
| `/staff/programs`              | 프로그램·공고 관리         | 관리자        | `app/(staff)/staff/programs/page.tsx`              | 완성    |
| `/staff/stats`                 | 통계                       | 상담사·관리자 | `app/(staff)/staff/stats/page.tsx`                 | 완성    |
| `/staff/system`                | 시스템 (+ "운영" 탭)       | 관리자        | `app/(staff)/staff/system/page.tsx`                | 완성    |
| 경로                           | 화면                       | 사용자        | 파일                                               | 상태    |
| ------------------------------ | -------------------------- | ------------- | -------------------------------------------------- | ------- |
| `/staff/reports`               | 학과 리포트 (확장 X5)      | 관리자·교수   | `app/(reports)/staff/reports/page.tsx`             | 완료    |

`/staff`는 `/staff/dashboard`로 보낸다(`next.config.ts`의 redirects).
`/staff/counseling/schedule`은 `[id]` 경로에 id 대신 `schedule`을 넣은 것으로, 상담을 고르지 않고 "내 일정" 탭만 연다(임의).
상담 id가 있으면 `/staff/counseling/<id>?tab=schedule`.

## 확장 화면

| 경로              | 화면                       | 사용자 | 파일                                          | 비고                                  |
| ----------------- | -------------------------- | ------ | --------------------------------------------- | ------------------------------------- |
| `/career-check`   | 졸업 뒤 계획 확인 (재학생) | 졸업생 | `app/(graduate)/(tabs)/career-check/page.tsx` | X3, 기능 스위치 `students`(기본 꺼짐) |
| `/policies`       | 외부 지원 제도 (자가진단)  | 졸업생 | `app/(graduate)/(tabs)/policies/page.tsx`     | X8, 홈 카드에서 연결                  |
| `/staff/policies` | 외부 지원사업 관리         | 관리자 | `app/(staff)/staff/policies/page.tsx`         | X8, 사이드바 "외부 지원사업"          |

## 상담사·관리자 실서비스 전 보안 (X1, MVP 화면 수에 넣지 않음)

<!-- prettier-ignore -->
| 경로 | 화면 | 사용자 | 파일 | 상태 |
| --- | --- | --- | --- | --- |
| `/staff/mfa` | 2단계 인증 등록·확인 (`?next=`, `?reason=reauth`) | 상담사·관리자 | `app/(staff-mfa)/staff/mfa/page.tsx` | 완성 (기능 스위치 `staff_mfa` 기본 꺼짐) |
| `/staff/system/access-review` | 분기 권한 점검 | 관리자 | `app/(staff)/staff/system/access-review/page.tsx` | 완성 |
`/staff/mfa`는 상담사 레이아웃 게이트가 보내는 곳이라 그 레이아웃 밖 경로 묶음 `(staff-mfa)`에 있다.
`/staff/system`·`/staff/programs` 아래는 `layout.tsx`가 최근 2단계 인증 시각을 확인한다(docs/security.md "2단계 인증 켜기").

## 공통

| 경로                 | 화면                                        | 파일                          | 로그인                 | 상태 |
| -------------------- | ------------------------------------------- | ----------------------------- | ---------------------- | ---- |
| `/login`             | 로그인 (5회 실패 15분 잠금)                 | `app/login/page.tsx`          | 불필요                 | 완성 |
| `/login?mode=forgot` | 비밀번호 다시 정하기 링크 받기              | `app/login/page.tsx`          | 불필요                 | 완성 |
| `/login/reset`       | 새 비밀번호 정하기 (다른 기기 로그아웃)     | `app/login/reset/page.tsx`    | 메일 링크로 받은 세션  | 완성 |
| `/auth/confirm`      | 메일 링크 확인 (가입 인증, 비밀번호 재설정) | `app/auth/confirm/route.ts`   | 불필요 (Route Handler) | 완성 |
| `/api/cron/[job]`    | 예약 작업 (pg_cron·Vercel Cron이 부름)      | `app/api/cron/[job]/route.ts` | `CRON_SECRET`          | 완성 |

로그인 화면은 `?reason=idle`(오래 쓰지 않아 로그아웃)이면 안내를, `?error=link`(만료된 메일 링크)면 오류를 보여 준다.
`/auth/confirm`은 메일 템플릿(`supabase/templates/`)의 `token_hash`·`type`·`next`를 받아 세션을 만들고 `next`로 보낸다.

## 로그인 확인

- `proxy.ts`(Next.js 16에서 middleware의 새 이름)가 요청마다 Supabase 세션을 갱신한다 (`lib/supabase/proxy.ts`의 `updateSession`).
- 로그인 없이 볼 수 있는 경로: `/`, `/login`, `/signup`, `/help`, `/auth/*`, `/api/*`(예약 작업은 `CRON_SECRET`으로 따로 확인). 나머지는 세션이 없으면 `/login?next=원래경로`로 보낸다.
- Supabase 환경변수가 없으면(빌드, Supabase 없는 미리보기) 확인 없이 통과시킨다.
- 역할(졸업생·상담사·관리자) 확인은 proxy가 아니라 서버 레이아웃·서버 액션·RLS에서 한다 (다음 단계).

## 확장 B~D 경로 (6차)

| 경로                                                                                                           | 화면                       | 사용자        | 상태               |
| -------------------------------------------------------------------------------------------------------------- | -------------------------- | ------------- | ------------------ |
| `/more`                                                                                                        | 더 보기 (확장 기능 입구)   | 졸업생        | 완료               |
| `/documents` · `/documents/resume/[id]` · `/documents/essays`                                                  | 서류 준비·첨삭 신청 (X6)   | 졸업생        | 완료               |
| `/interview` · `/interview/[sessionId]`                                                                        | 모의면접 (X6)              | 졸업생        | 완료               |
| `/staff/reviews` · `/staff/reviews/[id]`                                                                       | 첨삭 대기열 (X6)           | 상담사·관리자 | 완료               |
| `/staff/interview-bank`                                                                                        | 면접 질문 은행 (X6)        | 관리자        | 완료               |
| `/groups` · `/groups/[id]` · `/me/progress`                                                                    | 스터디 그룹·내 진행 (X7)   | 졸업생        | 완료               |
| `/staff/groups`                                                                                                | 스터디 그룹 현황 (X7)      | 상담사·관리자 | 완료               |
| `/partner/dashboard` · `/partner/postings` · `/partner/applicants` · `/partner/interviews`                     | 기업 파트너 포털 (X11)     | 기업 담당자   | 완료               |
| `/staff/partners`                                                                                              | 협약 기업·공고 검토 (X11)  | 관리자        | 완료               |
| `/mentoring` · `/mentoring/[mentorId]` · `/mentoring/requests` · `/mentoring/me` · `/mentoring/me/certificate` | 동문 멘토링 (X12)          | 졸업생        | 완료 (기능 스위치) |
| `/staff/mentoring`                                                                                             | 멘토 승인·신고 검토 (X12)  | 상담사·관리자 | 완료               |
| `/staff/integrations`                                                                                          | 외부 연동 상태 (X2·X9·X10) | 관리자        | 완료 (어댑터 자리) |
| `/staff/outcome-report`                                                                                        | 성과 분석 보고서           | 관리자        | 완료               |

## 스위치로 여닫는 화면

아래 화면은 기능 스위치(`/staff/system` → 기능 스위치)가 꺼져 있으면 메뉴에 나오지 않고, 주소로 들어가도 안내만 보인다.
처음에는 모두 꺼져 있다. 목록은 `lib/features/menu.ts`와 DB 함수 `open_menu_features`에 있다.

| 스위치              | 화면                               |
| ------------------- | ---------------------------------- |
| `study_groups`      | `/groups`, `/staff/groups`         |
| `mentoring`         | `/mentoring/*`, `/staff/mentoring` |
| `partners`          | `/partner/*`, `/staff/partners`    |
| `outcome_report`    | `/staff/outcome-report`            |
| `integrations_page` | `/staff/integrations`              |
