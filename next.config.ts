import type { NextConfig } from "next";
import { securityHeaderRoutes } from "./lib/security/headers";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  experimental: {
    // 기본 1MB로는 졸업생 명단 CSV(최대 4MB, lib/staff-ops/roster.ts)를 올릴 수 없다. Vercel 함수의 기본 한도가 4.5MB다
    serverActions: { bodySizeLimit: "4.5mb" },
  },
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
