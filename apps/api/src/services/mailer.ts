import nodemailer from 'nodemailer';
import { config } from '../config';
import { HttpError } from '../http';

const transporter = config.smtp.host
  ? nodemailer.createTransport({
      host: config.smtp.host,
      port: config.smtp.port,
      secure: config.smtp.secure,
      auth: config.smtp.user ? { user: config.smtp.user, pass: config.smtp.pass } : undefined,
    })
  : null;

export const mailConfigured = transporter !== null;

/** Schickt den 6-stelligen Bestätigungscode an die Adresse. */
export async function sendVerificationCode(to: string, name: string, code: string, purpose: 'register' | 'change_email'): Promise<void> {
  const action = purpose === 'register' ? 'deine Registrierung bei PrintHive' : 'deine neue E-Mail-Adresse bei PrintHive';
  const minutes = config.auth.codeMinutes;

  if (!transporter) {
    if (config.env === 'production') {
      throw new HttpError(503, 'MAIL_NOT_CONFIGURED', 'Der E-Mail-Versand ist gerade nicht verfügbar.');
    }
    // Entwicklung ohne SMTP: Code nur in der Konsole anzeigen
    console.log(`\n[Mail] SMTP ist nicht eingerichtet. Bestätigungscode für ${to}: ${code}\n`);
    return;
  }

  try {
    await transporter.sendMail({
      from: config.smtp.from,
      to,
      subject: `Dein PrintHive-Bestätigungscode: ${code}`,
      text:
        `Hallo ${name},\n\n` +
        `dein Code für ${action} lautet:\n\n    ${code}\n\n` +
        `Der Code ist ${minutes} Minuten gültig. Wenn du das nicht warst, kannst du diese E-Mail ignorieren.\n\n` +
        `Dein PrintHive-Team`,
      html:
        `<p>Hallo ${escapeHtml(name)},</p>` +
        `<p>dein Code für ${action} lautet:</p>` +
        `<p style="font-size:28px;font-weight:bold;letter-spacing:6px;font-family:monospace">${code}</p>` +
        `<p>Der Code ist ${minutes} Minuten gültig. Wenn du das nicht warst, kannst du diese E-Mail ignorieren.</p>` +
        `<p>Dein PrintHive-Team</p>`,
    });
  } catch (err) {
    console.error('[Mail] Versand fehlgeschlagen:', err);
    const rejected = (err as { responseCode?: number }).responseCode;
    if (rejected && rejected >= 550 && rejected < 560) {
      throw new HttpError(400, 'EMAIL_REJECTED', 'An diese E-Mail-Adresse kann nicht zugestellt werden. Bitte prüfe die Schreibweise.');
    }
    throw new HttpError(503, 'MAIL_SEND_FAILED', 'Die Bestätigungs-E-Mail konnte nicht gesendet werden. Bitte versuche es später noch einmal.');
  }
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}
