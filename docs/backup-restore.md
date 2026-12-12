# 백업과 복구 (X1)

설계서 "시스템 유지보수 기능 > 백업과 복구": 일일 백업 확인, 특정 시점으로 복구하는 절차 문서, 분기 1회 복구 리허설 (실서비스 전).
비기능 요구사항 "백업": 일일 백업 + 복구 리허설 분기 1회.

## 백업 종류

| 백업                                      | 언제                      | 보관                           | 만드는 곳                                                | 쓰는 때                                    |
| ----------------------------------------- | ------------------------- | ------------------------------ | -------------------------------------------------------- | ------------------------------------------ |
| Supabase 일일 백업                        | 매일 (Supabase가 자동)    | 요금제에 따름 (Pro 7일)        | Supabase                                                 | 프로젝트 전체를 어제 상태로                |
| Supabase PITR (특정 시점 복구, 추가 기능) | 계속 (WAL)                | 켠 기간 (7·14·28일 중 선택)    | Supabase                                                 | "오늘 14:05 직전으로" 같은 분 단위 복구    |
| 배포 직전 pg_dump (암호화)                | production 배포마다       | GitHub 아티팩트 30일           | `docs/ci/deploy.yml` "4a · production DB 백업 (pg_dump)" | 잘못된 마이그레이션 뒤 일부 표만 되살릴 때 |
| 매일 pg_dump (암호화)                     | 매일 한국 03:00 (임의 값) | GitHub 아티팩트 30일 (임의 값) | `docs/ci/backup.yml`                                     | Supabase 밖 사본, 분기 리허설 재료         |

- PITR을 켜면 Supabase 일일 백업 대신 PITR이 쓰인다. 실서비스 전에 요금과 함께 정한다(운영비 추정). TODO(결정 필요): PITR 기간.
- pg_dump 사본은 실제 개인정보가 들어 있으므로 `BACKUP_PASSPHRASE`로 gpg(AES256) 암호화한 것만 남긴다. 암호는 GitHub 환경 비밀과
  학교 담당자 금고 두 곳에 둔다. 컬럼 암호화(docs/encryption.md)를 켠 뒤에는 연락처·메모가 덤프 안에서도 암호문이다
  (Vault 키는 덤프에 평문으로 들어가지 않으므로 **Vault 키도 따로 보관**해야 복구한 DB에서 풀 수 있다).

## 일일 백업 확인

`docs/ci/backup.yml`이 매일 돈다 (CI가 켜지면 `.github/workflows/`로 옮긴다, docs/ci/README.md).

1. **Supabase 백업 확인**: Management API `GET /v1/projects/{ref}/database/backups`에서 26시간 안에 끝난(`COMPLETED`) 백업이 있는지 본다.
   PITR을 쓰면 `pitr_enabled = true`인지 본다. 없으면 실패 → GitHub 알림 메일(저장소 Watch 설정)을 운영 담당이 받는다.
2. **자체 사본**: deploy.yml과 같은 방식으로 roles·schema·data를 받아 암호화해 아티팩트로 올린다.
3. **사본 점검**: 암호를 풀지 않고 크기만 본다(0바이트·직전 대비 50% 넘게 줄면 실패, 임의 값).

사람이 할 일: 매주 월요일 운영 담당이 Actions의 backup 실행 기록이 7일 모두 초록인지 본다 (주간 점검표 한 줄).

## 특정 시점으로 복구 (PITR)

언제: 잘못된 대량 수정·삭제, 데이터가 상한 사고. **마이그레이션 실수는 고치는 마이그레이션으로 해결한다(되돌리지 않는다).**

1. **멈추기**: 신청이 진행 중이면 기능 스위치·신청 일시 중지로 쓰기를 먼저 막는다(장애 대응 절차). 예약 작업 스위치(`job.*`)도 끈다.
2. **시점 정하기**: 감사 로그(`audit_logs`)·`job_runs`·Vercel 로그로 사고가 시작된 시각을 찾는다. 시각은 UTC로 적고 KST를 함께 적는다.
   복구 시점은 사고 직전 1분 전.
3. **기록**: 사고 기록 문서에 사고 시각, 복구 시점, 결정한 사람, 그 사이 정상 변경(신청·체크인)이 사라지는 범위를 적는다.
   사이에 들어온 정상 신청은 사라지므로 해당 회차 공지 문안을 함께 준비한다.
4. **복구 방법 고르기**
   - 전체 되돌리기: Supabase 대시보드 > Database > Backups > Point in Time > 시점 선택 > Restore.
     프로젝트가 몇 분~수십 분 멈춘다. 끝나면 같은 주소·같은 키로 돌아온다.
   - 일부 표만 되살리기(권장, 피해가 좁을 때): 새 Supabase 프로젝트(복구용)에 같은 시점으로 복구하거나 pg_dump 사본을 풀고,
     필요한 행만 `copy`로 꺼내 운영 DB에 넣는다. 운영은 멈추지 않는다.
