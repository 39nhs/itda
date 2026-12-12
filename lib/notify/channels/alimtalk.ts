/**
 * 카카오 알림톡 어댑터 (확장 X2).
 *
 * 우리 쪽 인터페이스(AlimtalkAdapter)와 가짜 구현만 있다. 실제 발송 업체(공식 딜러사)와 그 API 명세는 아직 정하지 않았다.
 * 실제 요청 코드는 업체를 고르고 공식 문서를 확인한 뒤 createProviderAlimtalkAdapter에 채운다 (docs/integrations/alimtalk.md).
 *
 * 환경변수 (없으면 꺼짐, .env.example에 이름만):
 *   ALIMTALK_PROVIDER        fake | 업체 이름. 비우면 알림톡을 쓰지 않는다 (모두 메일)
 *   ALIMTALK_API_KEY         업체 API 키 (서버 전용)
 *   ALIMTALK_SENDER_KEY      발신 프로필 키 (카카오 비즈니스 채널 발신 프로필 등록 후 받음)
 *   ALIMTALK_TEST_RECIPIENT  production이 아닌 환경에서 실제 받는 사람 대신 보낼 팀 휴대전화. 비우면 보내지 않는다
 *
 * Resend 발송기(../resend.ts)와 같은 규칙: 예외를 던지지 않고 SendResult를 돌려준다.
 */
import type { SendResult } from "../resend";

export interface AlimtalkMessage {
  /** 받는 사람 휴대전화 (숫자만, 예: 01012345678) */
  to: string;
  /** 심사를 통과한 템플릿 코드 */
  templateCode: string;
  /** 템플릿 자리에 넣을 값 (우리 쪽 이름. 업체 API의 변수 표기로 바꾸는 일은 어댑터가 한다) */
  variables: Record<string, string>;
  /** 변수를 채운 본문 (심사 받은 문구와 글자까지 같아야 한다) */
  text: string;
  /** 버튼 링크 (템플릿에 버튼이 있을 때) */
  linkUrl: string | null;
  /** 같은 알림을 두 번 보내지 않게 하는 키 (알림 id + 재시도 회차) */
  idempotencyKey: string;
}

export interface AlimtalkAdapter {
  /** fake | 업체 이름 */
  readonly provider: string;
  send(message: AlimtalkMessage): Promise<SendResult>;
}

export interface AlimtalkConfig {
  provider: string;
  apiKey: string | null;
  senderKey: string | null;
  appEnv: string;
  testRecipient: string | null;
}

export function alimtalkConfigFromEnv(
  env: Record<string, string | undefined> = process.env,
): AlimtalkConfig | null {
  const provider = env.ALIMTALK_PROVIDER?.trim().toLowerCase();
  if (!provider) return null;
  return {
    provider,
    apiKey: env.ALIMTALK_API_KEY?.trim() || null,
    senderKey: env.ALIMTALK_SENDER_KEY?.trim() || null,
    appEnv: env.APP_ENV?.trim() || "local",
    testRecipient: env.ALIMTALK_TEST_RECIPIENT?.trim() || null,
  };
}

/** 휴대전화 → 숫자만. 국내 휴대전화 모양(01X + 7~8자리)이 아니면 null */
export function normalizePhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let digits = raw.replace(/[^0-9]/g, "");
  if (digits.startsWith("82") && digits.length >= 11)
    digits = `0${digits.slice(2)}`;
  return /^01[016789][0-9]{7,8}$/.test(digits) ? digits : null;
}

/** 가짜 어댑터: 보낸 메시지를 기억만 한다. 결과를 차례로 정해 둘 수 있다 (테스트·로컬 시연용) */
export function createFakeAlimtalkAdapter(
  results: SendResult[] = [],
): AlimtalkAdapter & {
  sent: AlimtalkMessage[];
} {
  const queue = [...results];
  const sent: AlimtalkMessage[] = [];
  return {
    provider: "fake",
    sent,
    async send(message) {
      sent.push(message);
      return (
        queue.shift() ?? {
          status: "sent",
          providerId: `fake-alimtalk-${sent.length}`,
        }
      );
    },
  };
}

/**
 * 실제 업체 어댑터 자리.
 * TODO(공식 명세 확인 필요): 업체(공식 딜러사)를 고른 뒤 그 업체의 알림톡 발송 API 문서를 보고 채운다.
 *   - 요청 주소·인증 방식·본문 모양(발신 프로필 키, 템플릿 코드, 변수, 버튼)
 *   - 응답의 성공·실패 코드 중 "다시 보내도 소용없는 실패"(번호 없음, 카카오톡 미사용 등) → permanent: true
 *   - 업체가 제공하는 문자(SMS) 대체 발송은 쓰지 않는다 (대체는 우리 메일로 한다. 임의 판단)
 * 채우기 전에는 보내지 않고 실패(not_implemented)를 돌려줘, 발송기가 메일로 대체한다.
 */
export function createProviderAlimtalkAdapter(
  config: AlimtalkConfig,
): AlimtalkAdapter {
  return {
    provider: config.provider,
    async send() {
      return { status: "failed", reason: "not_implemented", permanent: false };
    },
  };
}

/**
 * 환경 설정 → 어댑터. 받는 사람을 바꾸는 규칙(테스트 환경은 팀 번호로만)은 여기서 감싼다.
 * - 설정 없음 → null (알림톡을 쓰지 않음)
 * - fake → production에서는 쓰지 않는다(null)
 * - 업체 이름 → API 키와 발신 프로필 키가 둘 다 있어야 한다
 */
export function alimtalkAdapterFromConfig(
  config: AlimtalkConfig | null,
): AlimtalkAdapter | null {
  if (!config) return null;
  let inner: AlimtalkAdapter;
  if (config.provider === "fake") {
    if (config.appEnv === "production") return null;
    inner = createFakeAlimtalkAdapter();
  } else {
    if (!config.apiKey || !config.senderKey) return null;
    inner = createProviderAlimtalkAdapter(config);
  }
  if (config.appEnv === "production") return inner;
  const test = normalizePhone(config.testRecipient);
  return {
    provider: inner.provider,
    async send(message) {
      if (!test) return { status: "skipped", reason: "no_test_recipient" };
      return inner.send({ ...message, to: test });
    },
  };
}

export function alimtalkAdapterFromEnv(
  env: Record<string, string | undefined> = process.env,
): AlimtalkAdapter | null {
  return alimtalkAdapterFromConfig(alimtalkConfigFromEnv(env));
}
