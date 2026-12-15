# Automatic updates

The [Meldgrove Updater](https://github.com/meldgrove/updater) checks for versions
of `ghcr.io/meldgrove/reimbursements` once an hour. On Linux it reports available
versions until the operator [enables the host service](#switch-it-on).
See [Coolify](coolify.md#automatic-updates) for deployments with a deploy hook.

## Modes

A [superadmin](deployment.md#admin-sign-in) chooses one mode for the installation
in Administration > Updates.

- **Stable** installs final releases in the current series after the
  [cooldown](#when-a-release-installs). A new series waits for operator review.
- **Unstable** follows the latest eligible release candidate or newer final release.
- **main** follows the current verified development image after CI passes.
  Use this mode for development.
- **Manual only** checks for updates. Each installation needs a click.

Unstable and main skip the cooldown. Every automatic mode respects the update
window. Changing mode does not downgrade the app. A one-time install leaves
the selected mode in place.

Compose defaults to updater 0.3.1. On an existing server, check the backup and
pin the running image before leaving a moving tag. Update the Compose files
and check any `UPDATER_VERSION` override. A saved Preview setting becomes Stable.
Unstable and main require a host that pins the signed image by digest.
Refresh the [host setup](#switch-it-on) on active installations to enable them.
Coolify supports Stable and Manual only.

## Update button

Superadmins see an update icon in the header. It checks
for updates on click, shows an available update with its changes and when it installs,
installs it at once with **Install now**, shows the progress, and says why an
installation failed. Web and worker restart during an installation; the page reloads
when the new version runs, once the server reports every service healthy.
Without a result after 15 minutes, it asks to check the server and offers **Stop
waiting**. For a release that needs upgrade steps, it links to its release notes: take
the steps on the server first (`git pull` when the release changes `compose.yaml`),
then install it with **Install anyway…**.

Administration > Updates shows the installed version, the channel, when updates install
automatically and the last check. The button and Administration > Updates come from
`@meldgrove/ui`, the same in every Meldgrove app; the app serves their four routes under
`/api/v1/admin/updates` to superadmins, and the page is `/admin/updates`. Without
a reachable updater, the icon is grey and Administration > Updates says so. `UPDATER_URL` is where the app reaches the updater, `http://updater:8080` by
default. Under `compose.yaml` an empty value falls back to that default; empty hides
the icon only where the app reads its environment directly, as in the local setup.
Never publish the updater's port.

`UPDATER_TOKEN` (recommended) protects the updater's API: the app sends it with every
request, and `compose.yaml` gives the updater the same value, which then refuses
requests without it. Without it, anything on the app's Docker network can ask the
updater to check, install or switch the channel. Make one with `openssl rand -hex 32`.
Administration > Updates warns while the updater runs without a token (updater 0.2.4 and
later).

## Protect the update service

Recommended, not required: without `UPDATER_TOKEN`, everything works as before. Do
it once the server runs the release that brings `UPDATER_TOKEN` or a newer one: an
older app sends no token, and its update button would be refused (automatic updates
go on). On a server, as root in `/srv/reimbursements`:

1. Add `UPDATER_TOKEN=` with a value from `openssl rand -hex 32` to `.env`.
2. Run `git pull` for the `compose.yaml` that passes it on.
3. Run `docker compose up -d --pull always`: it pulls the configured updater version and
   recreates web, worker and the updater with the token.

Administration > Updates no longer warns. On Coolify, see
[its step](coolify.md#protect-the-update-service).

## When a release installs

In Stable mode a release installs three days after it came out, so that a faulty release can be
replaced before it reaches the deployment. `UPDATE_COOLDOWN` changes the time: `0`
installs at the next check, `7d` waits a week. Security fixes wait as well; install
them at once with the update button.

Web and worker stop while a version installs. `UPDATE_WINDOW`, such as `02:00-05:00`
in the time zone `TZ` (default UTC), keeps automatic installs out of working hours.

## Switch it on

Set up [backups](#backups) first. Then, on a server set up as
[deployment](deployment.md) describes, as root in `/srv/reimbursements`:

```sh
docker compose up -d --pull always
docker compose run --rm -T --pull always updater host-setup > updater-setup.sh
sh updater-setup.sh
```

The first command starts the image the tag points to now, which the updater takes as
installed. The second writes the setup script from the updater's image; read it before
you run it. The script installs a systemd unit that waits for the updater's request,
then writes the version into `.env`, pulls the image and runs
`docker compose up --wait`: it replaces only containers whose image changed, after the
migration job has finished. When the new version does not become healthy, it restores
`.env` and starts the version before, and the update button says why.
`journalctl -u meldgrove-updater-reimbursements.service` shows each installation. The
server installs images, not files: a release that changes `compose.yaml` needs a
`git pull`.

A server set up with updater 0.1, by a release before the update button, keeps
updating along its tag. To get the update button and the new host setup, as root in
`/srv/reimbursements`: run `git pull`, set `REIMBURSEMENTS_VERSION` in `.env` to the
release that brings the update button or a newer one, then

```sh
docker compose up -d --pull always
docker compose run --rm -T --pull always updater host-setup > updater-setup.sh
sh updater-setup.sh
```

The first command installs that release of the app, not only the new updater; the
others replace the host setup, as above.

## Backups

With a current host setup and backup agent 0.1.2 or newer, the host takes
a local database dump before migrating unless `UPDATE_BACKUP=off`. The two
newest dumps stay on the host. They exclude private uploads and keys.
Before switching updates on:

- Schedule encrypted, off-host backups of the database and the private files together,
  at least nightly, as [backup and restore](operations.md#backup-and-restore)
  describes.
- Test a restore.

Releases can include migrations, so going back to an older release can need the
backup from before the update.

## Switch it off

Run `sh updater-setup.sh remove` as root in `/srv/reimbursements`. The update button
then still shows new versions, but says that automatic updates are off on this server
and installs nothing.
