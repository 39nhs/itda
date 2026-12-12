/**
 * X1 실서비스 전 보안 화면 문구 (2단계 인증, CAPTCHA 안내, 권한 점검).
 *
 * messages/ko 영역 파일은 다른 작업에서 쓰는 중이라 여기 상수로 둔다. 상담사·관리자만 보는 화면이다.
 * 문구 파일로 옮길 때 키 이름은 `staff.mfa.*`, `staff.accessReview.*`를 권한다.
 */

export const MFA_COPY = {
  title: "2단계 인증",
  enrollIntro:
    "상담사·관리자 계정은 OTP 앱(Google Authenticator, Microsoft Authenticator 등)으로 한 번 더 확인해요. 처음 한 번만 등록하면 돼요.",
  enrollStart: "OTP 앱 등록 시작",
  enrollStarting: "준비하는 중…",
  enrollScan:
    "OTP 앱에서 QR 코드를 찍거나, 찍을 수 없으면 아래 설정 키를 직접 입력하세요.",
  qrAlt: "OTP 앱 등록용 QR 코드",
  secretLabel: "설정 키",
  verifyIntro: "OTP 앱에 보이는 6자리 코드를 입력하세요.",
  reauthIntro:
    "관리자 메뉴는 최근에 확인한 경우에만 열려요. OTP 앱의 6자리 코드를 다시 입력하세요.",
  codeLabel: "6자리 코드",
  codeHint: "30초마다 바뀌어요. 바뀌기 직전이면 다음 코드를 기다려 입력하세요.",
  submit: "확인",
  submitting: "확인하는 중…",
  done: "확인됐어요.",
  continue: "계속하기",
  signOut: "로그아웃",
  disabledNote:
    "지금은 2단계 인증이 꺼져 있어요(기능 스위치 staff_mfa). 미리 등록해 두면 켜졌을 때 코드만 입력하면 돼요.",
  errors: {
    invalid_code: "6자리 숫자를 입력해 주세요.",
    verify_failed:
      "코드가 맞지 않아요. OTP 앱의 지금 코드를 다시 입력해 주세요.",
    rate_limited: "시도가 너무 많아요. 잠시 뒤에 다시 해 주세요.",
    enroll_failed:
      "등록을 시작하지 못했어요. 잠시 뒤에 다시 하거나 관리자에게 알려 주세요.",
    not_authenticated: "다시 로그인해 주세요.",
  },
} as const;

export type MfaErrorCode = keyof typeof MFA_COPY.errors;

export const CAPTCHA_COPY = {
  widgetLabel: "자동 가입 방지 확인",
  errors: {
    captcha_required: "자동 가입 방지 확인을 마쳐 주세요.",
    captcha_failed: "자동 가입 방지 확인에 실패했어요. 다시 해 주세요.",
    captcha_unavailable:
      "자동 가입 방지 확인을 지금 할 수 없어요. 잠시 뒤에 다시 해 주세요.",
  },
} as const;

export const ACCESS_REVIEW_COPY = {
  title: "분기 권한 점검",
  intro:
    "그만둔 상담사 계정에 남은 담당과, 오래 로그인하지 않은 상담사·관리자 계정이에요. 확인하고 비활성화하거나 담당을 옮겨 주세요.",
  deactivatedTitle: "비활성화했는데 담당이 남은 계정",
  inactiveTitle: (days: number) => `${days}일 넘게 로그인하지 않은 계정`,
  none: "없어요.",
  cols: {
    name: "이름",
    email: "이메일",
    role: "역할",
    lastSignIn: "마지막 로그인",
    assigned: "담당 졸업생",
    programs: "운영 프로그램",
    departments: "학과 기본 상담사",
    tasks: "열린 할 일",
    sessions: "다가올 상담",
  },
  roles: { counselor: "상담사", admin: "관리자" } as Record<string, string>,
  never: "로그인 기록 없음",
  generatedAt: "점검 시각",
  loadError: "점검 목록을 불러오지 못했어요.",
} as const;
