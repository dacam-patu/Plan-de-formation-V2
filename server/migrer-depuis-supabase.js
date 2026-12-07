/* Recopie les comptes, plans, partages et le logo de l'ancien projet Supabase
   vers la nouvelle base. Les mots de passe sont conservés (même format bcrypt) :
   chacun se reconnecte avec ses identifiants habituels.

   Usage (voir DEPLOIEMENT-VPS.md) :
     SUPABASE_DB_URL='postgresql://postgres.xxxx:MOTDEPASSE@aws-0-...pooler.supabase.com:5432/postgres' \
       node server/migrer-depuis-supabase.js

   Sans risque à relancer : les lignes déjà présentes sont laissées telles quelles.
   Si quelqu'un a déjà recréé son compte (même e-mail) sur la nouvelle base, ce
   compte est gardé avec son nouveau mot de passe, et ses anciens plans lui sont
   rattachés. Un ancien administrateur retrouve son rôle. */
'use strict';
const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');

if (!process.env.SUPABASE_DB_URL) {
  console.error('Variable SUPABASE_DB_URL manquante (Supabase → Connect → Session pooler).');
  process.exit(1);
}
/* Supabase impose une connexion chiffrée. */
const src = new Pool({ connectionString: process.env.SUPABASE_DB_URL,
  ssl: /supabase\./.test(process.env.SUPABASE_DB_URL) ? { rejectUnauthorized: false } : undefined });
const dst = new Pool(process.env.DATABASE_URL ? { connectionString: process.env.DATABASE_URL } : {});

(async () => {
  await dst.query(fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8'));

  const users = (await src.query(
    `select u.id, lower(u.email) as email, u.encrypted_password as hash,
            coalesce(p.full_name, u.email) as full_name, coalesce(p.role, 'prof') as role, u.created_at
       from auth.users u left join public.profiles p on p.id = u.id
      where u.email is not null and u.encrypted_password is not null
      order by u.created_at`)).rows;
  const plans = (await src.query(
    `select id, owner, name, data, published, created_at, coalesce(updated_at, created_at, now()) as updated_at
       from public.plans order by created_at`)).rows;
  const editors = (await src.query(`select plan_id, user_id from public.plan_editors`)).rows;
  let logo = null;
  try { logo = ((await src.query(`select logo from public.app_settings where id = 1`)).rows[0] || {}).logo || null; }
  catch (e) { /* table absente dans l'ancien projet : pas de logo à reprendre */ }

  const c = await dst.connect();
  const n = { users: 0, plans: 0, editors: 0 };
  const ids = new Map();          // identifiant Supabase → identifiant du compte dans la nouvelle base
  try {
    await c.query('begin');
    for (const u of users) {
      const r = await c.query(
        `insert into users (id, email, password_hash, full_name, role, created_at)
         values ($1::uuid, $2::text, $3::text, $4::text, $5::text, $6::timestamptz) on conflict do nothing`,
        [u.id, u.email, u.hash, u.full_name || u.email, u.role, u.created_at]);
      n.users += r.rowCount;
      const now = (await c.query(`select id from users where email = $1`, [u.email])).rows[0];
      if (!now) continue;
      ids.set(u.id, now.id);
      if (u.role === 'admin') await c.query(`update users set role = 'admin' where id = $1`, [now.id]);
    }
    for (const p of plans) {
      if (!ids.has(p.owner)) continue;
      const r = await c.query(
        `insert into plans (id, owner, name, data, published, created_at, updated_at)
         select $1::uuid, $2::uuid, $3::text, $4::jsonb, $5::boolean, $6::timestamptz, $7::timestamptz
          where exists(select 1 from users where id = $2::uuid)
         on conflict do nothing`,
        [p.id, ids.get(p.owner), p.name, JSON.stringify(p.data), p.published, p.created_at, p.updated_at]);
      n.plans += r.rowCount;
    }
    for (const e of editors) {
      if (!ids.has(e.user_id)) continue;
      const r = await c.query(
        `insert into plan_editors (plan_id, user_id)
         select $1::uuid, $2::uuid
          where exists(select 1 from plans where id = $1::uuid) and exists(select 1 from users where id = $2::uuid)
         on conflict do nothing`, [e.plan_id, ids.get(e.user_id)]);
      n.editors += r.rowCount;
    }
    if (logo) await c.query(`update app_settings set logo = $1 where id = 1 and logo is null`, [logo]);
    await c.query('commit');
  } catch (e) { await c.query('rollback'); throw e; }
  finally { c.release(); }

  console.log(`Comptes   : ${n.users} recopiés sur ${users.length}`);
  console.log(`Plans     : ${n.plans} recopiés sur ${plans.length}`);
  console.log(`Partages  : ${n.editors} recopiés sur ${editors.length}`);
  console.log(`Logo      : ${logo ? 'repris' : 'aucun'}`);
  await src.end(); await dst.end();
})().catch(e => { console.error('Migration interrompue, rien n\'a été écrit :', e.message); process.exit(1); });
