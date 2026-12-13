# Image de l'application : le serveur Node + les fichiers de la page.
FROM node:22-alpine
WORKDIR /app
COPY server/package.json server/package-lock.json server/
RUN cd server && npm ci --omit=dev
COPY server/app.js server/index.js server/schema.sql server/migrer-depuis-supabase.js server/mot-de-passe.js server/courriel.js server/droits.js server/
COPY index.html app.css app.js progression.js seed.js logo.png ./
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000
USER node
EXPOSE 3000
CMD ["node", "server/index.js"]
