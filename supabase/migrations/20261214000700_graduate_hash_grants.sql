-- graduate_hash는 log_event 안에서만 쓴다. 클라이언트(anon, authenticated)에는 열지 않는다.
revoke all on function public.graduate_hash(uuid) from public, anon, authenticated;
grant execute on function public.graduate_hash(uuid) to service_role;
