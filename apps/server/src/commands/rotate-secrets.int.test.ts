import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { overrideConfigForTests } from "../config";
import { getPool } from "../db/client";
import { parseKeys } from "../envelope";
import {
  defaultEmailSettings,
  loadEmailSettings,
  saveEmailSettings,
  SECRETS,
  secretOf,
  withSecret,
} from "../services/email-connection";
import { freshState } from "../test/back-office";
import { COMMANDS } from ".";

const [OLD, NEW] = [1, 2].map((byte) => Buffer.alloc(32, byte).toString("base64"));
const restore: (() => void)[] = [];
const useKeys = (value: string) => restore.push(overrideConfigForTests({ encryptionKeys: parseKeys(value) }));

async function rotate() {
  let output = "";
  const write = (text: unknown) => ((output += String(text)), true);
  const spies = [process.stdout, process.stderr].map((stream) =>
    vi.spyOn(stream, "write").mockImplementation(write),
  );
  try {
    const code = await COMMANDS.get("rotate-secrets")!.run([]);
    return { code, output };
  } finally {
    for (const spy of spies) spy.mockRestore();
  }
}

/** A secret in every field that holds one, sealed with the current key. */
async function seed() {
  let row = defaultEmailSettings();
  for (const name of SECRETS) row = withSecret(row, name, `synthetic-${name}`);
  await saveEmailSettings(row);
}
const opened = async () => {
  const row = await loadEmailSettings();
  return SECRETS.map((name) => secretOf(row, name));
};
const all = SECRETS.map((name) => `synthetic-${name}`);

describe("cli rotate-secrets", () => {
  beforeEach(freshState);
  afterEach(() => {
    while (restore.length) restore.pop()!();
  });

  it("names every column with sealed secrets", async () => {
    await seed();
    const { rows } = await getPool().query<{ count: string }>(
      `SELECT count(*) FROM information_schema.columns
       WHERE table_schema = 'public' AND column_name LIKE '%\\_sealed'`,
    );
    expect(Number(rows[0]!.count)).toBe(SECRETS.length);
  });

  it("moves saved secrets from the derived key to ENCRYPTION_KEY, then to the next key", async () => {
    await seed();
    expect(await rotate()).toMatchObject({
      code: 0,
      output: expect.stringContaining("ENCRYPTION_KEY is not set here"),
    });
    useKeys(OLD!);
    const { output } = await rotate();
    expect(output).toContain("Encrypted again: 3.");
    expect(output).not.toContain("not set");
    expect(await rotate()).toMatchObject({ code: 0, output: expect.stringContaining("Encrypted again: 0.") });
    useKeys(`${NEW},${OLD}`);
    expect(await rotate()).toMatchObject({ code: 0, output: expect.stringContaining("Encrypted again: 3.") });
    useKeys(NEW!);
    expect(await opened()).toEqual(all);
  });

  it("does not bring back the old key when a save keeps secrets read before the rotation", async () => {
    useKeys(OLD!);
    await seed();
    const read = await loadEmailSettings();
    useKeys(`${NEW},${OLD}`);
    await rotate();
    await saveEmailSettings({ ...read, replyToAddress: "finance@example.invalid" });
    useKeys(NEW!);
    expect(await opened()).toEqual(all);
  });

  it("reports what no key opens, and leaves it", async () => {
    useKeys(OLD!);
    await seed();
    useKeys(NEW!);
    const { code, output } = await rotate();
    expect(code).toBe(1);
    expect(output).toContain("Cannot be read: 1 in portal_emailsettings.smtp_password_sealed.");
    useKeys(OLD!);
    expect(await opened()).toEqual(all);
  });

  it("reports a damaged secret", async () => {
    await seed();
    await getPool().query(
      "UPDATE portal_emailsettings SET smtp_password_sealed = substr(smtp_password_sealed, 2)",
    );
    expect(await rotate()).toMatchObject({
      code: 1,
      output: expect.stringContaining("Cannot be read: 1 in portal_emailsettings.smtp_password_sealed."),
    });
  });
});
