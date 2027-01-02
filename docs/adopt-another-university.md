# 다른 대학에 적용하기 (X13)

잇다를 다른 대학에 설치할 때의 순서, 학교마다 바꿔야 할 값, 데이터 이관 방법을 적는다. 코드를 고치지 않고 설정(관리자 화면의 settings와 환경변수)만으로 바꿀 수 있게 학교 고유 값을 "기관 설정"으로 모았다.

- 기관 설정: settings `institution.profile` (관리자 화면 > 시스템 > 운영 > 규칙 설정값) > 환경변수 `INSTITUTION_*` > 코드 기본값. 앞의 것이 이긴다. 빈 문자열·빈 목록은 "설정 안 함"으로 보고 다음 것을 쓴다.
- 읽는 코드: `lib/institution.ts`(순수 함수), `lib/data/institution.ts`(DB + 환경변수), 마이그레이션 `20261218007000_institution_profile.sql`(설정 행과 공개 함수 `institution_profile()`).
- 학교 이름을 설정하지 않으면 지금처럼 학교 이름 없이 동작한다.

## 1. 설치 순서

새 학교 하나에 Supabase 프로젝트 하나, Vercel 프로젝트 하나를 둔다 (학교끼리 DB를 나누지 않는 다중 기관 구조는 아직 없다).

1. 저장소 준비: 이 저장소를 학교 조직으로 복제(fork)하고 `pnpm install`.
2. Supabase 프로젝트 만들기 (서울 리전 권장, 개인정보가 국외로 나가지 않게).
   - 확장: `pg_cron`, `pg_net` 켜기.
   - 마이그레이션 적용: `pnpm dlx supabase link --project-ref <ref>` → `pnpm dlx supabase db push`.
   - **seed.sql은 운영에 넣지 않는다** (가상 데모 데이터).
   - Vault 키(컬럼 암호화)와 예약 작업 비밀 값: `docs/encryption.md`, `docs/security.md` "실제 Supabase에서 할 일".
3. Vercel 프로젝트 만들기, 환경변수 넣기 (`.env.example` 전체 목록):
   - 서버 위치: `vercel.json`의 `regions`가 서울(`icn1`)이다. 지정하지 않으면 미국(`iad1`)에서 돌아 서울 DB와 멀어진다. Supabase 지역을 다른 곳으로 하면 함께 바꾼다.
   - Supabase: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`
   - 도메인: `APP_URL`(메일 속 링크 기준 주소, 예: `https://itda.<학교 도메인>`), Vercel 도메인 연결
   - 메일: `RESEND_API_KEY`, `NOTIFY_FROM`(학교 도메인의 보내는 주소. Resend에서 도메인 인증), `NOTIFY_TEST_RECIPIENT`
   - 예약 작업: `CRON_SECRET`, `QUEUE_PASS_SECRET`
   - AI: `ANTHROPIC_API_KEY`(없으면 AI 기능 꺼짐), `ANTHROPIC_MODEL`
   - 보안(X1): `NEXT_PUBLIC_TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY`, `SENTRY_DSN`
   - 기관 설정: `INSTITUTION_*` (아래 2절). DB 설정을 쓸 거면 비워 둬도 된다.
   - `APP_ENV=production`
4. 첫 관리자 계정: Supabase Auth에서 사용자를 만들고 SQL 편집기(소유자 권한)에서 `update public.users set role = 'admin' where id = '<id>';`.
5. 관리자 화면에서 기관 설정과 규칙 설정값 고치기 (2절).
6. 학과·상담사 등록: 시스템 > 운영 > 상담사·학과(`departments` 표).
7. 졸업생 명단 업로드 (3절) → 초대 메일 발송 예약.
8. 점검: `/` 랜딩의 운영 기관 줄, `/help` "문의할 곳" 카드, `/staff/outcome-report` 학기 구간, 메일 한 통 시험 발송(`NOTIFY_TEST_RECIPIENT`).

## 2. 바꿔야 할 설정

