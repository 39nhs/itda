/**
 * 연동 상태 화면(/staff/integrations)에 보여 줄 환경 설정 상태 (확장 X2·X9·X10). 순수 함수.
 * 키 값은 절대 돌려주지 않는다. 있는지와 어떤 구현을 쓰는지만.
 */
import { academicSourceKindFromEnv } from "./academic";
import {
  alimtalkConfigFromEnv,
  alimtalkAdapterFromConfig,
} from "@/lib/notify/channels/alimtalk";
import { ssoConfigFromEnv } from "./sso";
import { work24SourceKindFromEnv } from "./work24/sources";

export type IntegrationId = "alimtalk" | "sso" | "academic" | "work24";

/** fake: 가짜 구현 / real: 실제로 동작하는 구현 / stub: 자리만 있음(공식 명세 확인 필요) / none: 설정 없음 */
export type AdapterMode = "fake" | "real" | "stub" | "none";

export interface IntegrationEnvStatus {
  id: IntegrationId;
  /** feature_flags 이름 */
  switchName: string;
  envReady: boolean;
  adapter: AdapterMode;
  /** 예약 작업 이름 (없으면 null) */
  jobName: string | null;
}

export const INTEGRATION_IDS: readonly IntegrationId[] = [
  "alimtalk",
  "sso",
  "academic",
  "work24",
];

export function integrationEnvStatus(
  env: Record<string, string | undefined> = process.env,
): IntegrationEnvStatus[] {
  const alimtalkConfig = alimtalkConfigFromEnv(env);
  const alimtalk = alimtalkAdapterFromConfig(alimtalkConfig);
  const academic = academicSourceKindFromEnv(env);
  const work24 = work24SourceKindFromEnv(env);
  return [
    {
      id: "alimtalk",
      switchName: "kakao_alimtalk",
      envReady: alimtalk !== null,
      adapter: !alimtalk
        ? "none"
        : alimtalk.provider === "fake"
          ? "fake"
          : "stub",
      jobName: "send_due_notifications",
    },
    {
      id: "sso",
      switchName: "sso_login",
      envReady: ssoConfigFromEnv(env) !== null,
      // Supabase Auth가 처리한다. 학교 쪽 연결(공급자 등록)은 문서 절차대로
      adapter: ssoConfigFromEnv(env) ? "real" : "none",
      jobName: null,
    },
    {
      id: "academic",
      switchName: "academic_roster_sync",
      envReady: academic !== null,
      adapter: academic === "csv_folder" ? "real" : "none",
      jobName: "sync_academic_roster",
    },
    {
      id: "work24",
      switchName: "work24_jobs",
      envReady: work24 !== null,
      adapter: work24 === "fake" ? "fake" : work24 === "api" ? "stub" : "none",
      jobName: "collect_work24_postings",
    },
  ];
}
