const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 경로·폼으로 받은 id가 uuid 모양인지 (DB에 보내기 전에 거른다) */
export function isUuid(v: unknown): v is string {
  return typeof v === "string" && UUID.test(v);
}
