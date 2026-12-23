# Set up the server

For a Hetzner server running Debian, with Docker and Caddy already on it. You do this once. After that, every push to `main` updates Tend by itself.

Replace these everywhere below:

| Example | Your value |
|---|---|
| `203.0.113.10` | The server's address, as in WinSCP's **Host name** |
| `22` | The SSH port, as in WinSCP's **Port number** |
| `tend.example.com`, `ntfy.example.com` | The two addresses you choose for Tend and its notifications |

Each command says where it runs: **PC** is PowerShell on Windows, **server** is a terminal on the server.

## 1. Create the two addresses

At your DNS provider, add an **A** record for `tend` and one for `ntfy`, both pointing to the server's IPv4 address. Add **AAAA** records only if your website already uses IPv6.

Check on your **PC**. Both must show the server's address:

```powershell
nslookup tend.example.com
```

```powershell
nslookup ntfy.example.com
```

New records can take a while to appear. Continue meanwhile, but have them working before step 8.

## 2. Open a terminal on the server

WinSCP is made for files. For commands you need a terminal. Use either one:

- **PuTTY:** connect in WinSCP, then choose **Commands > Open in PuTTY**. If WinSCP can't find PuTTY, install it from [the PuTTY site](https://www.chiark.greenend.org.uk/~sgtatham/putty/). Right-click pastes. Use this if WinSCP logs in with a `.ppk` key.
- **PowerShell:** `ssh -p 22 root@203.0.113.10`, with your WinSCP user name in place of `root`.

If you're not `root`, become root with `sudo -i`, or `su -` if there is no `sudo`. The prompt then ends with `#`.

## 3. Check the server

**Server**, as root:

```sh
apt update && apt install -y rsync
docker version --format '{{.Server.Version}}'
docker compose version
ss -tlnp | grep -E ':(3100|3101)\s'
```

- **Docker** must be version 25 or newer, and `docker compose version` must work. If not, stop here and plan the upgrade: it restarts Docker, and with it Minecraft and FoundryVTT.
- **The last command should print nothing.** If it prints a line, that port is taken. Choose other ports in step 7.

**Firewall:** GitHub connects from changing addresses, so the SSH port must be open to everyone, not only to your home address. Look in the Hetzner Console under **Firewalls**. If SSH is open to everyone, make sure password login is off or your password is strong.

## 4. Create a user for deploying

**Server**, as root:

```sh
adduser --disabled-password --gecos "" deploy
usermod -aG docker deploy
install -d -m 700 -o deploy -g deploy /home/deploy/.ssh
install -d -o deploy -g deploy /opt/tend
```

This user has no password and can only log in with the key from the next step. Access to Docker makes it as powerful as root, so treat its key like a root password.

## 5. Make the SSH key

**PC.** Press Enter twice when it asks for a passphrase:

```powershell
ssh-keygen -t ed25519 -C tend-deploy -f "$HOME\.ssh\tend_deploy"
```

Copy the **public** key:

```powershell
Get-Content "$HOME\.ssh\tend_deploy.pub" | Set-Clipboard
```

**Server**, as root. Paste the key between the quotes:

```sh
echo 'PASTE THE PUBLIC KEY HERE' >> /home/deploy/.ssh/authorized_keys
chown deploy:deploy /home/deploy/.ssh/authorized_keys
chmod 600 /home/deploy/.ssh/authorized_keys
```

Test it from your **PC**. The first time, answer `yes`. It should list your running containers without asking for a password:

```powershell
ssh -i "$HOME\.ssh\tend_deploy" -p 22 deploy@203.0.113.10 "docker ps"
```

## 6. Fill in GitHub and run the pipeline

First get the line that lets GitHub recognise your server. **Server**, with your address filled in:

```sh
echo "203.0.113.10 $(cut -d' ' -f1,2 /etc/ssh/ssh_host_ed25519_key.pub)"
```

If SSH isn't on port 22, write the address as `[203.0.113.10]:2222`, with your port.

In your GitHub repository, go to **Settings > Secrets and variables > Actions** and add these under **Secrets**:

| Name | Value |
|---|---|
| `SSH_HOST` | `203.0.113.10`, the same address as in the line above, without a port |
| `SSH_USER` | `deploy` |
| `SSH_KNOWN_HOSTS` | The whole line you just printed |
| `SSH_PRIVATE_KEY` | The private key. Copy it with the command below |

**PC:**

```powershell
Get-Content -Raw "$HOME\.ssh\tend_deploy" | Set-Clipboard
```

Use this file, not a `.ppk` from WinSCP or PuTTY. If SSH isn't on port 22, also add `SSH_PORT` under **Variables**.

Now go to **Actions**, open the latest run and choose **Re-run failed jobs**. If there is none, choose **Test and deploy > Run workflow**.

