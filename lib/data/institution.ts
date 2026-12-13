import "server-only";
import { cache } from "react";
import {
  institutionFromEnv,
  institutionFromSetting,
  resolveInstitution,
  type Institution,
} from "@/lib/institution";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createServerSupabaseClient } from "@/lib/supabase/server";

/**
 * 기관 설정 읽기 (확장 X13 "다른 대학 적용"). settings 'institution.profile' > 환경변수 INSTITUTION_* > 기본값.
 * - DB 값은 공개 함수 institution_profile()로 읽는다 (로그인 전 화면에서도 쓴다).
 * - DB가 없거나 읽지 못하면 환경변수·기본값만 쓴다 (화면이 깨지지 않게).
 * - cookies()를 읽으므로 이 함수를 부르는 컴포넌트는 <Suspense> 안에 둔다. 한 요청 안에서는 한 번만 읽는다.
 */
export const getInstitution = cache(async (): Promise<Institution> => {
  const fromEnv = institutionFromEnv(process.env);
  if (!isSupabaseConfigured()) return resolveInstitution(fromEnv);
  try {
    const supabase = await createServerSupabaseClient();
    const { data, error } = await supabase.rpc("institution_profile");
    if (error) return resolveInstitution(fromEnv);
    return resolveInstitution(institutionFromSetting(data), fromEnv);
  } catch {
    return resolveInstitution(fromEnv);
  }
});
