import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { getDb } from "../db/client";
import { claims, drafts, formOwners, forms, type Form, type FormTemplate, type User } from "../db/schema";
import { FORM_EDITOR, TEMPLATE_ADMIN } from "../auth/roles";
import { createClaim, createForm, template as testTemplate } from "../test/fixtures";
import { createUser, resetDatabase } from "../test/helpers";
import { isOpen, withTemplate } from "../models";
import * as publication from "./publication";

/** Port of tests/test_publication.py. */
const COMPLETE = {
  name: "Werkstatt",
  slug: "werkstatt",
  values: { kst: "4711" },
  recipient: "finance@example.invalid",
  supportEmail: "team@example.invalid",
};

let template: FormTemplate;

beforeEach(async () => {
  await resetDatabase();
  template = await testTemplate();
});

/** Saves `form`, or a new one without it; rejects with the refusal (`code`, and `fields` per setting). */
async function saved(
  data: Parameters<typeof publication.saveForm>[1],
  person: User,
  options: { form?: Form; creationKey?: string } = {},
): Promise<Form> {
  const target = options.form
    ? { id: options.form.id }
    : { templateId: template.id, creationKey: options.creationKey ?? null };
  return (await publication.saveForm(person, data, target)).form;
}

const owners = async (form: Form) =>
  (await getDb().select().from(formOwners).where(eq(formOwners.formId, form.id))).map((row) => row.userId);

