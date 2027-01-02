import { createRoute, redirect } from "@tanstack/react-router";
import { staffPage } from "@/routes/staff";
import { adminRoute, requireSuperadmin, requireTemplateAdmin } from "@/routes/admin";
import { editorKey } from "./forms/editor-key";
import type { ClaimsSearch, FormsSearch } from "./api";

/**
 * The admin area's pages, all in the app frame (routes/admin.tsx). Claims and
 * Forms for staff, administration for template admins and integration
 * settings for superadmins. The server checks each role. Lists keep their filters
 * in the address, as Django's change lists did.
 */

const text = (value: unknown) => (typeof value === "string" && value ? value : undefined);
const digits = (value: unknown) =>
  typeof value === "number"
    ? String(value)
    : typeof value === "string" && /^\d+$/.test(value)
      ? value
      : undefined;
const page = (value: unknown) => {
  const number = Number(value);
  return Number.isInteger(number) && number > 1 ? number : undefined;
};

/** /admin opens the start page, Claims ("G then O"). */
export const adminIndexRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: "/admin",
  beforeLoad: () => {
    throw redirect({ to: "/admin/claims" });
  },
});

export const claimsRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: "/admin/claims",
  validateSearch: (search: Record<string, unknown>): ClaimsSearch => ({
    status: text(search.status),
    form: digits(search.form),
    q: text(search.q),
    year: digits(search.year),
    month: digits(search.month),
    day: digits(search.day),
    page: page(search.page),
  }),
  component: staffPage("ClaimsPage"),
});

export const deleteClaimsRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: "/admin/claims/delete",
  validateSearch: (search: Record<string, unknown>): { ids?: string } => ({ ids: text(search.ids) }),
  beforeLoad: requireTemplateAdmin,
  component: staffPage("DeleteClaimsPage"),
});

export const claimRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: "/admin/claims/$claimId",
  component: staffPage("ClaimPage"),
});

export const retryRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: "/admin/claims/$claimId/retry",
  beforeLoad: requireTemplateAdmin,
  component: staffPage("RetryPage"),
});

export const formsRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: "/admin/forms",
  validateSearch: (search: Record<string, unknown>): FormsSearch => ({
    status: text(search.status),
    primary: search.primary === "1" || search.primary === "0" ? search.primary : undefined,
    template: digits(search.template),
    q: text(search.q),
    page: page(search.page),
  }),
  component: staffPage("FormsPage"),
});

/**
 * A form's editor; "new" chooses a template first (`?template=`). A new form
 * keeps its editor when the first save gives it an address of its own, so
 * nothing typed meanwhile is lost (`editorKey`).
 */
export const formRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: "/admin/forms/$formId",
  validateSearch: (search: Record<string, unknown>): { template?: number } => ({
    template: digits(search.template) ? Number(digits(search.template)) : undefined,
  }),
  remountDeps: ({ params, search }) => editorKey(params.formId, search.template),
  component: staffPage("FormPage"),
});

export const templatesRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: "/admin/templates",
  validateSearch: (search: Record<string, unknown>): { q?: string } => ({ q: text(search.q) }),
  beforeLoad: requireTemplateAdmin,
  component: staffPage("TemplatesPage"),
});

export const newTemplateRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: "/admin/templates/new",
  beforeLoad: requireTemplateAdmin,
  component: staffPage("TemplatePage"),
});

/** A template; form editors may open it read-only (links from 0.4 and from their forms), as in Django. */
export const templateRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: "/admin/templates/$templateId",
  component: staffPage("TemplatePage"),
});

export const privacyNoticeRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: "/admin/privacy-notice",
  beforeLoad: requireTemplateAdmin,
  component: staffPage("PrivacyNoticePage"),
});

export const newPrivacyNoticeRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: "/admin/privacy-notice/new",
  beforeLoad: requireTemplateAdmin,
  component: staffPage("NewPrivacyNoticePage"),
});

export const privacyNoticeVersionRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: "/admin/privacy-notice/$noticeId",
  beforeLoad: requireTemplateAdmin,
  component: staffPage("PrivacyNoticeVersionPage"),
});

export const generalRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: "/admin/general",
  beforeLoad: requireTemplateAdmin,
  component: staffPage("GeneralPage"),
});

export const emailRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: "/admin/email",
  beforeLoad: requireSuperadmin,
  component: staffPage("EmailPage"),
});

export const appearanceRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: "/admin/appearance",
  beforeLoad: requireTemplateAdmin,
  component: staffPage("AppearancePage"),
});

export const updatesRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: "/admin/updates",
  beforeLoad: requireSuperadmin,
  component: staffPage("UpdatesPage"),
});

export const settingsRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: "/admin/settings",
  component: staffPage("SettingsPage"),
});

export const searchRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: "/admin/search",
  validateSearch: (search: Record<string, unknown>): { q?: string } => ({ q: text(search.q) }),
  component: staffPage("SearchPage"),
});

export const adminRoutes = [
  adminIndexRoute,
  claimsRoute,
  deleteClaimsRoute,
  claimRoute,
  retryRoute,
  formsRoute,
  formRoute,
  templatesRoute,
  newTemplateRoute,
  templateRoute,
  privacyNoticeRoute,
  newPrivacyNoticeRoute,
  privacyNoticeVersionRoute,
  generalRoute,
  emailRoute,
  appearanceRoute,
  updatesRoute,
  settingsRoute,
  searchRoute,
] as const;
