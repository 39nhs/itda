# 카카오 알림톡 연동 (확장 X2)

설계서 기능 표 "카카오 알림톡": 오픈·결과·대기 승격 알림을 메일보다 빠르게 전달한다. 알림 정책: 같은 이벤트를 알림톡으로도 보내고, 야간 발송 금지·하루 최대 3건은 메일과 같다.

지금 저장소에는 **우리 쪽 자리만** 있다. 발송 업체와 그 API 명세를 확인하지 않았으므로 실제 요청 코드는 없다.

## 선행 조건 (계획서 "확장 에픽과 외부 선행 조건")

| 순서 | 할 일                                            | 누가                       | 결과물                               |
| ---- | ------------------------------------------------ | -------------------------- | ------------------------------------ |
| 1    | 카카오 비즈니스 채널 개설 (학교 공식 채널)       | 진로취업지원팀             | 채널                                 |
| 2    | 알림톡 발송 업체(카카오 공식 딜러사) 선정과 계약 | 진로취업지원팀·정보화 부서 | 업체 계정, API 키                    |
| 3    | 발신 프로필 등록 (업체 화면에서 채널 연결)       | 업체 계정 담당             | 발신 프로필 키                       |
| 4    | 템플릿 심사 신청 (아래 초안 5종)                 | 개발 담당                  | 템플릿 코드 5개                      |
| 5    | 업체 API 공식 문서 확인 후 어댑터 채우기         | 개발 담당                  | `createProviderAlimtalkAdapter` 구현 |

심사·계약 기간은 업체마다 다르다. 끝날 때까지는 메일과 앱 안 알림함으로 운영한다 (계획서 위험 표).

## 구조

```
send_due_notifications (lib/jobs/run.ts)
  └ dispatchDueNotifications (lib/notify/dispatch.ts)
      1. claim_due_notifications  ← 동의·연락 중단·야간 금지·하루 한도 판정 (그대로, 채널과 무관)
      2. 채널 라우터 prepare       ← alimtalk_dispatch_context(RPC): 스위치 + 졸업생 알림 채널·휴대전화
      3. 채널 라우터 deliver       ← selectChannel → 알림톡 어댑터, 실패하면 같은 알림을 메일로
      4. record_notification_result + record_delivery_channel(알림톡을 시도한 건만)
```

- 파일: `lib/notify/channels/` (types, select, alimtalk, alimtalk-templates, router). `dispatch.ts`에는 라우터를 거치는 줄만 더했다.
- `notifications.channel` 칸은 `email` 그대로 둔다. 야간 금지·하루 한도·메일 발송 큐가 이 칸으로 행을 세기 때문에, 알림톡으로 나간 건도 같은 한도에 들어간다. 실제로 나간 채널은 `notifications.delivered_channel`, 메일로 대체한 이유는 `delivery_note`(예: `alimtalk_failed:timeout`)에 남는다.
- 알림톡 설정(환경변수)이 없으면 라우터는 DB를 더 부르지 않고 모두 메일로 보낸다. 지금까지와 똑같다.

### 알림톡으로 보내는 조건 (`lib/notify/channels/select.ts`)

하나라도 아니면 메일로 보낸다.

1. 받는 사람이 졸업생 (상담사·관리자 알림은 메일)
2. 기능 스위치 `kakao_alimtalk` 켜짐 (시스템 화면 → 기능 스위치)
3. 환경변수로 어댑터가 만들어짐
4. 졸업생이 설정 화면 "알림 받는 방법"에서 카카오 알림톡을 고름 (`graduates.contact_prefs.notify_channel`)
5. 휴대전화가 국내 휴대전화 모양 (`graduates.phone`, 암호문이 있으면 풀어서)
6. 알림 종류에 템플릿 코드가 있음 (매핑 표)

### 졸업생 설정 화면

`/settings`의 "알림 받는 방법": 메일 / 카카오 알림톡.

- 스위치가 꺼져 있으면 알림톡 선택지는 "준비 중" 표시와 함께 고를 수 없다.
- 스위치가 켜져 있어도 휴대전화가 없으면 고를 수 없고 번호를 넣으라고 안내한다.
- 저장은 RPC `set_notify_channel` (스위치·번호를 DB에서 다시 확인, 같은 값이면 그대로).
- 가입·체크인의 "연락 선호 채널"(메일·전화, `contact_prefs.channel`)은 상담사가 연락할 방법이라 따로 둔다 (임의 판단).
- 스위치를 다시 끄면 알림톡을 고른 사람도 메일로 받는다 (발송 때 스위치를 확인).

