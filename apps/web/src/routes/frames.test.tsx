import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { APP_NAME, REPOSITORY_URL } from "@reimbursements/shared/constants";
import { ADMIN, SUPERADMIN, mockApi, renderApp, testMeta } from "@/test-utils";

afterEach(() => vi.unstubAllGlobals());

describe("participant pages", () => {
  it("show the app, a skip link and the operator's footer in the app language", async () => {
    mockApi({
      "/api/v1/meta": {
        body: testMeta({ operator: "Example e. V.", legalUrl: "https://example.invalid/impressum" }),
      },
    });
    renderApp("/datenschutz");
    expect(await screen.findByText("Zum Inhalt")).toHaveAttribute("href", "#main");
    const brand = screen.getByRole("banner");
    expect(brand).toHaveTextContent(APP_NAME);
    expect(brand.querySelector("[data-app-tile]")).toBeInTheDocument();
    expect(screen.getByText("Example e. V.")).toBeInTheDocument();
    expect(screen.getByText("Impressum")).toHaveAttribute("href", "https://example.invalid/impressum");
    expect(screen.getByText("Datenschutz")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Quellcode" })).toHaveAttribute("href", REPOSITORY_URL);
  });

  it("keeps a custom favicon and accent until the operator restores the defaults", async () => {
    const icon = document.createElement("link");
    icon.rel = "icon";
    document.head.append(icon);
    try {
      const settings = {
        ...testMeta().settings,
        faviconDigest: "custom",
        faviconType: "image/png",
        accentColor: "#ffff00",
      };
      mockApi({ "/api/v1/meta": { body: testMeta({ settings }) } });
      const { queryClient } = renderApp("/");
      await waitFor(() => expect(icon).toHaveAttribute("href", "/favicon/custom/"));
      expect(icon.type).toBe("image/png");
      expect(document.getElementById("reimbursements-accent")).toHaveTextContent("--mg-accent: #ffff00;");
      queryClient.setQueryData(["meta"], testMeta());
      await waitFor(() => expect(icon).toHaveAttribute("href", "/favicon.svg"));
      expect(icon.type).toBe("image/svg+xml");
      expect(document.getElementById("reimbursements-accent")).toBeNull();
    } finally {
      icon.remove();
    }
  });

  it("follow an English app language", async () => {
    mockApi({ "/api/v1/meta": { body: testMeta({ settings: { ...testMeta().settings, language: "en" } }) } });
    renderApp("/");
    expect(await screen.findByText("Skip to content")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Source code" })).toHaveAttribute("href", REPOSITORY_URL);
  });
});

describe("admin area", () => {
  it("sends people without a session to the operator's sign-in page", async () => {
    mockApi({ "/api/v1/meta": { body: testMeta({ operator: "Example Org" }) } });
    const { router } = renderApp("/admin/forms");
    expect(await screen.findByText("Sign in with Keycloak")).toBeInTheDocument();
    expect(screen.getByText("With the account of Example Org.")).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: /Meldgrove/ })[0]).toHaveAttribute("href", REPOSITORY_URL);
    await waitFor(() => expect(router.state.location.pathname).toBe("/admin/login"));
    expect(router.state.location.search).toMatchObject({ next: "/admin/forms" });
  });

  it("opens a separate administration sidebar and returns to the filtered list", async () => {
    const user = userEvent.setup();
    mockApi({ "/api/v1/meta": { body: testMeta({ user: SUPERADMIN }) } });
    const { router } = renderApp("/admin/claims?status=archived");
    const enter = await screen.findByRole("link", { name: "Open the administration" });
    expect(screen.getByRole("link", { name: "Reimbursements" })).toHaveAttribute("href", "/admin/claims");
    expect(screen.getByRole("link", { name: "Forms" })).toBeInTheDocument();
    expect(screen.queryByText("General")).toBeNull();
    expect(screen.queryByText(SUPERADMIN.email)).toBeNull();
    await user.click(enter);
    const sidebar = within(await screen.findByRole("navigation", { name: "Administration" }));
    for (const label of ["General", "Email", "Templates", "Privacy notice", "Updates"]) {
      expect(sidebar.getByRole("link", { name: label })).toBeInTheDocument();
    }
    await user.click(screen.getByRole("link", { name: "Close the administration" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/admin/claims"));
    expect(router.state.location.search).toMatchObject({ status: "archived" });
  });

  it("keeps the operator pages out of template admins' navigation", async () => {
    mockApi({ "/api/v1/meta": { body: testMeta({ user: { ...ADMIN, name: ADMIN.email } }) } });
    renderApp("/admin/general");
    const sidebar = within(await screen.findByRole("navigation", { name: "Administration" }));
    expect(sidebar.getByRole("link", { name: "Templates" })).toBeInTheDocument();
    expect(sidebar.queryByRole("link", { name: "Email" })).toBeNull();
    expect(sidebar.queryByRole("link", { name: "Updates" })).toBeNull();
    expect(screen.getByRole("button", { name: "Account" })).toBeInTheDocument();
    expect(screen.queryByText(ADMIN.email)).toBeNull();
    expect(screen.getByRole("link", { name: "Close the administration" })).toHaveAttribute(
      "href",
      "/admin/claims",
    );
  });

  it.each(["email", "updates"])("keeps template admins off the %s page", async (page) => {
    const { calls } = mockApi({ "/api/v1/meta": { body: testMeta({ user: ADMIN }) } });
    const { router } = renderApp(`/admin/${page}`);
    await waitFor(() => expect(router.state.location.pathname).toBe("/admin/claims"));
    expect(calls.some((request) => /\/admin\/(settings\/email|updates)/.test(request.url))).toBe(false);
  });

  it("shows account details and the source link on the person's settings page", async () => {
    const accountUrl = "https://example.invalid/account";
    mockApi({ "/api/v1/meta": { body: testMeta({ user: SUPERADMIN, accountUrl }) } });
    renderApp("/admin/settings");
    const page = within(await screen.findByRole("main"));
    expect(await page.findByText(`${SUPERADMIN.email} · Superadmin`)).toBeInTheDocument();
    expect(page.getByRole("link", { name: "Manage account" })).toHaveAttribute("href", accountUrl);
    expect(page.getByRole("link", { name: /GitHub/ })).toHaveAttribute("href", REPOSITORY_URL);
  });

  it("keeps form editors out of administration", async () => {
    mockApi({
      "/api/v1/meta": {
        body: testMeta({ user: { ...ADMIN, isTemplateAdmin: false, roles: ["Formular-Editoren"] } }),
      },
    });
    const { router } = renderApp("/admin/general");
    await waitFor(() => expect(router.state.location.pathname).toBe("/admin/claims"));
    expect(screen.queryByRole("link", { name: "Open the administration" })).toBeNull();
  });
});
