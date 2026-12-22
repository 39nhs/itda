# 나중에 채울 보안

2026-12-22에 "지금은 기능부터 만들고, 보안은 필요할 때 채운다"로 정했다. 그때 찾기 쉽게 **비어 있는 곳과 채우는 순서**만 적는다.
이미 만든 보안(RLS, 입력 검증, 로그인 잠금, 감사 로그 등)은 끄지 않는다. 자세한 구현은 [security.md](security.md)에 있다.

## 새 코드에도 늘 넣는 것

- 입력은 서버에서 다시 검사한다: 서버 액션은 zod나 모양 검사(`lib/security/validation.ts`), DB 함수는 인자 검사와 `check` 제약.
- SQL은 값을 이어 붙이지 않는다. 화면은 `supabase.rpc`·`from()`으로만 부르고, DB 함수에서 동적 SQL이 꼭 필요하면 사용자 입력은 `using`이나 `%L`로만 넣는다.
- 화면에 HTML을 그대로 넣지 않는다 (`react/no-danger` 린트, 메모의 HTML은 DB에서도 거절).
- 새 테이블은 RLS를 켜고, 새 함수는 `security definer`이면 `search_path`를 비우고 실행 권한을 필요한 역할에만 준다.

## 비어 있는 곳

실제 졸업생 정보를 넣기 전에 1~4번을 모두 채운다.

| 번호 | 빈 곳                                | 지금 상태                                                                   | 채우는 법                                                                                                        | 필요한 것                     |
| ---- | ------------------------------------ | --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ----------------------------- |
| 1    | 가입·로그인 봇 방지 (CAPTCHA)        | 위젯과 서버 검증은 있고 **화면에 붙이지 않음**. 키를 넣어도 작동하지 않는다 | 아래 "봇 방지 붙일 자리" 네 곳 → 배포 → Supabase의 Captcha protection 켜기. 순서를 바꾸면 로그인이 모두 막힌다   | Cloudflare Turnstile 키 2개   |
| 2    | 상담사·관리자 2단계 인증             | 화면과 확인 코드는 있고 기능 스위치 `staff_mfa`가 꺼짐                      | security.md "2단계 인증 켜기"                                                                                    | Supabase TOTP 설정            |
| 3    | 연락처·상담 메모 컬럼 암호화         | 코드는 있고 기능 스위치 `column_encryption`이 꺼짐                          | [encryption.md](encryption.md) 순서대로. 스위치만 켜고 키를 안 넣으면 암호화되지 않는다                          | Supabase Vault 키             |
| 4    | 실제 Supabase 대시보드 설정          | 로컬 설정 파일에만 있음                                                     | security.md "실제 Supabase에서 할 일"                                                                            | Supabase 프로젝트             |
| 5    | DB도 2단계 인증을 확인하기           | 화면만 확인한다. 상담사 토큰으로 DB를 직접 부르면 2단계 인증을 건너뛴다     | 상담사·관리자 RLS 정책과 DB 함수에 `(auth.jwt() ->> 'aal') = 'aal2'` 조건 더하기. `staff_mfa`가 켜졌을 때만 적용 | 2번이 먼저                    |
| 6    | 자동 보안 검사 (비밀 키, 라이브러리) | `docs/ci/security.yml`에 파일만 있고 돌지 않음                              | [ci/README.md](ci/README.md)대로 `.github/workflows`로 옮기기                                                    | GitHub 토큰의 `workflow` 권한 |
| 7    | 오류 알림을 바깥 서비스로 받기       | 오류는 DB(`error_events`)에만 남는다                                        | `SENTRY_DSN` 넣기                                                                                                | Sentry 가입 (선택)            |
| 8    | 백업과 복구 연습                     | 절차 문서만 있음                                                            | [backup-restore.md](backup-restore.md)                                                                           | Supabase 유료 플랜 여부 결정  |

## 봇 방지 붙일 자리

토큰은 한 번만 쓸 수 있다. Supabase Auth로 넘기는 곳에서는 우리 서버가 다시 검증하지 않는다. 코드 예시는 security.md "CAPTCHA 연결"에 있다.

| 화면          | 위젯을 넣을 폼                                                      | 서버에서 고칠 곳                                                                                                  |
| ------------- | ------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| 로그인        | `app/login/login-form.tsx`                                          | `app/login/actions.ts` `loginAction`: `signInWithPasswordGuarded`의 네 번째 인자에 `supabaseCaptchaOptions(form)` |
| 비밀번호 찾기 | `app/login/forgot-form.tsx`                                         | `app/login/actions.ts` `forgotPasswordAction`: `resetPasswordForEmail` 옵션에 더하기                              |
| 가입          | `app/(graduate)/(flow)/signup/identity-flow.tsx` (계정 만들기 단계) | `app/(graduate)/(flow)/signup/actions.ts` `createAccountAction`: `signUp`의 `options`에 더하기                    |
| 본인 확인만   | 같은 파일 (이미 로그인한 사람의 명단 대조)                          | 같은 파일 `registerIdentityAction`: `verifyCaptcha(form, …)`. `createAccountAction`에는 함께 쓰지 않는다          |

토큰 만료나 실패 문구는 `lib/security/preprod-copy.ts`의 `CAPTCHA_COPY`에 한국어만 있다. 졸업생 화면에 붙일 때 `messages/ko`·`messages/en`으로 옮긴다.
