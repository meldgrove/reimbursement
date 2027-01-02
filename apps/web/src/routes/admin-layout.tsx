import { useEffect } from "react";
import { Link, Outlet, useRouter, useRouterState } from "@tanstack/react-router";
import { appIcons } from "@/app-icons";
import { AppFrame, type FrameLink, type SearchResult } from "@meldgrove/ui/app-frame";
import { useThemePreference } from "@meldgrove/ui/theme";
import { UpdateButton } from "@meldgrove/ui/updates";
import { APP_SHORT_NAME } from "@reimbursement/shared/constants";
import { api } from "@/lib/api";
import { useMe, useMeta } from "@/lib/meta";
import { queryClient } from "@/lib/query";
import { breadcrumbsFor, navigationFor, SETTINGS_PATH, START_PATH } from "@/admin/navigation";
import { useRecordNameFor } from "@/admin/record-name";
import { AdminUpdates } from "@/admin/updates";

/**
 * TanStack Router's link for the frame: every other prop goes on to the <a>.
 * Exact, so that the router marks only the page itself as current, not the
 * breadcrumb of its parent; the frame marks the sidebar item.
 */
const AppLink: FrameLink = ({ href, ...props }) => (
  <Link to={href} activeOptions={{ exact: true }} {...props} />
);

/**
 * Claims, forms and templates for the frame's search (GET /api/v1/admin/search):
 * what the person may open, archived ones marked. The frame finds the pages itself.
 */
async function findRecords(query: string, signal: AbortSignal): Promise<SearchResult[]> {
  try {
    return await api.get<SearchResult[]>("/admin/search", { q: query }, signal);
  } catch {
    return [];
  }
}

/** The admin area's frame: @meldgrove/ui's AppFrame with the navigation of Reimbursement, always in English. */
export function AdminLayout() {
  const meta = useMeta();
  const me = useMe();
  const router = useRouter();
  const { pathname, href } = useRouterState({ select: (state) => state.location });
  const record = useRecordNameFor(pathname);
  const [theme, setTheme] = useThemePreference();
  useEffect(() => {
    document.documentElement.lang = "en";
    document.title = meta.appName;
  }, [meta.appName]);

  const nav = navigationFor(me);
  const name = me.name.trim();
  const breadcrumbs = breadcrumbsFor(pathname, { items: nav.flatMap((group) => group.items), record });

  const signOut = async () => {
    const { redirect: target } = await api
      .post<{ redirect: string }>("/auth/logout")
      .catch(() => ({ redirect: "/admin/login" }));
    queryClient.clear();
    window.location.assign(target);
  };

  return (
    <AdminUpdates>
      <AppFrame
        app={{ name: APP_SHORT_NAME, icon: appIcons.reimbursement, href: START_PATH }}
        nav={nav}
        pathname={href}
        link={AppLink}
        navigate={(href) => {
          const url = new URL(href, window.location.origin);
          void router.navigate({ to: url.pathname, search: Object.fromEntries(url.searchParams) as never });
        }}
        user={{ name: !name || /^[^\s@]+@[^\s@]+$/.test(name) ? "Account" : name }}
        theme={theme}
        onThemeChange={setTheme}
        settingsHref={SETTINGS_PATH}
        onSignOut={() => void signOut()}
        breadcrumbs={breadcrumbs}
        search={{
          find: findRecords,
          allResultsHref: (query) => `/admin/search?q=${encodeURIComponent(query)}`,
        }}
        // The sign-in provider's account page is on the person's settings page, not here.
        headerEnd={me.isSuperadmin && meta.updatesButton ? <UpdateButton /> : null}
      >
        <Outlet />
      </AppFrame>
    </AdminUpdates>
  );
}