### 기관 설정 `institution.profile`

관리자 화면 > 시스템 > 운영 > 규칙 설정값에서 JSON으로 고친다. `update_setting`은 같은 키 묶음만 받으므로 키를 빼거나 더하지 않는다. 바꾸면 감사 로그(settings_update)에 남는다.

| 키                      | 환경변수                            | 쓰는 곳                                                   | 예 (가상)                   |
| ----------------------- | ----------------------------------- | --------------------------------------------------------- | --------------------------- |
| `name`                  | `INSTITUTION_NAME`                  | 랜딩 맨 아래 운영 기관 줄, 성과 분석 보고서 제목·CSV 제목 | 가상대학교                  |
| `name_en`               | `INSTITUTION_NAME_EN`               | 영어 화면의 학교 이름 (없으면 `name`)                     | Virtual University          |
| `logo_url`              | `INSTITUTION_LOGO_URL`              | 가입 전 화면 머리 막대, 성과 분석 보고서 머리             | `/logo.svg`                 |
| `career_center.name`    | `INSTITUTION_CAREER_CENTER_NAME`    | 랜딩 운영 기관 줄, 도움말 "문의할 곳"                     | 진로취업지원팀              |
| `career_center.name_en` | `INSTITUTION_CAREER_CENTER_NAME_EN` | 영어 화면                                                 | Career Center               |
| `career_center.phone`   | `INSTITUTION_CAREER_CENTER_PHONE`   | 도움말 "문의할 곳"                                        | 000-0000-0000               |
| `career_center.email`   | `INSTITUTION_CAREER_CENTER_EMAIL`   | 도움말 "문의할 곳"                                        | career@example.test         |
| `career_center.url`     | `INSTITUTION_CAREER_CENTER_URL`     | 도움말 "문의할 곳"                                        | https://example.test/career |
| `career_center.hours`   | `INSTITUTION_CAREER_CENTER_HOURS`   | 도움말 "문의할 곳"                                        | 평일 09:00~18:00            |
| `departments`           | `INSTITUTION_DEPARTMENTS`(쉼표)     | 성과 분석 보고서의 학과 표시 순서 (비우면 가나다순)       | ["가상학과", "예시학과"]    |
| `semester_starts`       | `INSTITUTION_SEMESTER_STARTS`(쉼표) | 성과 분석 보고서의 학기·학년도 구간 (MM-DD, 한국 날짜)    | ["03-01", "09-01"]          |

- 로고는 `public/`에 파일을 두고 `/logo.svg`처럼 적는 것이 가장 쉽다. https 주소도 되지만 CSP(`lib/security/headers.ts`의 `img-src`)가 자기 사이트와 Supabase 주소만 열어 두었으므로, 다른 사이트 이미지는 CSP에 더하거나 Supabase Storage 공개 버킷에 둔다. `javascript:` 같은 주소는 버린다.
- 학과 자체(이름과 기본 담당 상담사)는 `departments` 표가 원본이다. `institution.profile.departments`는 보고서에 보일 순서만 정한다. 이름은 명단 업로드의 `dept` 값과 글자까지 같아야 한다.
- 학기 시작일은 셋 이상도 된다(예: 여름 계절학기). 학년도는 첫 학기 시작일부터 다음 해 첫 학기 시작일 전까지다.

### 이미 있는 학교별 설정 (settings)

| 키                                                                                                     | 내용                                                              | 기본값                             |
| ------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------- | ---------------------------------- |
| `students.counseling_center`                                                                           | 교내 학생상담센터 이름·전화·누리집 (재학생 마음 상태 안내)        | 이름만, 전화 없음 (TODO 결정 필요) |
| `crisis.help_contacts`                                                                                 | 체크인 완료 화면 도움 연락처 (학생상담센터, 정신건강 위기상담 등) | 학생상담센터 전화 없음             |
| `crisis.keywords`                                                                                      | 위기 표현 키워드 (학생상담센터와 함께 정함)                       | 비어 있음                          |
| `ops.annual_calendar`                                                                                  | 학위수여·채용 시즌·연말 리마인드 중단 등 연간 일정 (MM-DD)        | 2월·8월 학위수여 기준              |
| `application.*`, `selection.weights`, `risk.*`, `reminder.*`, `counseling.*`, `followup.*`, `survey.*` | 신청·선발·위험도·리마인드 규칙 숫자                               | 설계서 값                          |

