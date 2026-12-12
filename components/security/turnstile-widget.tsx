"use client";

/**
 * Cloudflare Turnstile 위젯 (가입·로그인 봇 방지). 폼 안에 두면 토큰이 숨은 칸 `cf-turnstile-response`로 함께 제출된다.
 * NEXT_PUBLIC_TURNSTILE_SITE_KEY가 없으면 아무것도 그리지 않는다(데모·로컬).
 * 서버 쪽은 lib/security/captcha.ts, 화면 연결 방법은 docs/security.md "CAPTCHA 연결".
 *
 * - 스크립트는 처음 쓸 때 한 번만 싣는다(explicit 렌더링). CSP는 키가 있을 때만 challenges.cloudflare.com을 허용한다.
 * - 토큰은 한 번만 쓸 수 있다. 서버 액션이 실패해 폼을 다시 보내야 하면 `resetKey`를 바꿔 새 토큰을 받는다.
 */
import { useEffect, useRef } from "react";
import { CAPTCHA_COPY } from "@/lib/security/preprod-copy";

const SCRIPT_SRC =
  "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

type TurnstileApi = {
  render(
    el: HTMLElement,
    opts: {
      sitekey: string;
      action?: string;
      language?: string;
      theme?: "auto" | "light" | "dark";
      callback?: (token: string) => void;
      "expired-callback"?: () => void;
      "error-callback"?: () => void;
    },
  ): string;
  reset(id: string): void;
  remove(id: string): void;
};

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

let loading: Promise<TurnstileApi> | null = null;

function loadTurnstile(): Promise<TurnstileApi> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  if (loading) return loading;
  loading = new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = SCRIPT_SRC;
    s.async = true;
    s.defer = true;
    s.onload = () =>
      window.turnstile
        ? resolve(window.turnstile)
        : reject(new Error("turnstile"));
    s.onerror = () => {
      loading = null;
      reject(new Error("turnstile"));
    };
    document.head.appendChild(s);
  });
  return loading;
}

export function TurnstileWidget({
  action,
  resetKey,
  onToken,
}: {
  /** 서버 검증에서 expectedAction으로 맞춰 볼 이름 (영문·숫자·_- 32자 이내). 예: "login", "signup", "identity" */
  action?: string;
  /** 바뀌면 위젯을 초기화해 새 토큰을 받는다 */
  resetKey?: unknown;
  onToken?: (token: string | null) => void;
}) {
  const siteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
  const ref = useRef<HTMLDivElement>(null);
  const widgetId = useRef<string | null>(null);
  const onTokenRef = useRef(onToken);
  useEffect(() => {
    onTokenRef.current = onToken;
  }, [onToken]);

  useEffect(() => {
    if (!siteKey || !ref.current) return;
    let cancelled = false;
    const el = ref.current;
    loadTurnstile()
      .then((api) => {
        if (cancelled) return;
        widgetId.current = api.render(el, {
          sitekey: siteKey,
          action,
          language: "ko",
          theme: "auto",
          callback: (token) => onTokenRef.current?.(token),
          "expired-callback": () => onTokenRef.current?.(null),
          "error-callback": () => onTokenRef.current?.(null),
        });
      })
      .catch(() => onTokenRef.current?.(null));
    return () => {
      cancelled = true;
      if (widgetId.current && window.turnstile) {
        window.turnstile.remove(widgetId.current);
        widgetId.current = null;
      }
    };
  }, [siteKey, action]);

  useEffect(() => {
    if (resetKey === undefined) return;
    if (widgetId.current && window.turnstile) {
      window.turnstile.reset(widgetId.current);
      onTokenRef.current?.(null);
    }
  }, [resetKey]);

  if (!siteKey) return null;
  return (
    <div
      ref={ref}
      role="group"
      aria-label={CAPTCHA_COPY.widgetLabel}
      className="min-h-[65px]"
    />
  );
}
