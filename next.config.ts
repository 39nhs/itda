import type { NextConfig } from "next";
import { securityHeaderRoutes } from "./lib/security/headers";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  // 보안 헤더(CSP, HSTS, X-Frame-Options 등): lib/security/headers.ts
  async headers() {
    return securityHeaderRoutes({
      supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL,
      isDev: process.env.NODE_ENV === "development",
      // 가입·로그인 CAPTCHA(Turnstile) 키가 있을 때만 위젯 출처를 CSP에 연다 (lib/security/captcha.ts)
      captcha: !!process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY,
    });
  },
  async redirects() {
    return [
      { source: "/staff", destination: "/staff/dashboard", permanent: false },
    ];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