describe("publication", () => {
  it("saves a new draft with gaps, and its creator owns it", async () => {
    const editor = await createUser("editor", [FORM_EDITOR]);
    const form = await saved({ instructions: "Erste Notiz" }, editor);
    expect(form.status).toBe("draft");
    expect(form.name).toBe("New form");
    expect(form.slug.startsWith("new-form-")).toBe(true);
    expect(form.fieldValues).toEqual({ kst: "", ktr: "" });
    expect(await owners(form)).toEqual([editor.id]);
  });

  it("needs complete settings to publish", async () => {
    const admin = await createUser("admin", [TEMPLATE_ADMIN]);
    const refusal = await saved({ name: "Werkstatt", action: "publish" }, admin).catch((error) => error);
    expect(refusal.code).toBe("validation_error");
    expect(Object.keys(refusal.fields)).toEqual(
      expect.arrayContaining(["slug", "values.kst", "recipient", "supportEmail"]),
    );
    expect(await getDb().select().from(forms)).toHaveLength(0);
    const form = await saved({ ...COMPLETE, action: "publish" }, admin);
    expect(form.status).toBe("published");
    expect(isOpen(await withTemplate(form))).toBe(true);
  });

  it("checks internal values and the schedule when publishing", async () => {
    const admin = await createUser("admin", [TEMPLATE_ADMIN]);
    const refusal = await saved(
      {
        ...COMPLETE,
        values: { kst: "4711", ktr: "x".repeat(201) },
        opensAt: { date: "2099-01-02", time: "00:00" },
        closesAt: { date: "2099-01-01", time: "00:00" },
        action: "publish",
      },
      admin,
    ).catch((error) => error);
    expect(Object.keys(refusal.fields)).toEqual(expect.arrayContaining(["values.ktr", "closesAt"]));
  });

  it("returns a form to draft when unpublishing, and keeps its settings", async () => {
    const form = await createForm();
    const admin = await createUser("admin", [TEMPLATE_ADMIN]);
    const draft = await saved(
      { ...COMPLETE, slug: form.slug, values: { kst: "" }, recipient: "", action: "unpublish" },
      admin,
      { form },
    );
    expect(draft.status).toBe("draft");
    expect(draft.fieldValues.kst).toBe("");
    expect(await owners(draft)).toEqual([]);
  });

  it("refuses unknown actions, and keeps the status without one", async () => {
    const form = await createForm();
    const admin = await createUser("admin", [TEMPLATE_ADMIN]);
    const data = { ...COMPLETE, slug: form.slug };
    await expect(saved({ ...data, action: "delete" as never }, admin, { form })).rejects.toMatchObject({
      status: 400,
      code: "refused",
    });
    expect((await saved(data, admin, { form })).status).toBe("published");
  });

  it("closes an archived form and gives up the start page", async () => {
    const form = await createForm({ primary: true });
    const admin = await createUser("admin", [TEMPLATE_ADMIN]);
    // An archived form keeps gaps like a draft.
    const archived = await saved(
      { ...COMPLETE, slug: form.slug, values: { kst: "" }, primary: true, action: "archive" },
      admin,
      { form },
    );
    expect(archived.status).toBe("archived");
    expect(archived.fieldValues.kst).toBe("");
    expect(archived.primary).toBe(false);
    expect(isOpen(await withTemplate(archived))).toBe(false);
    const data = { ...COMPLETE, slug: form.slug };
    expect((await saved(data, admin, { form })).status).toBe("archived");
    expect((await saved({ ...data, action: "unarchive" }, admin, { form })).status).toBe("draft");
  });

  it("sets archived forms back to drafts, and counts the forms that changed", async () => {
    const form = await createForm({ primary: true });
    const admin = await createUser("admin", [TEMPLATE_ADMIN]);
    const editor = await createUser("editor", [FORM_EDITOR]);
    const current = async () => (await getDb().select().from(forms).where(eq(forms.id, form.id)))[0]!;
    expect(await publication.setArchived(editor, [form.id], true)).toBe(0);
    expect(await publication.setArchived(admin, [form.id], true)).toBe(1);
    expect(await current()).toMatchObject({ status: "archived", primary: false });
    expect(await publication.setArchived(admin, [form.id], true)).toBe(0);
    expect(await publication.setArchived(admin, [form.id], false)).toBe(1);
    expect((await current()).status).toBe("draft");
    expect(await publication.setArchived(admin, [form.id], false)).toBe(0);
  });

  it("updates the form a retried first save made, only for people who manage it", async () => {
    const editor = await createUser("editor", [FORM_EDITOR]);
    const other = await createUser("other", [FORM_EDITOR]);
    const target = { templateId: template.id, creationKey: randomUUID() };
    const first = await publication.saveForm(editor, { name: "Erst" }, target);
    const retry = await publication.saveForm(editor, { name: "Zweit" }, target);
    expect([first.created, retry.created]).toEqual([true, false]);
    expect([retry.form.id, retry.form.name]).toEqual([first.form.id, "Zweit"]);
    await expect(publication.saveForm(other, { name: "Fremd" }, target)).rejects.toThrow();
    // A retry needs only its key; a new form needs a template that exists.
    const unknown = { templateId: template.id + 1000, creationKey: target.creationKey };
    expect((await publication.saveForm(editor, { name: "Dritt" }, unknown)).form.id).toBe(first.form.id);
    await expect(
      publication.saveForm(editor, {}, { ...unknown, creationKey: randomUUID() }),
    ).rejects.toMatchObject({ status: 404, message: "No template has this ID." });
    expect(await getDb().select().from(forms)).toHaveLength(1);
  });

  it("saves only forms the person manages, and keeps their owners", async () => {
    const editor = await createUser("editor", [FORM_EDITOR]);
    const other = await createUser("other", [FORM_EDITOR]);
    const admin = await createUser("admin", [TEMPLATE_ADMIN]);
    const form = await saved(COMPLETE, editor);
    expect(await owners(await saved(COMPLETE, editor, { form }))).toEqual([editor.id]);
    expect(await owners(await saved(COMPLETE, admin, { form }))).toEqual([editor.id]);
    await expect(saved(COMPLETE, other, { form })).rejects.toMatchObject({ status: 404 });
  });

  it("lets only template admins delete, and only forms without claims or drafts", async () => {
    const admin = await createUser("admin", [TEMPLATE_ADMIN]);
    const editor = await createUser("editor", [FORM_EDITOR]);
    const form = await createForm();
    const claim = await createClaim(form);
    await getDb()
      .insert(drafts)
      .values({ formId: form.id, sessionHash: "x", tokenHash: "y", revision: "0000000000000000" });
    expect(await publication.mayDelete(admin, form)).toBe(false);
    form.status = "draft";
    expect(await publication.mayDelete(admin, form)).toBe(false);
    await getDb().delete(claims).where(eq(claims.id, claim.id));
    expect(await publication.mayDelete(admin, form)).toBe(false);
    await getDb().delete(drafts).where(eq(drafts.formId, form.id));
    expect(await publication.mayDelete(admin, form)).toBe(true);
    expect(await publication.mayDelete(editor, form)).toBe(false);
    form.status = "archived";
    expect(await publication.mayDelete(admin, form)).toBe(true);
  });

  it("hands the start page over to the form marked last", async () => {
    const admin = await createUser("admin", [TEMPLATE_ADMIN]);
    const current = await createForm({ slug: "allgemein", name: "Allgemein", primary: true });
    const form = await createForm();
    await saved({ ...COMPLETE, slug: form.slug, primary: true }, admin, { form });
    const rows = await getDb().select({ slug: forms.slug, primary: forms.primary }).from(forms);
    expect(Object.fromEntries(rows.map((row) => [row.slug, row.primary]))).toEqual({
      [current.slug]: false,
      [form.slug]: true,
    });
  });
});
