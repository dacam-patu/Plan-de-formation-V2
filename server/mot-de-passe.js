/* Dépannage : donne un mot de passe provisoire à un compte, en ligne de commande.
   La voie normale est le lien « Mot de passe oublié ? » de l'écran de connexion ;
   ceci sert quand l'e-mail n'arrive pas ou que la messagerie n'est pas réglée.

     docker compose exec app node server/mot-de-passe.js prenom.nom@exemple.fr

   Affiche le mot de passe provisoire à transmettre à la personne et ferme
   ses sessions ouvertes. */
'use strict';
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { Pool } = require('pg');

const email = String(process.argv[2] || '').trim().toLowerCase();
if (!email) { console.error('Usage : node server/mot-de-passe.js adresse@exemple.fr'); process.exit(1); }

(async () => {
  const pool = new Pool(process.env.DATABASE_URL ? { connectionString: process.env.DATABASE_URL } : {});
  const password = crypto.randomBytes(9).toString('base64url');          // 12 caractères
  const r = await pool.query(`update users set password_hash = $1 where email = $2 returning id`,
    [await bcrypt.hash(password, 10), email]);
  if (!r.rows[0]) { console.error('Aucun compte avec l\'adresse ' + email); await pool.end(); process.exit(1); }
  await pool.query(`delete from sessions where user_id = $1`, [r.rows[0].id]);
  console.log('Mot de passe provisoire pour ' + email + ' : ' + password);
  await pool.end();
})().catch(e => { console.error(e.message); process.exit(1); });