## 템플릿 매핑 표 (`lib/notify/channels/alimtalk-templates.ts`)

| 알림 종류 (notifications.type) | 이벤트         | 템플릿 코드  | 버튼 링크      |
| ------------------------------ | -------------- | ------------ | -------------- |
| apply_open_soon                | 신청 오픈 예고 | 심사 후 채움 | /programs/{id} |
| application_result             | 신청 결과      | 심사 후 채움 | /applications  |
| waitlist_promoted              | 대기 승격      | 심사 후 채움 | /applications  |
| selection_result               | 선발 결과      | 심사 후 채움 | /applications  |
| confirm_due_soon               | 확정 마감 임박 | 심사 후 채움 | /applications  |

- 다섯 종류는 설계서 "오픈·결과·대기 승격"에 맞춰 임의로 골랐다. 표에 없는 종류는 언제나 메일이다.
- 심사용 본문 초안은 `messages/ko/ext-integrations.json`의 `graduate.integrations.alimtalk.drafts.*`. 관리자 화면 `/staff/integrations`에도 보인다. 심사에서 문구가 바뀌면 초안을 같게 고친다 (알림톡은 심사 받은 문구와 글자까지 같아야 한다고 알려져 있다. 공식 기준 확인 필요).
- `{name}` 같은 자리 표기는 우리 쪽 표기다. 카카오·업체의 변수 표기로 바꾸는 일은 업체 어댑터가 한다 (공식 명세 확인 필요).
- 템플릿 코드가 비어 있으면 실제 업체로는 보내지 않는다. 가짜 어댑터만 `fake:<종류>` 코드로 보낸다 (로컬 시연용).

## 켜는 방법

1. 선행 조건 1~4를 끝낸다.
2. `createProviderAlimtalkAdapter`(`lib/notify/channels/alimtalk.ts`)를 업체 공식 문서대로 채운다. **공식 명세 확인 필요**:
   - 요청 주소, 인증 방식, 요청 본문(발신 프로필 키·템플릿 코드·변수·버튼), 응답 형식
   - "다시 보내도 소용없는 실패"(번호 없음, 카카오톡 미사용 등)를 구분하는 응답 코드 → `permanent: true`
   - 중복 발송 막기 키를 업체가 받는지 (`idempotencyKey` = `alimtalk:<알림 id>:<재시도 회차>`)
   - 업체의 문자(SMS) 대체 발송은 쓰지 않는다. 대체는 우리 메일로 한다 (임의 판단)
3. 매핑 표의 `templateCode`에 심사 받은 코드를 채운다.
4. 환경변수 (서버 전용, `.env.example`에 이름만):

   | 이름                    | 값                                                                          |
   | ----------------------- | --------------------------------------------------------------------------- |
   | ALIMTALK_PROVIDER       | `fake` 또는 업체 이름. 비우면 꺼짐                                          |
   | ALIMTALK_API_KEY        | 업체 API 키                                                                 |
   | ALIMTALK_SENDER_KEY     | 발신 프로필 키                                                              |
   | ALIMTALK_TEST_RECIPIENT | production이 아닌 환경에서 받을 팀 휴대전화. 비우면 보내지 않고 메일로 대체 |

5. 시스템 화면에서 기능 스위치 `kakao_alimtalk`를 켠다. `/staff/integrations`에서 상태를 확인한다.

로컬 시연: `ALIMTALK_PROVIDER=fake`, `ALIMTALK_TEST_RECIPIENT=<팀 번호>`. 가짜 어댑터는 보내지 않고 성공으로 기록만 한다. production에서는 가짜 어댑터를 쓰지 않는다.

## 끄는 방법

기능 스위치 `kakao_alimtalk`를 끄면 다음 발송 회차부터 모두 메일로 보낸다. 졸업생의 선택(`notify_channel`)은 그대로 남아, 다시 켜면 이어서 쓴다.

## 비용

설계서 비용 표: 시범 약 2,000건, 전교 약 10,000건, 건당 요금. 실제 단가는 업체 계약에서 확인한다.
