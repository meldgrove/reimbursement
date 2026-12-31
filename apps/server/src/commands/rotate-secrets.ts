import { config } from "../config";
import { getPool } from "../db/client";
import { storedSecrets } from "../encryption";
import { describeRotation, rotateSecrets, type SecretColumn } from "../rotate-secrets";
import { registerCommand, UsageError } from "./registry";

/** Every column with values of `seal`. */
const SECRETS: SecretColumn[] = [
  { table: "portal_emailsettings", column: "mailersend_token_sealed" },
  { table: "portal_emailsettings", column: "webhook_secret_sealed" },
  { table: "portal_emailsettings", column: "smtp_password_sealed" },
];

registerCommand("rotate-secrets", {
  usage: "rotate-secrets                          encrypt saved secrets again with the first ENCRYPTION_KEY",
  run: async (args) => {
    if (args.length > 0) throw new UsageError("rotate-secrets takes no arguments.");
    const { lines, done } = describeRotation(await rotateSecrets(getPool(), SECRETS, storedSecrets));
    if (config().encryptionKeys.length === 0)
      process.stderr.write(
        "ENCRYPTION_KEY is not set here, so the key still comes from AUTH_SECRET or DJANGO_SECRET_KEY: do not change those. If .env sets it, compose.yaml is older than this release.\n",
      );
    (done ? process.stdout : process.stderr).write(`${lines.join("\n")}\n`);
    return done ? 0 : 1;
  },
});
