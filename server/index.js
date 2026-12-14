/* Démarre le serveur : connexion à PostgreSQL, création des tables, écoute HTTP.
   Configuration par variables d'environnement :
     DATABASE_URL  ou  PGHOST / PGPORT / PGUSER / PGPASSWORD / PGDATABASE
     PORT (3000)   HOST (127.0.0.1)
     TRUST_PROXY=1 si le serveur est derrière un reverse proxy (Caddy, nginx) */
'use strict';
const fs = require('fs');
const http = require('http');
const path = require('path');
const { Pool } = require('pg');
const { createApp } = require('./app.js');
const { envoyer } = require('./courriel.js');

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '127.0.0.1';
const pool = new Pool(process.env.DATABASE_URL ? { connectionString: process.env.DATABASE_URL } : {});
pool.on('error', e => console.error('PostgreSQL :', e.message));

const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const schema = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
  /* La base peut mettre quelques secondes à accepter les connexions au démarrage. */
  for (let essai = 1; ; essai++) {
    try { await pool.query(schema); break; }
    catch (e) {
      if (essai >= 30) { console.error('Base injoignable :', e.message); process.exit(1); }
      console.log(`Base pas encore prête (${e.message}) — nouvel essai dans 2 s`);
      await sleep(2000);
    }
  }
  const filesDir = process.env.FICHIERS_DIR || path.join(__dirname, '..', 'fichiers');
  fs.mkdirSync(filesDir, { recursive: true });
  const app = createApp({
    query: (sql, params) => pool.query(sql, params),
    staticDir: path.join(__dirname, '..'),
    filesDir,
    trustProxy: process.env.TRUST_PROXY === '1',
    sendMail: envoyer
  });
  const server = http.createServer(app);
  server.listen(PORT, HOST, () => console.log(`Plan de formation : http://${HOST}:${PORT}`));
  const stop = () => server.close(() => pool.end().then(() => process.exit(0)));
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
})();
