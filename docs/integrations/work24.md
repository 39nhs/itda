# 고용24 채용정보 연동 (확장 X10)

설계서 기능 표 "외부 채용·정책 연계": 고용24 채용정보, 국민취업지원제도 안내 연결. 경쟁 서비스 표: 공고와 제도를 연결만 하고 신청은 고용24로 보낸다. 계획서 선행 조건: 공공 API 이용 신청.

지금 저장소에는 **우리 쪽 자리만** 있다. 고용24 Open API의 공식 명세를 확인하지 않았으므로 실제 요청 코드는 없다.

## 선행 조건

| 순서 | 할 일                                                        | 누가           |
| ---- | ------------------------------------------------------------ | -------------- |
| 1    | 고용24(또는 공공데이터포털)에서 채용정보 Open API 이용 신청  | 진로취업지원팀 |
| 2    | 인증키 발급, 이용 조건(호출 한도·출처 표시·재배포 조건) 확인 | 개발 담당      |
| 3    | 공식 명세 확인 후 수집기 채우기                              | 개발 담당      |

## 구조

```
collect_work24_postings (예약 작업, 등록 전)
  └ collectWork24Postings (lib/integrations/work24/collect.ts)
      1. integration_switches → work24_jobs 꺼져 있으면 끝
      2. source.fetchPostings   ← JobPostingSource (가짜 / API 자리)
      3. normalizePosting       ← 우리 쪽 모양 → job_postings 행
      4. dedupeBySourceUrl      ← 같은 회차 중복 제거
      5. upsert_external_job_postings (RPC, 서버 전용) ← source_url로 중복 판정
```

- `ExternalJobPosting`(`lib/integrations/work24/types.ts`)은 **우리 쪽 모양**이다. API 응답 모양이 아니다. 실제 수집기는 응답 한 건을 이 모양으로 바꾸는 일만 한다.
- 정규화(`normalize.ts`, 임의 규칙):
  - 지역: 원문 앞의 시·도로 대구·경북 / 수도권(서울·경기·인천) / 기타 지역, 재택·원격은 온라인
  - 마감: `YYYY-MM-DD`·`YYYY.MM.DD`·`YYYYMMDD` → 그날 23:59:59 한국 시간(UTC로 저장). "채용시까지"·"상시"는 마감 없음. 그 밖의 모양은 버린다
  - 직무: 키워드 표로 직무 대분류 코드(12개) 고르기
  - 주소: 앞뒤 공백, `#` 뒤 조각을 지우고 호스트를 소문자로
- 중복 판정과 넣기(`upsert_external_job_postings`, 마이그레이션 20261218006000):
  - 같은 주소가 없으면 넣는다 (`job_postings.source = 'work24'`, `collected_at`)
  - 같은 주소의 수집 공고가 있으면 바뀐 칸만 고친다. 같으면 그대로 (여러 번 돌려도 결과가 같다)
  - 관리자가 직접 넣은 같은 주소의 공고는 덮어쓰지 않는다 (관리자 입력 우선. 임의 판단)
  - 칸 검사는 관리자 공고 입력(`upsert_job_posting`)과 같은 기준. 틀린 행은 번호와 코드로 돌려준다
- 수집한 공고는 기존 추천(`refresh_recommendations`)이 다른 공고와 똑같이 쓴다.

## 국민취업지원제도 안내

정부 지원 제도는 고용24에서 가져오지 않는다. 외부 지원사업(X8, `policies` 테이블)에 관리자가 넣은 제도를 그대로 쓴다. 설계서: 자격 요건·금액·기간은 해마다 바뀌므로 관리자가 분기마다 공고를 보고 갱신한다. `/staff/integrations`에는 외부 지원사업 관리 화면 링크만 둔다.

## 켜는 방법

1. `createWork24ApiSource`(`lib/integrations/work24/sources.ts`)를 공식 명세대로 채운다. **공식 명세 확인 필요**:
   - 요청 주소, 인증키 전달 방법, 인자(지역·직종·건수·쪽 번호·기간), 응답 형식(XML·JSON)과 필드 이름
   - 공고 원문 주소(중복 판정 기준)를 응답에서 얻는 방법
   - 하루 호출 한도 → 예약 시각·한 번에 가져올 건수(`WORK24_FETCH_LIMIT`, 지금 200, 임의 값)
   - 출처 표시 의무가 있으면 공고 카드에 표시를 더한다
2. 환경변수: `WORK24_SOURCE=api`, `WORK24_API_KEY=<인증키>` (서버 전용). 로컬 시연은 `WORK24_SOURCE=fake` (가상 공고 3건, production에서는 쓰지 않음).
3. 예약 작업 `collect_work24_postings`를 등록한다 (PR 설명의 등록 표).
4. 시스템 화면에서 기능 스위치 `work24_jobs`를 켠다. 결과는 예약 작업 이력과 `/staff/integrations`에서 본다.

## 남은 결정

- 마감이 지난 수집 공고 정리(삭제 또는 숨김) 주기
- 지역·직종 필터를 API 인자로 줄지(대구·경북만 등), 수집 후 거를지
