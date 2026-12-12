# 학교 통합로그인(SSO)과 학사 명단 연동 (확장 X9)

설계서 기능 표 "학사·통합로그인 연동": 졸업생 명단 자동 반영, SSO. 계획서 선행 조건: 학교 정보화 부서의 연동 승인과 기술 협조. 연동이 안 되면 이메일 인증으로 대체한다(설계서 위험 표). 지금은 그 상태다.

지금 저장소에는 **우리 쪽 자리만** 있다. 학교 통합로그인 방식(SAML·OIDC)과 학사 시스템의 명단 전달 방식(파일·API)이 정해지지 않았다.

## 선행 조건

| 순서 | 할 일                                                                       | 누가           |
| ---- | --------------------------------------------------------------------------- | -------------- |
| 1    | 정보화 부서에 연동 승인 요청 (목적·주고받는 항목·보관 기간)                 | 진로취업지원팀 |
| 2    | 통합로그인 방식 확인: SAML 2.0인지 OIDC인지, 보내 주는 속성(학번·이름·메일) | 정보화 부서    |
| 3    | 명단 전달 방식 확인: 정기 파일(CSV)인지 API인지, 졸업 예정·졸업 구분, 주기  | 정보화 부서    |
| 4    | 개인정보 영향 검토에 연동 항목 추가                                         | 개인정보 담당  |

## 1. 학교 통합로그인 (SSO)

### 붙이는 방식

Supabase Auth의 SSO 로그인(`supabase.auth.signInWithSSO`)을 쓴다. 로그인 화면 버튼 → 서버 액션 `startSsoLoginAction`(`lib/integrations/actions.ts`) → Supabase가 돌려준 학교 로그인 주소로 이동 → 로그인 후 `/auth/confirm?code=...`(기존 경로)이 세션으로 바꾸고 `next`로 보낸다.

**공식 문서 확인 필요** (Supabase Auth 문서, 학교 IdP 문서):

- 학교가 **SAML 2.0**이면: Supabase의 SAML SSO 공급자 등록 절차(Supabase CLI 또는 관리 화면, 유료 요금제 여부), 학교 IdP 메타데이터 주소, 우리 쪽 ACS 주소·Entity ID를 학교에 전달하는 방법, 속성 매핑(학번·이름·메일).
- 학교가 **OIDC**이면: Supabase가 그 학교 IdP를 직접 받을 수 있는지(지원 공급자·사용자 지정 OIDC 지원 여부)를 먼저 확인한다. 직접 받을 수 없으면 `signInWithSSO` 대신 다른 방법이 필요하므로 이 문서와 `lib/integrations/sso.ts`를 고친다.
- 등록이 끝나면 Supabase가 공급자 id를 준다 → `SSO_PROVIDER_ID`. 학교 메일 도메인으로 고르게 등록했다면 `SSO_DOMAIN`.

### 계정 연결

- SSO로 처음 로그인하면 Supabase가 `auth.users`를 만들고, 기존 트리거가 `users` 행을 만든다(역할: 졸업생). 그 뒤 가입 흐름(`/signup`)에서 학번·생년월일로 명단과 맞추는 본인 확인을 한 번 거친다 (로그인 화면 안내 문구).
- 학교가 학번 속성을 보내 준다면 본인 확인을 건너뛰게 바꿀 수 있다. 속성 이름과 신뢰 수준을 확인한 뒤 따로 정한다 (지금은 하지 않음).
- 상담사·관리자 계정은 SSO로 만들지 않는다. 관리자가 역할을 바꾸는 기존 절차 그대로 (임의 판단).

### 켜는 방법

1. 위 절차로 Supabase에 공급자를 등록한다.
2. 환경변수: `SSO_PROVIDER_ID` 또는 `SSO_DOMAIN` (둘 다 있으면 공급자 id), `APP_URL`(콜백 주소의 기준).
3. Supabase Auth의 허용 리디렉션 주소에 `<APP_URL>/auth/confirm`이 있는지 확인한다.
4. 시스템 화면에서 기능 스위치 `sso_login`을 켠다. 로그인 화면에 "학교 통합로그인으로 로그인" 버튼이 나온다.

- 버튼은 환경변수와 스위치가 **모두** 있을 때만 보인다. 로그인 전이라 세션이 없으므로 서버가 service role로 스위치만 읽는다 (새 함수를 anon에게 열지 않음).
- 실패하면 `/login?error=sso`로 돌아와 "이메일로 로그인해 주세요" 안내를 보여 준다. 이메일 로그인은 언제나 남겨 둔다.

## 2. 학사 명단 자동 반영

### 구조

```
sync_academic_roster (예약 작업, 등록 전)
  └ syncAcademicRoster (lib/integrations/academic/sync.ts)
      1. integration_switches → academic_roster_sync 꺼져 있으면 끝
      2. source.pull()        ← AcademicRosterSource (수신 방식마다 구현)
      3. import_roster_rows    ← 명단 업로드와 같은 DB 함수 (학번으로 덮어써 멱등)
      4. source.ack()         ← 다시 읽지 않게 처리 결과 알림
```

- 인터페이스: `lib/integrations/academic/types.ts`의 `AcademicRosterSource` (`pull`, `ack`).
- 예시 구현: CSV 파일 폴더 감시 `lib/integrations/academic/csv-folder.ts`.
  - `<폴더>/inbox/*.csv` → 반영 후 `<폴더>/done/`, 통째로 못 쓰는 파일은 `<폴더>/failed/`. 각각 옆에 `<파일>.result.json`(넣은 수·고친 수·오류 줄 번호와 코드. 학번·이름은 남기지 않음).
  - 머리글은 관리자 명단 업로드와 같다: 학번·이름·생년월일·학과·학위·졸업일·이메일.
  - 마지막 수정 뒤 60초가 지난 파일만 읽는다(쓰는 중인 파일 보호). 한 번에 10개까지. 둘 다 임의 값.
- 졸업 예정자도 같은 명단으로 넣는다(졸업일이 미래). 재학생 구분(X3)은 쓰지 않는다.
- 서버리스(Vercel)에는 남는 폴더가 없다. 폴더 방식은 학교 안 서버나 공유 저장소를 붙인 곳에서 작업을 돌릴 때 쓴다. 학사 시스템이 API를 준다면 같은 인터페이스로 API 구현을 더한다 (**공식 명세 확인 필요**: 인증, 졸업 예정·졸업 구분 값, 변경분만 주는지).

### 켜는 방법

1. 환경변수: `ACADEMIC_ROSTER_SOURCE=csv_folder`, `ACADEMIC_ROSTER_DIR=<폴더>`.
2. 예약 작업 `sync_academic_roster`를 등록한다 (PR 설명의 등록 표. 공용 파일이라 따로).
3. 시스템 화면에서 기능 스위치 `academic_roster_sync`를 켠다. 결과는 예약 작업 이력과 `/staff/integrations`에서 본다.

명단 업로드 화면(시스템 → 명단)은 그대로 쓸 수 있다. 같은 학번은 나중에 들어온 값으로 덮어쓴다.