### 코드·파일을 바꿔야 하는 것

| 무엇                             | 어디                                                                                                       | 메모                                                               |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| 서비스 이름 "잇다"               | `messages/ko.json` `common.appName`, `messages/en.json`, `public/manifest.webmanifest` `name`·`short_name` | 학교 이름이 아니라 서비스 이름. 바꾸려면 문구와 매니페스트를 함께  |
| 앱 아이콘·테마 색                | `public/icons/*`, `public/manifest.webmanifest` `theme_color`, `app/layout.tsx` `themeColor`               | PWA 홈 화면 아이콘                                                 |
| 부서 이름이 든 문구              | 아래 4절 표                                                                                                | 부서 이름이 "진로취업지원팀"·"학생상담센터"가 아니면 문구를 고친다 |
| 코드표 (프로그램 유형·직무·지역) | `lib/codes.ts` + DB `public.code_label`                                                                    | 학교가 쓰는 분류가 다르면 둘을 함께                                |

## 3. 데이터 이관

개인정보가 들어가므로 학교 개인정보 담당 부서와 절차를 먼저 맞춘다 (`docs/security.md`, 설계서 "개인정보와 보안").

1. 졸업생 명단: 관리자 화면 > 시스템 > 운영 > 명단·초대 > 졸업생 명단 업로드(CSV). 열: `student_no, name, birth, dept, degree, grad_date, email` (재학생 연계를 쓰면 `roster_kind`). 학과 이름은 `departments` 표·기관 설정의 학과 목록과 같게. 오류 행은 화면과 오류 CSV로 돌려준다. 같은 학번을 다시 올리면 고친다(멱등).
2. 학과·상담사: 상담사 계정을 만든 뒤 담당 학과를 지정한다. 학과별 기본 상담사가 있으면 가입 때 자동 배정된다.
3. 프로그램·채용공고: 관리자 화면 > 프로그램·공고 관리에서 새로 등록한다. 지난 프로그램 기록을 옮길 필요는 없다(경쟁률·효과 지표는 이 시스템에서 운영한 회차만 계산).
4. 이전 시스템의 상담 기록·취업 이력: 일괄 이관 도구는 없다. 옮겨야 하면 SQL 편집기(소유자 권한)로 `counseling_sessions`·`employments`에 넣되, 넣은 뒤 `status_history`와 위험도 다시 계산(예약 작업 `recompute_risk`)을 돌린다. 원본 파일은 이관 뒤 지운다.
5. 다른 학교 데이터와 섞지 않는다: 학교마다 Supabase 프로젝트를 따로 둔다. 시드·테스트에는 가상 데이터만 쓴다.
6. 이관 뒤 확인: `/staff/stats`와 `/staff/outcome-report`의 학과별 인원, 명단 수 = 업로드 행 수, 초대 메일 시험 발송.

백업과 복구는 `docs/backup-restore.md`를 따른다.

## 4. 코드에 박힌 학교 고유 값 검색 결과

검색어: `[가-힣]+대학교`, `대학`, `.ac.kr`, 전화번호 모양(`\d{2,4}-\d{3,4}-\d{4}`), `학생상담센터`, `진로취업지원팀`, `취업지원센터`, 학과 이름(`"…학과"`), 로고·아이콘, `process.env`. 대상: `app/ components/ lib/ messages/ supabase/ scripts/ public/ proxy.ts next.config.ts`. 학교 이름(OO대학교)과 실제 연락처는 코드에 없었다.