5. **확인**: 아래 "복구 뒤 확인" 목록.
6. **다시 열기**: 스위치를 켜고, 영향받은 사용자 공지, 사고 기록 마무리. 개인정보가 관련되면 설계서 "사고 대응"대로 학교 개인정보 보호 책임자에게 보고한다.

### pg_dump 사본으로 복구 (Supabase 문서의 복구 명령)

```bash
# 1) 아티팩트 내려받기 (Actions > backup 또는 Deploy 실행 > db-backup-*.tgz.gpg)
gpg --batch --pinentry-mode loopback --passphrase "$BACKUP_PASSPHRASE" -d backup-<sha>.tgz.gpg | tar -xz -C ./restore
# 2) 빈 Supabase 프로젝트(복구용)의 연결 문자열로 (운영 DB에 바로 하지 않는다)
psql --single-transaction --variable ON_ERROR_STOP=1 \
  --file restore/roles.sql --file restore/schema.sql \
  --command 'SET session_replication_role = replica' \
  --file restore/data.sql --dbname "$RESTORE_DB_URL"
# 3) Vault 키를 복구용 프로젝트에 다시 넣는다 (컬럼 암호화를 켠 경우)
```

복호화한 파일은 작업이 끝나면 `shred -u`로 지운다. 개인 PC에 남기지 않는다.

### 복구 뒤 확인

- [ ] `select count(*)` — graduates, applications, checkins, counseling_sessions가 사고 전 기록(전날 월간 보고·통계 화면)과 비슷한가
- [ ] 진행 중인 프로그램의 확정 수가 정원을 넘지 않는가 (`program_stats`)
- [ ] `select public.encryption_status(true)` — 컬럼 암호화를 켰다면 mismatched 0
- [ ] 감사 로그가 이어지는가 (복구 시점 뒤 기록은 사라지는 게 정상. 사고 기록에 적는다)
- [ ] 예약 작업(`job_runs`) 다시 켠 뒤 다음 실행이 성공하는가
- [ ] 스모크 테스트 (`pnpm test:smoke`, PLAYWRIGHT_BASE_URL=운영 주소)

## 분기 1회 복구 리허설 체크리스트

분기 첫 달 둘째 주(신청 오픈과 겹치지 않는 주, 임의 값), 담당 2명(진행 1명, 기록 1명). 운영 DB는 건드리지 않는다.
권한 점검(분기 첫날 알림 `access_review_due`)과 같은 주에 묶어 한다.

준비

- [ ] 연간 운영 캘린더에 날짜·담당 기록, 신청 오픈 24시간 안이 아님을 확인
- [ ] 복구용 Supabase 프로젝트(무료 또는 일시 Pro) 준비, 끝나면 지울 것을 일정에 적기
- [ ] `BACKUP_PASSPHRASE`와 Vault 키를 금고에서 꺼낼 수 있는지 (두 사람이 각각 확인)

리허설

- [ ] 시작 시각 기록
- [ ] 가장 최근 일일 pg_dump 아티팩트를 내려받아 복호화 (위 명령)
- [ ] 복구용 프로젝트에 복구, Vault 키 넣기
- [ ] "복구 뒤 확인" 목록을 복구용 프로젝트에서 실행
- [ ] (PITR을 쓰면) 복구용 프로젝트로 PITR 복구도 한 번: 대시보드에서 "어제 15:00"으로
- [ ] 복구용 주소로 앱을 띄워(Vercel 미리보기 환경변수만 바꿔) 로그인·체크인·신청 화면이 열리는지
- [ ] 끝난 시각 기록 → **복구 소요 시간**(목표 2시간 이내, 임의 값)과 **잃는 데이터 범위**(일일 사본이면 최대 24시간) 기록

마무리

- [ ] 복호화한 파일 `shred -u`, 복구용 프로젝트 삭제
- [ ] 리허설 기록(날짜, 담당, 소요 시간, 막힌 곳, 고친 문서)을 시스템 메뉴 변경 내역 또는 팀 문서에 남기기
- [ ] 이 문서에서 틀린 곳을 고치는 PR

## 관련 파일

- `docs/ci/deploy.yml` — 배포 직전 pg_dump(4a)와 아티팩트(30일). 배포 실패 안내도 "DB는 되돌리지 말고 고치는 마이그레이션"
- `docs/ci/backup.yml` — 일일 백업 확인과 자체 사본
- `docs/encryption.md` — 컬럼 암호화 키 보관(복구에 필요)
- `docs/security.md` — 사고 대응 순서
