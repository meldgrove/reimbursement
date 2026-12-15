import type { Context } from "hono";
import { and, eq, sql } from "drizzle-orm";
import { config } from "../config";
import { sessions, users } from "../db/schema";
import { atomic, isUniqueViolation, q } from "../db/tx";
import { startSession } from "./session";
import { logger } from "../logger";
import { assign, FORM_EDITOR, TEMPLATE_ADMIN, type RoleName } from "./roles";

/**
 * Who signs in to the admin area (portal/auth.py of the Django version). The
 * provider proves who someone is and, with its groups, what they may do:
 * KEYCLOAK_ADMIN_GROUP makes a template admin, KEYCLOAK_EDITOR_GROUP a form
 * editor. Superadmins also have template access. Roles come only from the
 * verified groups of each sign-in. People are keyed by the provider's
 * subject (Django's `username`). Their name and email follow the provider.
 */

export type Claims = Record<string, unknown>;

/** The sign-in cannot go on: the person is not let in. The message stays in the log. */
export class SignInRefused extends Error {
  constructor(readonly reason: "unverified_email" | "no_portal_group" | "inactive_user") {
    super(reason);
    this.name = "SignInRefused";
  }
}

export function emailVerified(claims: Claims): boolean {
  const value = claims.email_verified;
  if (typeof value === "string") return value.trim().toLowerCase() === "true";
  return value === true;
}

/** The roles the claimed groups grant. */
function access(claims: Claims) {
  const raw = claims[config().OIDC_GROUPS_CLAIM];
  const claimed = new Set(
    Array.isArray(raw) ? raw.filter((group): group is string => typeof group === "string") : [],
  );
  const granted = new Set<RoleName>();
  const configured = config().KEYCLOAK_SUPERADMIN_GROUP;
  const superadminGroup = configured && claimed.has(configured) ? configured : undefined;
  if (superadminGroup || claimed.has(config().KEYCLOAK_ADMIN_GROUP)) granted.add(TEMPLATE_ADMIN);
  if (claimed.has(config().KEYCLOAK_EDITOR_GROUP)) granted.add(FORM_EDITOR);
  return { granted, superadminGroup };
}

const text = (value: unknown, length: number) => (typeof value === "string" ? value : "").slice(0, length);

/**
 * Record group changes and start the session under the same user lock.
 * A concurrent sign-in that loses the installation group must also end
 * the elevated session, even when it arrives during account creation.
 */
export async function signInWithClaims(c: Context, claims: Claims, idToken: string) {
  if (!emailVerified(claims) || !claims.email) {
    logger.warn({ code: "unverified_email" }, "admin_login_denied");
    throw new SignInRefused("unverified_email");
  }
  const { granted, superadminGroup } = access(claims);
  const subject = String(claims.sub);
  if (granted.size === 0) {
    // A verified sign-in without a role also ends access in the person's other browsers.
    await atomic(async () => {
      const [existing] = await q()
        .select({ id: users.id })
        .from(users)
        .where(eq(users.username, subject))
        .for("no key update");
      if (existing)
        await q()
          .delete(sessions)
          .where(and(eq(sessions.kind, "admin"), eq(sessions.userId, existing.id)));
    });
    logger.warn({ code: "no_portal_group" }, "admin_login_denied");
    throw new SignInRefused("no_portal_group");
  }
  const values = {
    email: text(claims.email, 254),
    firstName: text(claims.given_name, 150),
    lastName: text(claims.family_name, 150),
  };
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await atomic(async () => {
        let [user] = await q().select().from(users).where(eq(users.username, subject)).for("no key update");
        if (!user) {
          [user] = await q()
            .insert(users)
            .values({ username: subject, ...values })
            .returning();
        } else {
          if (!user.isActive) throw new SignInRefused("inactive_user");
          [user] = await q().update(users).set(values).where(eq(users.id, user.id)).returning();
        }
        if (!superadminGroup) {
          await q()
            .delete(sessions)
            .where(
              and(
                eq(sessions.userId, user!.id),
                eq(sessions.kind, "admin"),
                sql`${sessions.data} ? 'superadminGroup'`,
              ),
            );
        }
        await assign(user!, granted);
        return startSession(c, user!, idToken, superadminGroup);
      });
    } catch (error) {
      // Two first sign-ins of one person at once: the second finds the first's user.
      if (attempt === 0 && isUniqueViolation(error)) continue;
      throw error;
    }
  }
}
