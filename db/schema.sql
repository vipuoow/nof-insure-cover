-- Algo보험 데이터베이스 구조 (설계 문서 7장 기록 원칙, 10.2 보안 규칙)
-- 관리자(postgres)로 적용한다. 앱은 RLS를 우회하지 못하는 algo_app 역할로 접속한다.

create extension if not exists vector;

do $$ begin
  if not exists (select from pg_roles where rolname = 'algo_app') then
    create role algo_app login password 'dev_only_algo_app'; -- 개발용. 운영은 NAS .env의 값으로 바꾼다
  end if;
end $$;

-- 지금 요청한 사람 (withUser가 트랜잭션마다 정한다). 없으면 null → 아무 행도 안 보인다
create or replace function app_user() returns uuid language sql stable as
$$ select nullif(current_setting('app.user_id', true), '')::uuid $$;

create table users (
  id uuid primary key,
  created_at timestamptz not null default now()
);

-- 약관 원문 (공개 약관 글이라 사용자 정보 아님 → 사용자 구분 없이 재사용). 열쇠는 정리한 본문의 해시
create table terms (
  terms_key text primary key,
  body text not null
);

create table policies (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  product_name text not null,
  terms_key text not null references terms(terms_key),
  certificate_enc bytea not null, -- 증권 내용(Certificate JSON), 앱에서 암호화
  created_at timestamptz not null default now(),
  unique (id, user_id)
);

create table coverage_tables (
  id uuid primary key default gen_random_uuid(),
  policy_id uuid not null,
  user_id uuid not null references users(id) on delete cascade,
  version int not null,
  body_enc bytea not null, -- 보장표(MyCoverage JSON), 앱에서 암호화
  created_at timestamptz not null default now(),
  unique (policy_id, version),
  unique (id, user_id),
  -- 남의 증권에 붙이지 못하게 주인까지 함께 확인 (외래 키 확인은 RLS를 거치지 않는다)
  foreign key (policy_id, user_id) references policies(id, user_id) on delete cascade
);

create table records (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  policy_id uuid not null,
  coverage_table_id uuid not null,
  question_enc bytea not null,
  verdict_enc bytea not null,
  verdict_kind text not null check (verdict_kind in ('보장됨', '조건부', '보장 안 됨', '판단 어려움')),
  created_at timestamptz not null default now(),
  unique (id, user_id),
  foreign key (policy_id, user_id) references policies(id, user_id) on delete cascade,
  foreign key (coverage_table_id, user_id) references coverage_tables(id, user_id) on delete cascade
);

create table outcomes (
  id uuid primary key default gen_random_uuid(),
  record_id uuid not null,
  user_id uuid not null references users(id) on delete cascade,
  status text not null check (status in ('받음', '못 받음', '미청구')),
  amount int,
  reason_enc bytea,
  created_at timestamptz not null default now(),
  foreign key (record_id, user_id) references records(id, user_id) on delete cascade
);

-- 약관 조항 임베딩 (공개 약관 글이라 사용자 정보 아님 → 사용자 구분 없이 재사용)
create table clause_embeddings (
  policy_key text not null,
  clause_id text not null,
  embedding vector(384) not null,
  primary key (policy_key, clause_id)
);

-- 보장표·기록·결과는 고칠 수 없다 (새 행으로만 쌓는다)
create or replace function forbid_update() returns trigger language plpgsql as
$$ begin raise exception '기록은 고칠 수 없습니다'; end $$;
create trigger coverage_tables_no_update before update on coverage_tables for each row execute function forbid_update();
create trigger records_no_update before update on records for each row execute function forbid_update();
create trigger outcomes_no_update before update on outcomes for each row execute function forbid_update();

-- 행 단위 접근 제한: 자기 행만 보고, 넣고, 지운다
alter table users enable row level security;
create policy own on users using (id = app_user()) with check (id = app_user());
alter table policies enable row level security;
create policy own on policies using (user_id = app_user()) with check (user_id = app_user());
alter table coverage_tables enable row level security;
create policy own on coverage_tables using (user_id = app_user()) with check (user_id = app_user());
alter table records enable row level security;
create policy own on records using (user_id = app_user()) with check (user_id = app_user());
alter table outcomes enable row level security;
create policy own on outcomes using (user_id = app_user()) with check (user_id = app_user());

-- 앱 권한: UPDATE는 주지 않는다
grant usage on schema public to algo_app;
grant select, insert, delete on users, policies, records, outcomes to algo_app;
-- 보장표는 지우지 못하게 한다: 지우면 그 버전으로 받은 기록이 함께 사라진다(설계 7장). 전체 삭제는 users에서 이어 지워진다
grant select, insert on coverage_tables to algo_app;
grant select, insert on clause_embeddings, terms to algo_app;
