import { createRoute, redirect } from "@tanstack/react-router";
import type { QueryClient } from "@tanstack/react-query";
import { START_PATH } from "@/admin/navigation";
import { metaQuery } from "@/lib/meta";
import { rootRoute } from "./root";
import { staffPage } from "./staff";

/** Sends everyone without access to the admin area to the sign-in page. */
export async function requireSignIn({
  context,
  location,
}: {
  context: { queryClient: QueryClient };
  location: { href: string };
}) {
  const meta = await context.queryClient.fetchQuery(metaQuery);
  if (!meta.user) throw redirect({ to: "/admin/login", search: { next: location.href } });
}

/** The signed-in admin area; its pages (admin/routes.tsx) are children of this route. */
export const adminRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: "admin",
  beforeLoad: requireSignIn,
  component: staffPage("AdminLayout"),
});

/** Page guards send people without access to Claims. The server checks every request too. */
export async function requireTemplateAdmin({ context }: { context: { queryClient: QueryClient } }) {
  const meta = await context.queryClient.ensureQueryData(metaQuery);
  if (!meta.user?.isTemplateAdmin) throw redirect({ to: START_PATH });
}

export async function requireSuperadmin({ context }: { context: { queryClient: QueryClient } }) {
  const meta = await context.queryClient.ensureQueryData(metaQuery);
  if (!meta.user?.isSuperadmin) throw redirect({ to: START_PATH });
}
