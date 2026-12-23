# Tend

Look after your home the way you tend a garden. The full design is in [docs/DESIGN.md](docs/DESIGN.md).

**Status:** Phase 3. Rooms and chores, laundry with timers, plants, bins, recipes, pantry, shopping list, daily reminders, and a garden with streaks, quests, achievements and rewards, on top of offline sync, sign-in and backups. Habit insights come in Phase 4.

## Develop

Needs Node 24.7 or newer.

```sh
npm install
npm run dev          # http://localhost:5173, setup code: dev
npm test             # unit and server tests
npm run typecheck
npm run build && npm run test:e2e   # browser tests, using the installed Microsoft Edge
```

Development data is in `.dev-data/`. After changing `apps/server/src/schema.ts`, run `npm run db:generate -w @tend/server`.

## Deploy

On the server, with Docker and two subdomains (app and ntfy) pointing to it:

1. Copy this folder to the server, without `node_modules`, `data` and `.dev-data`.
2. Run the setup. The third argument is the Docker network your Caddy container is on (`docker network ls`). Leave it out if Caddy runs directly on the server.

   ```sh
   cd infra
   APP_PORT=3100 NTFY_PORT=3101 ./setup.sh https://tend.example.com https://ntfy.example.com caddy_network
   ```

3. Add the printed blocks to your Caddyfile and reload Caddy.
4. Open the app address and create the account with the printed setup code.
5. **iPhone app:** open the address in Safari, then Share > Add to Home Screen.
6. **iPhone notifications:** install the ntfy app. In its settings, add the server as default server and add the user; then subscribe to the topic. In Tend, go to Settings > Test on iPhone. Reminder times are in Settings too.

**Update:** let GitHub do it (next section), or copy the new version over and run `bash infra/deploy.sh`. Your data and `.env` stay.

**Change ports later:** edit `infra/.env`, then `docker compose up -d`.

## Deploy from GitHub

`.github/workflows/deploy.yml` tests every push to `main` and every pull request. After a push to `main` passes, it copies the code to the server over SSH, builds it there and starts it. If the new version doesn't become healthy, the previous one is started again and the run fails.

Set it up once:

1. **Make a key** just for this, on your PC. Press Enter twice for no passphrase.

   ```powershell
   ssh-keygen -t ed25519 -C tend-deploy -f "$HOME\.ssh\tend_deploy"
   ```

2. **Prepare the server.** The user needs `rsync`, access to Docker, and the public key (`tend_deploy.pub`) as a line in its `~/.ssh/authorized_keys`. Create the folder and make that user its owner, for example `sudo mkdir -p /opt/tend && sudo chown deploy /opt/tend`. Access to Docker is as powerful as root, so keep the private key safe.
3. **Get the server's host key.** This way the pipeline only talks to your server. Add `-p <port>` if SSH isn't on port 22.

   ```powershell
   ssh-keyscan -t ed25519 your-server
   ```

   Compare its fingerprint with the one from `ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub` on the server. To see the fingerprint of the scanned line, save it to a file and run `ssh-keygen -lf <file>`.
4. **Fill in GitHub:** repository > Settings > Secrets and variables > Actions.

   | Name | Kind | Value |
   |---|---|---|
   | `SSH_PRIVATE_KEY` | Secret | Everything in the file `tend_deploy` |
   | `SSH_KNOWN_HOSTS` | Secret | The line from step 3 |
   | `SSH_HOST` | Secret | The server's address, written exactly as in step 3 |
   | `SSH_USER` | Secret | The user on the server |
   | `SSH_PORT` | Variable | Only if it isn't 22 |
   | `DEPLOY_PATH` | Variable | Only if it isn't `/opt/tend` |

5. **Push to `main`.** The first run copies the code and then stops with "Tend isn't set up yet". Now run `setup.sh` on the server as in [Deploy](#deploy), from step 2. It shows passwords, so it doesn't run in the pipeline.
6. In GitHub, choose **Re-run failed jobs**. From now on every push to `main` is deployed.

Ports and addresses stay in `infra/.env` on the server. The pipeline never changes that file or `infra/backups`, but it removes other files in the folder that aren't in the repository. If Tend already runs in another folder, set `DEPLOY_PATH` to that one.

## Shortcuts, NFC and QR labels

In Tend, go to Settings > QR labels, NFC and Siri. There you print labels, make a key and find the steps for each iPhone Shortcut. A Shortcut sends a POST request with the header `Authorization: Bearer <key>`:

| Address | JSON body | Does |
|---|---|---|
| `/api/shortcuts/done` | `{"item": "plants"}` | Logs the due `plants` or `bins`, the next `laundry` step, or one chore by name |
| `/api/shortcuts/shopping` | `{"item": "2 l milk"}` | Adds it to the shopping list |
| `/api/shortcuts/recipe` | `{"url": "https://..."}` | Imports a recipe |

The answer has a `message` to show or read aloud.

## Backups

The worker writes one snapshot a day to `infra/backups` and keeps 7 daily and 4 weekly ones. To also keep a copy on your PC (needs SSH key login):

```powershell
.\infra\copy-backup.ps1 -Server user@host -RemotePath /path/to/tend/infra/backups
```

Add `-Register` to run it every Sunday. To restore, run `./restore.sh backups/tend-YYYY-MM-DD.db` on the server. Devices then upload anything newer that they still hold.

## Structure

| Path | Contents |
|---|---|
| `packages/core` | Schedules, freshness, laundry steps, XP, streaks, quests and achievements. Pure functions, used by app and server |
| `packages/schema` | Data types and the sync protocol |
| `packages/content` | Room templates, plant species, laundry types and known ingredients (Swedish and English) |
| `apps/web` | The installable web app |
| `apps/server` | API, background worker, restore command |
| `infra` | Docker Compose, setup, deploy, restore and backup copy |
