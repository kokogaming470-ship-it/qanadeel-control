create table if not exists app_state (
  k text primary key,
  v jsonb not null,
  updated_at timestamptz not null default now()
);
create table if not exists devices (
  id text primary key,
  version int not null default 0,
  name text,
  first_seen timestamptz not null default now(),
  last_seen timestamptz not null default now()
);
create table if not exists versions (
  version_code int primary key,
  version_name text not null,
  size bigint default 0,
  sha256 text default '',
  url text not null,
  notes text default '',
  created_at timestamptz not null default now()
);
create table if not exists ai_usage (
  day date not null,
  device_id text not null default '',
  count int not null default 0,
  primary key (day, device_id)
);
alter table app_state enable row level security;
alter table devices enable row level security;
alter table versions enable row level security;
alter table ai_usage enable row level security;
revoke all on app_state, devices, versions, ai_usage from anon, authenticated;
grant all on app_state, devices, versions, ai_usage to service_role;
insert into app_state (k, v) values ('music', '{"on":true}'::jsonb) on conflict (k) do nothing;
insert into versions (version_code, version_name, size, sha256, url, notes, created_at)
values (26, '9.2', 18206733, '62b3defaced490edae019a427eb14501c67450c0694156803ea0a6e56dabd409',
 'https://drive.usercontent.google.com/download?id=1q2FitlKk-E6HjWWVs_77c_kqRk1MEUOW&export=download&confirm=t',
 'seeded from the live Drive manifest', now())
on conflict (version_code) do nothing;
