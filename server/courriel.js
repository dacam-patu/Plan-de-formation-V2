/* Envoi des e-mails par la boîte réglée dans l'application (⋯ → Administration).
   Port 465 = connexion chiffrée d'emblée ; autre port (587) = STARTTLS. */
'use strict';
const nodemailer = require('nodemailer');

function messageErreur(e) {
  if (e.code === 'EAUTH') return "la boîte a refusé l'adresse ou le mot de passe.";
  if (e.code === 'EENVELOPE') return 'le serveur de messagerie a refusé le destinataire.';
  if (['ECONNECTION', 'ETIMEDOUT', 'ESOCKET', 'EDNS', 'ECONNREFUSED', 'ENOTFOUND'].includes(e.code))
    return 'le serveur de messagerie est injoignable (vérifiez son nom et le port).';
  return e.message;
}

async function envoyer(cfg, { to, subject, text, replyTo }) {
  const port = Number(cfg.port) || 465;
  const transport = nodemailer.createTransport({
    host: cfg.host, port, secure: port === 465, requireTLS: port !== 465,
    auth: { user: cfg.user, pass: cfg.pass },
    connectionTimeout: 20000, greetingTimeout: 20000, socketTimeout: 30000
  });
  try {
    await transport.sendMail({ from: { name: 'Plan de formation', address: cfg.user }, to, subject, text, replyTo });
  } catch (e) { e.friendly = messageErreur(e); throw e; }
  finally { transport.close(); }
}

module.exports = { envoyer };
