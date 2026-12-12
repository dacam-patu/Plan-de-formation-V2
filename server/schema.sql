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
/* Anciens droits généraux d'un professeur. Ils ne servent plus : tout compte peut
   créer un plan, et le droit de modifier se donne plan par plan (plan_editors.role).
   Les colonnes sont gardées pour ne rien casser. */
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

-- Rôle d'un collègue sur un plan, donné par un responsable du plan ou un admin :
--   lecteur, contributeur (ses propres séquences), editeur (tout le contenu),
--   responsable (tout, partage compris). Détail des règles : server/droits.js.
create table if not exists plan_editors (
  plan_id uuid not null references plans(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  primary key (plan_id, user_id)
);
alter table plan_editors add column if not exists role text not null default 'editeur'
  check (role in ('lecteur','contributeur','editeur','responsable'));

-- Reprise de l'ancien droit général « modifier les plans des administrateurs »
-- (users.can_edit, qui ne sert plus) : il devient un rôle d'éditeur sur chaque plan
-- publié par un admin. La seconde requête fait que cela ne se produit qu'une fois.
insert into plan_editors (plan_id, user_id, role)
  select p.id, u.id, 'editeur'
    from plans p join users o on o.id = p.owner and o.role = 'admin'
         cross join users u
   where p.published and u.can_edit and u.role <> 'admin' and u.id <> p.owner
  on conflict do nothing;
update users set can_edit = false where can_edit;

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
