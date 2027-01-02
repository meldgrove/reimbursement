import { createRoute, notFound, redirect } from "@tanstack/react-router";
import { metaQuery } from "@/lib/meta";
import { queryClient } from "@/lib/query";
import { rootRoute } from "./root";
import { staffPage } from "./staff";

type SignInSearch = { next?: string; error?: "denied" | "unavailable" };

/** Only paths of the admin area, never another origin. */
export function safeNext(target: string | undefined): string {
  return target &&
    target.startsWith("/admin") &&
    !target.startsWith("//") &&
    !target.startsWith("/\\") &&
    !target.startsWith("/admin/login")
    ? target
    : "/admin/claims";
}

/** Away from the sign-in pages when a session with access exists already. */
async function leaveWhenSignedIn(next: string | undefined) {
  const meta = await queryClient.fetchQuery(metaQuery);
  if (meta.user) throw redirect({ to: safeNext(next) });
}

export const signInRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/login",
  validateSearch: ({ next, error }: Record<string, unknown>): SignInSearch => ({
    next: typeof next === "string" ? next : undefined,
    error: error === "denied" || error === "unavailable" ? error : undefined,
  }),
  // With an error to show, the page stays, signed in or not.
  beforeLoad: ({ search }) => (search.error ? undefined : leaveWhenSignedIn(search.next)),
  component: staffPage("SignInPage"),
});

export const devSignInRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/login/dev",
  beforeLoad: async ({ context }) => {
    // Development only: elsewhere the page does not exist.
    const meta = await context.queryClient.ensureQueryData(metaQuery);
    if (!meta.auth.devLogin) throw notFound();
    await leaveWhenSignedIn(undefined);
  },
  component: staffPage("DevSignInPage"),
});

export const noAccessRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/no-access",
  component: staffPage("NoAccessPage"),
});
