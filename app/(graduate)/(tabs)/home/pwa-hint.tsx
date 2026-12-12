"use client";

/**
 * 홈 화면 추가(PWA) 안내 1회 (설계서 온보딩 7단계). 한 번 보여 주면 브라우저 저장소에 남겨 다시 보이지 않는다.
 * 앱으로 연 경우(display-mode: standalone)에는 보이지 않는다.
 * - 크롬 계열: beforeinstallprompt가 오면 "홈 화면에 추가" 버튼으로 설치 창을 띄운다.
 * - iOS Safari: 공유 → 홈 화면에 추가 안내. 그 밖: 브라우저 메뉴 안내.
 */
import { Smartphone } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { useT } from "@/lib/i18n-client";
import {
  PWA_HINT_STORAGE_KEY,
  pwaPlatform,
  shouldShowPwaHint,
} from "@/lib/onboarding/home";

type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

function readStored(): string | null {
  try {
    return window.localStorage.getItem(PWA_HINT_STORAGE_KEY);
  } catch {
    return "unavailable";
  }
}

function writeStored(value: string) {
  try {
    window.localStorage.setItem(PWA_HINT_STORAGE_KEY, value);
  } catch {
    // 저장소를 못 쓰면 다음에도 보일 수 있다
  }
}

function isStandalone(): boolean {
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return (
    window.matchMedia?.("(display-mode: standalone)").matches === true ||
    nav.standalone === true
  );
}

export function PwaHint() {
  const t = useT();
  const [visible, setVisible] = useState(false);
  const [prompt, setPrompt] = useState<InstallPromptEvent | null>(null);
  const [platform, setPlatform] = useState<"prompt" | "ios" | "other">("other");

  useEffect(() => {
    const onPrompt = (e: Event) => {
      e.preventDefault();
      setPrompt(e as InstallPromptEvent);
      setPlatform("prompt");
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    let timer: number | undefined;
    if (
      shouldShowPwaHint({ stored: readStored(), standalone: isStandalone() })
    ) {
      timer = window.setTimeout(() => {
        setPlatform((p) =>
          p === "prompt"
            ? p
            : pwaPlatform({ hasPrompt: false, userAgent: navigator.userAgent }),
        );
        setVisible(true);
      }, 0);
    }
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, []);

  // 한 번 보였으면 다음부터는 보이지 않게 남긴다
  useEffect(() => {
    if (visible) writeStored("shown");
  }, [visible]);

  if (!visible) return null;

  const close = () => {
    writeStored("dismissed");
    setVisible(false);
  };

  const install = async () => {
    if (!prompt) return;
    await prompt.prompt();
    await prompt.userChoice.catch(() => undefined);
    writeStored("prompted");
    setVisible(false);
  };

  return (
    <aside
      aria-labelledby="pwa-hint-title"
      className="flex gap-3 rounded-xl border border-primary/30 bg-primary/5 p-4"
    >
      <Smartphone aria-hidden className="mt-0.5 size-6 shrink-0 text-primary" />
      <div className="flex flex-1 flex-col gap-2">
        <h2 id="pwa-hint-title" className="font-semibold">
          {t("graduate.onboarding.home.pwa.title")}
        </h2>
        <p className="text-sm leading-relaxed">
          {t("graduate.onboarding.home.pwa.body")}{" "}
          {platform === "ios"
            ? t("graduate.onboarding.home.pwa.iosHint")
            : platform === "other"
              ? t("graduate.onboarding.home.pwa.otherHint")
              : null}
        </p>
        <div className="flex flex-wrap gap-2">
          {platform === "prompt" && prompt && (
            <Button type="button" size="lg" className="h-11" onClick={install}>
              {t("graduate.onboarding.home.pwa.install")}
            </Button>
          )}
          <Button
            type="button"
            size="lg"
            variant="ghost"
            className="h-11"
            onClick={close}
          >
            {t("graduate.onboarding.home.pwa.dismiss")}
          </Button>
        </div>
      </div>
    </aside>
  );
}
