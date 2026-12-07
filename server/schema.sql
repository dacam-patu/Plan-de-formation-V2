-- ============================================================================
--  Plan de formation — schéma PostgreSQL
--  Appliqué automatiquement au démarrage du serveur (server/index.js).
--  Tout est idempotent : le rejouer ne change rien à une base déjà en place.
--  Les droits (qui voit / modifie quoi) sont appliqués par le serveur,
--  dans server/app.js — le navigateur ne parle jamais directement à la base.
-- ============================================================================

-- Comptes. Le tout premier compte créé devient administrateur.
create table if not exists users (
  id            uuid primary key,
  email         text not null unique,          -- toujours en minuscules
  password_hash text not null,                 -- bcrypt
  full_name     text not null default '',
  role          text not null default 'prof' check (role in ('admin','prof')),
  created_at    timestamptz not null default now()
);

-- Sessions de connexion. On ne stocke que l'empreinte du jeton, jamais le jeton.
/* Droits accordés à un professeur par un administrateur (un admin les a tous) :
   can_edit = modifier les plans publiés. can_create ne sert plus (tout compte
   peut créer un plan) ; la colonne est gardée pour ne rien casser. */
alter table users add column if not exists can_create boolean not null default false;
alter table users add column if not exists can_edit   boolean not null default false;

create table if not exists sessions (
  token_hash text primary key,
  user_id    uuid not null references users(id) on delete cascade,
  expires_at timestamptz not null
);
create index if not exists sessions_user_idx on sessions(user_id);

-- Plans : le plan complet est stocké en JSON dans "data".
-- updated_at sert de numéro de version (verrou anti-écrasement).
create table if not exists plans (
  id         uuid primary key,
  owner      uuid not null references users(id) on delete cascade,
  name       text not null default 'Plan de formation',
  data       jsonb not null default '{}'::jsonb,
  published  boolean not null default false,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp()
);
create index if not exists plans_owner_idx on plans(owner);

-- Co-éditeurs : qui a le droit de modifier tel plan.
create table if not exists plan_editors (
  plan_id uuid not null references plans(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  primary key (plan_id, user_id)
);

-- Réglages de l'application (une seule ligne) : logo partagé.
create table if not exists app_settings (
  id         int primary key default 1 check (id = 1),
  logo       text,                              -- image encodée (data URI)
  updated_at timestamptz not null default now()
);
insert into app_settings (id) values (1) on conflict (id) do nothing;

-- Messagerie : la boîte qui envoie les liens « mot de passe oublié ».
-- Réglée par l'administrateur dans l'application (⋯ → Administration).
alter table app_settings add column if not exists smtp_host text;
alter table app_settings add column if not exists smtp_port int;
alter table app_settings add column if not exists smtp_user text;
alter table app_settings add column if not exists smtp_pass text;
alter table app_settings add column if not exists site_url  text;   -- adresse publique, pour les liens des e-mails

-- Plan ouvert par défaut à l'arrivée sur le site, choisi par un administrateur.
alter table app_settings add column if not exists default_plan uuid references plans(id) on delete set null;

-- Liens de réinitialisation en cours de validité (1 heure). Comme pour les
-- sessions, seule l'empreinte du jeton est stockée.
create table if not exists password_resets (
  token_hash text primary key,
  user_id    uuid not null references users(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index if not exists password_resets_user_idx on password_resets(user_id);
