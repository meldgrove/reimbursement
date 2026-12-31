// The encryption cases of tests/test_email_settings.py of the Django version, and the
// proof that values the Django version sealed still open.
import { afterEach, describe, expect, it } from "vitest";
import { overrideConfigForTests } from "./config";
import { seal, storedSecrets, unseal } from "./encryption";
import { envelope, FORMATS, parseKeys } from "./envelope";
import examples from "./envelope-vectors.json" with { type: "json" };

/** The secret the Django fixtures below were sealed with (`uv run python` in the Django version). */
const DJANGO_SECRET = "django-secret-for-interop-fixtures-0123456789abcdefghijklmnop";
/** encryption.seal("mlsn.synthetic-token") of the Django version. */
const DJANGO_TOKEN =
  "gAAAAABrBBeazEKztfYSwN00TSB9PkGlanP11XGbVwGHp0wK4qpBALkJnxMl1yFm3Yp8Pn2sUWRLkZaH-4zuizGdntS4BdZNUW8ZCu7jp2TwRBQ9TA-efy4=";
/** encryption.seal("pässword ✓ ") of the Django version. */
const DJANGO_NON_ASCII =
  "gAAAAABrBBea_lXghMZ5DoYzpeHnbPEAW_aYfufRkhGRbbPdpD0vu1tFlCeGRARVjV0LXL_Mev0OlTaHawX_jKJUVWVnh3F3Tw==";

let restore: (() => void) | undefined;
afterEach(() => {
  restore?.();
  restore = undefined;
});

const [OLD, NEW] = [1, 2].map((byte) => Buffer.alloc(32, byte).toString("base64"));

function secrets(authSecret: string, djangoSecretKey?: string, encryptionKey?: string) {
  restore?.();
  restore = overrideConfigForTests({
    AUTH_SECRET: authSecret,
    DJANGO_SECRET_KEY: djangoSecretKey,
    encryptionKeys: encryptionKey ? parseKeys(encryptionKey) : [],
  });
}

describe("sealed secrets", () => {
  it("opens a value that was wrapped into lines", () => {
    secrets("auth", DJANGO_SECRET);
    expect(unseal(`${DJANGO_TOKEN.slice(0, 76)}\n${DJANGO_TOKEN.slice(76)}\n`)).toBe("mlsn.synthetic-token");
  });

  it("open only with the secret key or its fallback", () => {
    secrets("test-secret-test-secret-test-secret-test-secret-1234");
    const sealed = seal("mlsn.synthetic-token");
    expect(sealed).not.toContain("synthetic");
    expect(unseal(sealed)).toBe("mlsn.synthetic-token");
    expect(seal("")).toBe("");
    expect(unseal("")).toBe("");
    secrets("another-secret-key-".repeat(4));
    expect(unseal(sealed)).toBeNull();
    // DJANGO_SECRET_KEY beside a new AUTH_SECRET opens what the old secret sealed.
    secrets("another-secret-key-".repeat(4), "test-secret-test-secret-test-secret-test-secret-1234");
    expect(unseal(sealed)).toBe("mlsn.synthetic-token");
  });

  it("seal with DJANGO_SECRET_KEY when it is set, and open what AUTH_SECRET sealed", () => {
    secrets("another-secret-key-".repeat(4));
    const before = seal("mlsn.before");
    secrets("another-secret-key-".repeat(4), DJANGO_SECRET);
    expect(unseal(before)).toBe("mlsn.before");
    const replaced = seal("mlsn.replaced-token");
    secrets(DJANGO_SECRET);
    expect(unseal(replaced)).toBe("mlsn.replaced-token");
  });

  it("move from the derived key to ENCRYPTION_KEY, and to the next one", () => {
    secrets(DJANGO_SECRET, undefined, OLD);
    expect(unseal(DJANGO_TOKEN)).toBe("mlsn.synthetic-token");
    const own = storedSecrets.renew(DJANGO_TOKEN);
    // Independent of the session secret from here on.
    secrets("another-secret-key-".repeat(4), undefined, `${NEW},${OLD}`);
    expect(unseal(own)).toBe("mlsn.synthetic-token");
    const next = storedSecrets.renew(own);
    expect(storedSecrets.renew(next)).toBe(next);
    secrets("another-secret-key-".repeat(4), undefined, NEW);
    expect(unseal(next)).toBe("mlsn.synthetic-token");
    expect(unseal(own)).toBeNull();
  });

  it("open in every format of the other Meldgrove apps, and are written in the one earlier releases read", () => {
    for (const { key, plain, stored } of examples.vectors) {
      secrets(DJANGO_SECRET, undefined, key);
      expect(unseal(stored)).toBe(plain);
    }
    expect(seal("secret")).toMatch(/^gAAAA/);
    secrets(DJANGO_SECRET, undefined, `${NEW},${OLD}`);
    expect(unseal(envelope(FORMATS, "v2").encrypt(parseKeys(OLD!), "later"))).toBe("later");
  });

  it("open what the Django version sealed with the same secret", () => {
    secrets(DJANGO_SECRET);
    expect(unseal(DJANGO_TOKEN)).toBe("mlsn.synthetic-token");
    expect(unseal(DJANGO_NON_ASCII)).toBe("pässword ✓ ");
    secrets("another-secret-key-".repeat(4));
    expect(unseal(DJANGO_TOKEN)).toBeNull();
  });

  it("are unreadable, not an error, when damaged", () => {
    secrets(DJANGO_SECRET);
    expect(unseal(`${DJANGO_TOKEN.slice(0, -6)}AAAAA=`)).toBeNull();
    expect(unseal("not a token")).toBeNull();
    expect(unseal("gAAAAAä")).toBeNull();
    expect(unseal("v9:from-the-future")).toBeNull();
  });
});
