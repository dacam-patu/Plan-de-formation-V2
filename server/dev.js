/* Lance l'application sur ce poste, SANS installer PostgreSQL :
     cd server && npm install && npm run dev      →  http://localhost:8765
   La base est un PostgreSQL embarqué (PGlite) rangé dans server/.dev-data.
   Réservé aux essais : en production, c'est index.js + un vrai PostgreSQL. */
'use strict';
const fs = require('fs');
const http = require('http');
const path = require('path');
const { PGlite } = require('@electric-sql/pglite');
const { createApp } = require('./app.js');
const { envoyer } = require('./courriel.js');

const PORT = Number(process.env.PORT) || 8765;

(async () => {
  const db = new PGlite(path.join(__dirname, '.dev-data'));
  await db.exec(fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8'));
  const filesDir = path.join(__dirname, '.dev-fichiers');
  fs.mkdirSync(filesDir, { recursive: true });
  const app = createApp({ query: (sql, params) => db.query(sql, params), staticDir: path.join(__dirname, '..'), filesDir, sendMail: envoyer });
  http.createServer(app).listen(PORT, '127.0.0.1', () =>
    console.log(`Plan de formation (essai local) : http://localhost:${PORT}`));
})();
