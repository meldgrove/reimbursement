import { Button } from "@meldgrove/ui/button";
import { Card, CardDescription, CardFooter, CardHeader, CardTitle } from "@meldgrove/ui/card";
import { Page, PageHeader } from "@meldgrove/ui/page";
import { AboutCard, AppearanceCard, KeyboardShortcutsCard } from "@meldgrove/ui/settings-cards";
import { useThemePreference } from "@meldgrove/ui/theme";
import { APP_SHORT_NAME, REPOSITORY_URL } from "@reimbursements/shared/constants";
import { useMe, useMeta } from "@/lib/meta";

/** The sidebar shows the name only. The person's role and email belong here. */
function AccountCard() {
  const { accountUrl } = useMeta();
  const me = useMe();
  const role = me.isSuperadmin ? "Superadmin" : me.isTemplateAdmin ? "Template admin" : "Form editor";
  return (
    <Card>
      <CardHeader>
        <CardTitle>Account</CardTitle>
        <CardDescription className="wrap-anywhere">
          {[me.email, role].filter(Boolean).join(" · ")}
        </CardDescription>
      </CardHeader>
      {accountUrl ? (
        <CardFooter>
          <Button variant="outline" size="sm" asChild>
            <a href={accountUrl}>Manage account</a>
          </Button>
        </CardFooter>
      ) : null}
    </Card>
  );
}

/**
 * The person's own settings (Settings in the user menu): account, appearance,
 * single-letter shortcuts (WCAG 2.1.4), about.
 */
export function SettingsPage() {
  const [theme, setTheme] = useThemePreference();
  return (
    <Page className="max-w-3xl">
      <PageHeader
        title="Settings"
        description="Your account and how this app looks and responds to keys in this browser."
      />
      <AccountCard />
      <AppearanceCard value={theme} onChange={setTheme} />
      <KeyboardShortcutsCard />
      <AboutCard appName={APP_SHORT_NAME} repositoryUrl={REPOSITORY_URL} />
    </Page>
  );
}
