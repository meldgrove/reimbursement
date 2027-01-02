/**
 * Every page of the staff's side: the sign-in, the admin area's frame and its
 * pages. Only routes/staff.ts imports this module, and only when one shows.
 */
export { AdminLayout } from "./admin-layout";
export { DevSignInPage, NoAccessPage, SignInPage } from "./sign-in-pages";
export { SettingsPage } from "@/admin/settings-page";
export { ClaimsPage } from "@/admin/claims/claims-page";
export { ClaimPage } from "@/admin/claims/claim-page";
export { RetryPage } from "@/admin/claims/retry-page";
export { DeleteClaimsPage } from "@/admin/claims/delete-page";
export { FormsPage } from "@/admin/forms/forms-page";
export { FormPage } from "@/admin/forms/form-page";
export { TemplatesPage } from "@/admin/templates/templates-page";
export { TemplatePage } from "@/admin/templates/template-page";
export { PrivacyNoticePage } from "@/admin/privacy/privacy-notice-page";
export { NewPrivacyNoticePage } from "@/admin/privacy/new-privacy-notice-page";
export { PrivacyNoticeVersionPage } from "@/admin/privacy/privacy-notice-version-page";
export { GeneralPage } from "@/admin/settings/general-page";
export { AppearancePage } from "@/admin/settings/appearance-page";
export { EmailPage } from "@/admin/settings/email-page";
export { UpdatesPage } from "@/admin/settings/updates-page";
export { SearchPage } from "@/admin/search-page";