**The deploy job fails with "Tend isn't set up yet". That is correct:** the code is now in `/opt/tend`, which you can see in WinSCP. Any other error: see [Problems](#problems).

## 7. Set up Tend

First find out how Caddy runs. **Server**, as root:

```sh
docker ps --format '{{.Names}}  {{.Image}}' | grep -i caddy
```

**If it prints nothing**, Caddy runs directly on the server. Go on to the setup and leave out the last word.

**If it prints a line**, Caddy runs in Docker. Show its network, with the container name from that line in place of `my-caddy`:

```sh
docker inspect -f '{{range $name, $_ := .NetworkSettings.Networks}}{{$name}} {{end}}' my-caddy
```

- **`host`:** leave out the last word of the setup command, as if Caddy ran directly on the server.
- **`bridge`:** Tend can't join this one. Make a network and connect Caddy to it, then use `web` as the name:

  ```sh
  docker network create web
  docker network connect web my-caddy
  ```

  Also add this network to the Compose file or command that starts Caddy, or the connection is lost when that container is recreated.
- **Anything else:** use that name.

Now run the setup as the `deploy` user, with your addresses, and your network name in place of `caddy_network`:

```sh
su - deploy
cd /opt/tend/infra
./setup.sh https://tend.example.com https://ntfy.example.com caddy_network
```

For other ports, put them in front: `APP_PORT=4000 NTFY_PORT=4001 ./setup.sh ...`

This builds the app, so it takes a few minutes. **Save what it prints at the end:** the Caddy blocks, the setup code and the iPhone login. The iPhone password is shown only once. Then type `exit` to be root again.

## 8. Add Tend to Caddy

1. **Find the Caddyfile.** If Caddy runs directly on the server, it is usually `/etc/caddy/Caddyfile`. If it runs in Docker, this shows which file or folder on the server (left) is used for `/etc/caddy` (right):

   ```sh
   docker inspect -f '{{range .Mounts}}{{.Source}} -> {{.Destination}}{{println}}{{end}}' my-caddy
   ```

2. **Make a copy of it** in WinSCP, in case you want to go back.
3. **Open it in WinSCP** with a double-click. Paste the two printed blocks at the end, leave the rest as it is, and save.
4. **Check and reload.** If the first command shows an error, fix the file before running the second.

   Caddy in Docker:

   ```sh
   docker exec my-caddy caddy validate --config /etc/caddy/Caddyfile
   docker exec my-caddy caddy reload --config /etc/caddy/Caddyfile
   ```

   Caddy directly on the server:

   ```sh
   caddy validate --config /etc/caddy/Caddyfile
   systemctl reload caddy
   ```

Open `https://tend.example.com/healthz` in a browser. It should show `{"ok":true}`. The certificate can take a minute the first time.

## 9. Check that deploying works

In GitHub, choose **Re-run failed jobs** once more. This time it should end with "Tend is deployed." and a green check.

## 10. Start using Tend

1. **Account:** open `https://tend.example.com` and create your account with the setup code.
2. **iPhone app:** open the same address in Safari, then **Share > Add to Home Screen**.
3. **iPhone notifications:** install the **ntfy** app. In its settings, set the default server to `https://ntfy.example.com` and add the user `phone` with the printed password. Then subscribe to the printed topic.
4. **Test:** in Tend, go to **Settings > Test on iPhone**.

## 11. Copy the backups now and then

The server makes a backup every night in `/opt/tend/infra/backups`. Those are lost if the server is lost, so copy the newest `tend-….db` file to your PC with WinSCP. Log in as root: the `deploy` user can't open that folder.

If root logs in with an OpenSSH key, `infra/copy-backup.ps1` can do this every week. See [Backups](../README.md#backups).

## Problems

| You see | Do this |
|---|---|
| `Host key verification failed` | `SSH_KNOWN_HOSTS` doesn't match. The address in it must be the same as `SSH_HOST`, and have the form `[address]:port` if the port isn't 22. |
| `Permission denied (publickey)` | Repeat the test in step 5. If that works, `SSH_PRIVATE_KEY` is incomplete: it includes the `BEGIN` and `END` lines. If it doesn't, run `sshd -T \| grep -i allowusers` as root. If that lists users, add `deploy` to `AllowUsers` in `/etc/ssh/sshd_config` and run `systemctl reload ssh`. |
| `Connection timed out` | A firewall blocks GitHub (step 3), or `SSH_PORT` is wrong. |
| `This user can't use Docker on the server` | Run the `usermod` line in step 4 again. |
| `has other files in it` | `/opt/tend` must be empty, or already contain Tend. |
| 502 in the browser | Caddy can't reach Tend. Check the network name from step 7, then run `setup.sh` again with the right one. That is safe: your passwords and data stay. |
| Certificate error | The addresses don't point to the server yet (step 1), or port 80 or 443 is closed. |
| The Caddyfile change does nothing | Restart Caddy: `docker restart my-caddy`. Your website is offline for a few seconds. |
| Lost the iPhone password | `docker exec -it tend-ntfy ntfy user change-pass phone` |
| Lost the setup code | Open `/opt/tend/infra/.env` in WinSCP and look for `SETUP_TOKEN`. |
| Something else with Tend | `docker logs --tail 50 tend-app` |
