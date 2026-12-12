# 컬럼 암호화 (X1)

설계서 "보안 기능 > 암호화": 전송은 HTTPS, 저장은 DB 기본 디스크 암호화, **연락처와 상담 메모는 컬럼 단위로 한 번 더 암호화** (실서비스 전).
DB는 `supabase/migrations/20261217007000_preprod_security.sql`, 테스트는 `tests/db/preprod-security.test.ts`.

## 무엇을, 무엇으로

| 평문 컬럼                  | 암호문 컬럼                    | 쓰는 곳                                                                    |
| -------------------------- | ------------------------------ | -------------------------------------------------------------------------- |
| `graduates.phone`          | `graduates.phone_enc`          | 가입·설정(졸업생이 직접 update), `reveal_graduate_contact`, 내보내기, 파기 |
| `counseling_sessions.note` | `counseling_sessions.note_enc` | `save_counseling_note`, 상담 기록 화면, AI 요약(가명화 뒤), 파기           |

- 알고리즘: pgcrypto `pgp_sym_encrypt(평문, 키, 'cipher-algo=aes256, compress-algo=0')`. 압축을 끈 것은 압축 길이로 내용이 드러나지 않게 하려는 것이다.
  같은 평문도 매번 다른 암호문이 나오므로 암호문으로 검색·정렬할 수 없다(지금 연락처·메모로 검색하는 화면은 없다).
- 키: **Supabase Vault** 비밀 `column_encryption_key`(이름은 settings `security.column_encryption.vault_secret_name`, 32자 이상). 짧으면 키가 없는 것으로 본다.
- 스위치: 기능 스위치 `column_encryption` (기본 꺼짐 — 데모). 켜져 있고 키가 있을 때만 암호화한다(`pii_encryption_active()`).

### 키를 Vault에 둔 이유 (서버 환경변수와 비교)

|                      | Vault (고른 것)                                                                  | 서버 환경변수                                                                 |
| -------------------- | -------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| 기존 RPC·화면        | DB 함수 안에서 풀 수 있어 `reveal_graduate_contact` 같은 RPC를 그대로 둘 수 있다 | 모든 읽기를 서버(Node)로 옮겨야 한다. 사용자 세션 RPC가 평문을 돌려줄 수 없다 |
| 트리거로 쓰기 맞추기 | 된다                                                                             | 안 된다(키를 DB가 모름). 쓰는 곳마다 서버에서 암호화해야 한다                 |
| 키가 새는 경로       | DB 소유자 권한·Vault 권한이 있어야 읽음. 백업(pg_dump)에는 Vault 암호문만 남는다 | Vercel 환경변수 열람 권한이 있는 사람. DB 백업만으로는 풀 수 없다             |
| 남는 위험            | DB 소유자(postgres) 권한을 가진 사람은 키와 암호문을 함께 볼 수 있다             | 앱 서버가 털리면 키와 service role 키가 함께 나간다                           |

이 암호화가 막는 것은 "백업 파일·덤프·로그·DB 읽기 전용 접근으로 연락처와 메모가 그대로 보이는 것"이다. DB 소유자 권한 탈취까지 막지는 않는다.

## 함수

| 함수                                              | 권한                           | 하는 일                                                                                   |
| ------------------------------------------------- | ------------------------------ | ----------------------------------------------------------------------------------------- |
| `pii_key()`                                       | 소유자만 (service_role도 막음) | Vault에서 키 읽기. 키가 DB 밖으로 나가지 않는다                                           |
| `pii_encrypt(text)` / `pii_decrypt(bytea)`        | 소유자만                       | 암호화·복호화. 키 없음 `encryption_key_missing`, 틀린 키 `decrypt_failed`                 |
| `pii_read(enc, plain)`                            | 소유자만                       | 2단계 RPC용 읽기: 암호문이 있으면 풀고, 못 풀거나 없으면 평문                             |
| `graduate_phone_of(id)`, `counseling_note_of(id)` | 소유자만                       | 2단계에서 RPC가 평문 컬럼 대신 부를 읽기 함수 (권한 확인은 부르는 RPC가 한다)             |
| 트리거 `*_enc_sync`                               | –                              | 평문이 바뀌면 암호문을 맞춘다. null이 되면(파기·탈퇴) 암호문도 지운다. 꺼져 있으면 비운다 |
| `encrypt_backfill(target, batch)`                 | service_role                   | 이관. 평문만 있는 행을 묶음씩 암호화. 멱등. `job_runs`(encrypt_backfill)에 기록           |
| `encryption_status(verify)`                       | 관리자, service_role           | 행 수만: plain, encrypted, pending, (verify면) mismatched                                 |

이관이 암호문만 채울 때는 `updated_at`을 바꾸지 않는다(트리거 `*_zz_enc_keep_updated_at`).

## 전환 순서 ("추가 → 배포 → 정리")

컬럼 삭제는 CLAUDE.md 규칙대로 두 번의 배포로 나눈다. 이 PR은 **1단계**까지다.