| 위치                                                                                               | 값                                            | 처리                                                                                                                                      |
| -------------------------------------------------------------------------------------------------- | --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `messages/ko.json` `graduate.landing.footer`                                                       | "진로취업지원팀이 운영해요."                  | 기관 설정에 학교 이름과 부서 이름이 있으면 `graduate.institution.footer`("{school} {center}이 운영해요.")로 바꿔 보여 준다. 없으면 그대로 |
| (없음) 도움말 문의처                                                                               | –                                             | 기관 설정 `career_center`로 "문의할 곳" 카드를 새로 보여 준다                                                                             |
| (없음) 로고                                                                                        | –                                             | 기관 설정 `logo_url`                                                                                                                      |
| (없음) 학기 구간                                                                                   | –                                             | 기관 설정 `semester_starts` (성과 분석 보고서)                                                                                            |
| `messages/ko/graduate-onboarding.json` `…notConfigured`, `…lockedHelp`                             | "진로취업지원팀에 알려/확인…"                 | 다른 작업 영역의 문구 파일이라 그대로. 부서 이름이 다른 학교는 문구 수정 (후속: `{center}` 자리표시자)                                    |
| `messages/ko/graduate-onboarding.json` 체크인 완료 도움 카드 `center` 2곳                          | "교내 학생상담센터…"                          | 실제 연락처는 settings `crisis.help_contacts`. 문구는 그대로                                                                              |
| `messages/ko/graduate-support.json` `wellbeing`, 문의·탈퇴 안내 3곳                                | "학생상담센터", "진로취업지원팀에 문의/알려…" | 위와 같음                                                                                                                                 |
| `messages/ko/ext-students.json` 학생상담센터 안내 3곳                                              | "교내 학생상담센터…"                          | 연락처는 settings `students.counseling_center`. 문구는 그대로                                                                             |
| `messages/ko/staff-core.json` 위기 대응 절차                                                       | "교내 학생상담센터 연계 절차…"                | 상담사 화면 문구. 그대로                                                                                                                  |
| `lib/notify/templates.ts` 가입 확인 대기 거절 메일                                                 | "진로취업지원팀에 알려 주세요."               | 공용 파일이라 이번에 고치지 않음 (등록 필요: 메일 템플릿에 기관 설정 부서 이름을 넘기는 작업)                                             |
| `supabase/migrations/20261215003000_graduate_backend.sql` `crisis.help_contacts` 기본값            | "교내 학생상담센터", 전화 없음                | 이미 settings. 설치할 때 채운다                                                                                                           |
| `supabase/migrations/20261217006000_ext_students_policies.sql` `students.counseling_center` 기본값 | "교내 학생상담센터", 전화 없음                | 이미 settings                                                                                                                             |
| `supabase/migrations/20261217004000_ext_ops_advanced.sql` `ops.annual_calendar`                    | 학위수여 2월·8월 등 날짜                      | 이미 settings                                                                                                                             |
| `public/manifest.webmanifest`                                                                      | "잇다 - 졸업생 취업 지원", 테마 색            | 정적 파일. 2절 "코드·파일을 바꿔야 하는 것"                                                                                               |
| `supabase/seed.sql`, `supabase/seed-demo-accounts.json`                                            | 진로취업지원팀, 가상 학과·번호                | 데모용 가상 데이터. 운영에 넣지 않음                                                                                                      |
| `lib/**/*.test.ts`, `tests/**`                                                                     | `example.ac.kr`, `010-1234-5678` 등           | 테스트용 가상 값. 그대로                                                                                                                  |
| `lib/security/mask.ts`, `lib/security/validation.ts`                                               | 전화번호 예시(주석)                           | 형식 예시. 그대로                                                                                                                         |
| `lib/codes.ts` 직무 분류 주석                                                                      | "진로취업지원팀이 쓰는 분류가 정해지면…"      | 코드표는 2절 표                                                                                                                           |
| `process.env` 전체                                                                                 | Supabase·메일·도메인·AI·보안                  | 1절 3번. 학교 값은 `APP_URL`, `NOTIFY_FROM`, `INSTITUTION_*`                                                                              |
