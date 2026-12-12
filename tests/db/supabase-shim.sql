-- PGlite에서 Supabase 환경을 흉내 내는 최소 스키마.
-- 실제 Supabase에는 이미 있는 것들이므로 마이그레이션에 넣지 않는다.

create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
-- Auth 서버가 훅(custom_access_token_hook)을 부를 때 쓰는 역할
create role supabase_auth_admin nologin;

grant usage on schema public to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;

create schema auth;
grant usage on schema auth to anon, authenticated, service_role;

create table auth.users (
  id uuid primary key default gen_random_uuid(),
  email text unique,
  raw_user_meta_data jsonb not null default '{}'::jsonb,
  raw_app_meta_data jsonb not null default '{}'::jsonb,
  last_sign_in_at timestamptz, -- 실제 Supabase auth.users에 있는 컬럼 (purge_expired_data의 마지막 접속)
  created_at timestamptz not null default now()
);

create function auth.jwt() returns jsonb
language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb
$$;

create function auth.uid() returns uuid
language sql stable as $$
  select nullif(auth.jwt() ->> 'sub', '')::uuid
$$;

create function auth.role() returns text
language sql stable as $$
  select coalesce(auth.jwt() ->> 'role', 'anon')
$$;

grant execute on all functions in schema auth to anon, authenticated, service_role;

-- 확장 스키마 (실제 Supabase에는 pgcrypto·pg_net 등이 이 스키마에 있다. pgcrypto는 하네스가 PGlite에 싣는다)
create schema extensions;
grant usage on schema extensions to anon, authenticated, service_role;

-- Realtime 구독 대상 등록용
create publication supabase_realtime;

-- Storage (증빙 파일용 최소 형태)
create schema storage;
grant usage on schema storage to anon, authenticated, service_role;
create table storage.buckets (
  id text primary key,
  name text not null,
  public boolean not null default false,
  file_size_limit bigint, -- 실제 Supabase에 있는 컬럼 (증빙 파일 10MB 제한)
  allowed_mime_types text[] -- 실제 Supabase에 있는 컬럼 (PDF·이미지만)
);
create table storage.objects (
  id uuid primary key default gen_random_uuid(),
  bucket_id text references storage.buckets(id),
  name text not null,
  owner uuid,
  metadata jsonb,
  created_at timestamptz not null default now()
);
alter table storage.objects enable row level security;
grant all on storage.buckets, storage.objects to anon, authenticated, service_role;
create function storage.foldername(name text) returns text[]
language sql immutable as $$ select string_to_array(name, '/') $$;
