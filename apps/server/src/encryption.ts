/**
 * Secrets that admins enter, such as an email provider's API token, encrypted at rest.
 *
 * ENCRYPTION_KEY encrypts them when it is set: the first of its keys, every one decrypts.
 * The key that the Django version and earlier releases derived from the app's secret
 * (HKDF-SHA256, no salt) always opens too, and encrypts while there is no ENCRYPTION_KEY:
 * DJANGO_SECRET_KEY's when it is set, otherwise AUTH_SECRET's. How to change a key:
 * docs/deployment.md, Change the encryption key.
 *
 * Also reads Fernet, the format of the Django version. A new format is read by one release
 * before a later one writes it, so a rollback can read everything.
 */
import { hkdfSync } from "node:crypto";
import { config } from "./config";
import { envelope, FORMATS } from "./envelope";
import { fernet } from "./fernet";

const PURPOSE = "reimbursements: secrets entered in the admin area";

const secrets = envelope({ ...FORMATS, fernet }, "v2");

function keyOf(secret: string): Buffer {
  return Buffer.from(hkdfSync("sha256", Buffer.from(secret, "utf8"), Buffer.alloc(0), PURPOSE, 32));
}

function keys(): Buffer[] {
  const settings = config();
  const derived = new Set([settings.DJANGO_SECRET_KEY, settings.AUTH_SECRET]);
  return [...settings.encryptionKeys, ...[...derived].filter((secret) => secret !== undefined).map(keyOf)];
}

/** `value` encrypted with the first key; empty stays empty. */
export function seal(value: string): string {
  return value ? secrets.encrypt(keys(), value) : "";
}

/** The value `seal` encrypted: "" for empty, null when no key opens it. */
export function unseal(sealed: string): string | null {
  if (!sealed) return "";
  try {
    return secrets.decrypt(keys(), sealed);
  } catch {
    return null;
  }
}

/** What `rotate-secrets` needs: a value of the first key and the current format stays as it is. */
export const storedSecrets = {
  isSealed: secrets.isSealed,
  renew: (sealed: string) => secrets.renew(keys(), sealed),
};
