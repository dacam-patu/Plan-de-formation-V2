#!/bin/sh
# Envoie l'application sur le VPS et la relance. La base n'est pas touchée.
#   ./deployer.sh            (depuis Git Bash, dans ce dossier)
set -e
VPS="${VPS:-root@72.62.250.136}"
cd "$(dirname "$0")"
node tests/run.js > /dev/null || { echo "Les tests échouent : envoi annulé (node tests/run.js pour le détail)."; exit 1; }
tar czf - Dockerfile .dockerignore docker-compose.yml .env.example \
    index.html app.css app.js progression.js seed.js logo.png \
    server/app.js server/index.js server/schema.sql server/migrer-depuis-supabase.js \
    server/mot-de-passe.js server/courriel.js server/droits.js server/package.json server/package-lock.json \
  | ssh "$VPS" 'mkdir -p /opt/plan-de-formation/src && cd /opt/plan-de-formation/src && tar xzf - --no-same-owner && /opt/plan-de-formation/mettre-a-jour.sh 2>&1 | tail -3'