### 1단계 — 추가 (이 PR, 화면 변화 없음)

1. 마이그레이션 `20261217007000` 배포. 암호문 컬럼·함수·트리거가 생기지만 스위치가 꺼져 있어 아무것도 바뀌지 않는다.
2. staging에서 키를 만든다 (값은 저장소·채팅·이슈에 적지 않는다. 비밀번호 관리자에 따로 보관):
   ```sql
   -- SQL Editor (staging). 키는 32자 이상 무작위: openssl rand -base64 48
   select vault.create_secret('<무작위 키>', 'column_encryption_key', '연락처·상담 메모 컬럼 암호화 키');
   ```
3. 시스템 메뉴 > 기능 스위치에서 `column_encryption` 켜기. 이때부터 새로 쓰는 연락처·메모는 암호문도 함께 저장된다.
4. 이관: `SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… node scripts/encrypt-backfill.mjs --verify`
   - `pending 0`, `mismatched 0`이 나와야 끝. 중간에 멈추면 다시 돌리면 된다.
5. staging에서 화면 확인: 연락처 전체 보기, 상담 기록 저장·열기, 내보내기, 탈퇴(암호문도 지워지는지 `encryption_status`).
6. production에서 2~5를 반복한다(키는 환경마다 따로 만든다).

### 2단계 — 읽기 전환 (다음 PR, 마이그레이션 1개)

평문 컬럼을 읽는 RPC를 모두 `graduate_phone_of()` / `counseling_note_of()`(또는 `pii_read`)로 바꾼다. 평문은 그대로 두어 되돌릴 수 있게 한다.

- 바꿀 곳 찾기: `grep -rn "phone\|note" supabase/migrations lib/data lib/staff-core lib/onboarding app`.
  예: `reveal_graduate_contact`, 상담 기록 조회 RPC, 내보내기 RPC, AI 요약 입력(`lib/staff-core/counseling.ts`),
  테이블을 직접 select하는 곳(`lib/data/onboarding.ts`, `lib/data/staff-core.ts` 등)은 RPC로 옮긴다.
- 쓰기는 트리거가 맡으므로 바꾸지 않는다.
- 배포 뒤 1주일 동안 `encryption_status(true)`의 `mismatched`가 0인지 매일 본다.

### 3단계 — 정리 (그다음 PR)

1. 평문 쓰기를 암호문 쓰기로 바꾼다: 트리거를 "평문이 들어오면 암호화해서 `*_enc`에 넣고 평문 칸은 null"로 바꾼다
   (졸업생의 직접 update는 그대로 두되 평문이 남지 않게).
2. 기존 평문을 지운다: `update graduates set phone = null where phone_enc is not null` (같은 방식으로 상담 메모). 지우기 전에 백업을 확인한다(docs/backup-restore.md).
3. 다음 배포에서 평문 컬럼을 삭제한다(`alter table … drop column phone`). 이때 `pii_read`의 평문 대체 경로도 없앤다.
4. `phone` 컬럼 단위 권한(`grant update (phone, …)`)은 암호문 쓰기 RPC(예: `update_my_phone`)로 바꾼다.

## 키 교체

- **평문이 남아 있는 동안(1·2단계)**: 새 키로 바꾸고 암호문을 다시 만든다.
  ```sql
  select vault.update_secret((select id from vault.secrets where name = 'column_encryption_key'), '<새 키>');
  update public.graduates set phone_enc = null where phone_enc is not null;
  update public.counseling_sessions set note_enc = null where note_enc is not null;
  ```
  그다음 `node scripts/encrypt-backfill.mjs --verify`. 그 사이 읽기는 평문으로 돌아가므로 화면이 깨지지 않는다.
- **3단계 뒤(평문 없음)**: 옛 키로 풀고 새 키로 다시 암호화하는 함수가 필요하다. 3단계 PR에서 `pii_rotate(old_secret_name)`을 함께 만든다.
- 키가 샐 때(사고 대응): 위 절차로 바로 교체하고, 감사 로그로 범위를 확인한다(설계서 "사고 대응").

## 끄기·되돌리기

- 스위치 `column_encryption`을 끄면 새로 쓰는 값의 암호문은 비워진다(오래된 암호문이 남지 않게). 평문은 그대로라 화면은 영향이 없다.
- 1단계 전체를 되돌리려면 스위치를 끄고 `update … set phone_enc = null`. 컬럼 삭제는 고치는 마이그레이션을 새로 낸다.

## 확인 못 한 것 (실제 Supabase에서)

- `vault.decrypted_secrets`를 마이그레이션 소유자(postgres) 권한의 security definer 함수가 읽을 수 있는지 (로컬 테스트는 가짜 vault 스키마).
- `pgp_sym_encrypt`/`pgp_sym_decrypt`가 `extensions` 스키마에 있는지 (Supabase 기본값).
- 이관 묶음 500행의 실행 시간 (Supabase 문 시간 제한 안인지).
