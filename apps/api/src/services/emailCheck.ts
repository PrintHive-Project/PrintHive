import { promises as dns } from 'dns';
import { HttpError } from '../http';

/**
 * Prüft, ob eine E-Mail-Adresse echt sein kann:
 * 1. gültiges Format
 * 2. keine Wegwerf-Adresse
 * 3. die Domain hat einen MX-Eintrag im DNS, kann also wirklich E-Mails empfangen
 * Ob das Postfach selbst existiert, zeigt erst der Bestätigungscode.
 */

// Bekannte Anbieter von Wegwerf-Adressen
const DISPOSABLE_DOMAINS = new Set([
  '10minutemail.com', '10minutemail.net', '20minutemail.com', 'burnermail.io', 'discard.email',
  'dispostable.com', 'emailondeck.com', 'fakeinbox.com', 'getairmail.com', 'getnada.com',
  'guerrillamail.com', 'guerrillamail.de', 'guerrillamail.net', 'guerrillamail.org', 'grr.la',
  'jetable.org', 'mail-temp.com', 'mailcatch.com', 'maildrop.cc', 'mailinator.com', 'mailinator.net',
  'mailnesia.com', 'mintemail.com', 'mohmal.com', 'mytemp.email', 'sharklasers.com', 'spam4.me',
  'spamgourmet.com', 'temp-mail.io', 'temp-mail.org', 'tempail.com', 'tempmail.com', 'tempmail.net',
  'tempmailo.com', 'tempr.email', 'throwawaymail.com', 'trashmail.com', 'trashmail.de', 'trashmail.net',
  'wegwerfemail.de', 'yopmail.com', 'yopmail.fr', 'yopmail.net',
]);

const LOCAL_PART = /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/i;
const DOMAIN = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+([a-z]{2,63}|xn--[a-z0-9-]{2,59})$/i;

const NO_MAIL_CODES = new Set(['ENOTFOUND', 'ENODATA', 'ENONAME', 'NXDOMAIN']);

/** Liefert die normalisierte Adresse oder wirft einen HttpError mit verständlicher Meldung. */
export async function checkRealEmail(raw: unknown): Promise<string> {
  const email = String(raw ?? '').trim().toLowerCase();
  const at = email.lastIndexOf('@');
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);

  if (at < 1 || email.length > 254 || local.length > 64 || !LOCAL_PART.test(local) || !DOMAIN.test(domain)) {
    throw new HttpError(400, 'INVALID_EMAIL', 'Bitte gib eine gültige E-Mail-Adresse ein.');
  }

  if (DISPOSABLE_DOMAINS.has(domain) || [...DISPOSABLE_DOMAINS].some((d) => domain.endsWith('.' + d))) {
    throw new HttpError(400, 'DISPOSABLE_EMAIL', 'Wegwerf-E-Mail-Adressen sind nicht erlaubt.');
  }

  let records: { exchange: string }[];
  try {
    records = await dns.resolveMx(domain);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code ?? '';
    if (NO_MAIL_CODES.has(code)) records = [];
    else throw new HttpError(503, 'EMAIL_CHECK_UNAVAILABLE', 'Die E-Mail-Adresse kann gerade nicht geprüft werden. Bitte versuche es später noch einmal.');
  }

  // "Null MX" (RFC 7505): Die Domain erklärt ausdrücklich, dass sie keine E-Mails annimmt
  const usable = records.filter((r) => r.exchange && r.exchange !== '.');
  if (usable.length === 0) {
    throw new HttpError(400, 'EMAIL_DOMAIN_NO_MAIL', `Die Domain „${domain}“ kann keine E-Mails empfangen. Bitte prüfe die Schreibweise.`);
  }

  return email;
}
