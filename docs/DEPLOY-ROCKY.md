# Deploying ZecCheckout on Rocky Linux 10

> **Status:** the procedure below was executed on a real **Rocky Linux 10.3** server (Yandex Cloud, 2 vCPU / 8 GB / 10 GB SSD, SELinux enforcing, firewalld): Docker installed from the Docker `rhel` repository, the stack started with `docker compose up -d` from images pulled from Docker Hub (no source code on the server), and the full payment scenario (`scripts/e2e.py --local-send`) passed over plain HTTP, after which HTTPS was enabled. **HTTPS** (Let's Encrypt via the certbot container, section 6) was also enabled and verified there; the `node` profile on Rocky was not exercised. Mainnet was not tested.

## 1. Sizing
| Component | Testnet | Mainnet |
|---|---|---|
| App only (public lightwalletd) | 2 vCPU / 2 GB RAM / 10 GB disk | same |
| + own Zebra + lightwalletd (`--profile node`) | +2 vCPU / +4 GB RAM / +50 GB | +4 vCPU / +8 GB RAM / **300 GB+ NVMe**, growing |

The verified deployment above runs the whole application (public lightwalletd) on 2 vCPU / 8 GB (4 GB is enough). Measure initial sync time and disk growth on your own hardware before final provisioning; the figures above are starting points, not measurements. Using a public lightwalletd avoids the node but makes that operator learn **which blocks you scan** (not your keys or payments).

## 2. Base system
```bash
sudo dnf -y update && sudo reboot            # a kernel update is likely: reboot before installing Docker
sudo dnf -y install dnf-plugins-core git curl
```
Create a non-root admin user with SSH keys, then harden SSH (`/etc/ssh/sshd_config.d/10-zc.conf`): `PermitRootLogin no`, `PasswordAuthentication no`, optionally `AllowUsers deploy`. `sudo systemctl reload sshd`.

## 3. Docker Engine + Compose plugin
Follow https://docs.docker.com/engine/install/rockylinux/ (the RHEL-family repository is used below):
```bash
sudo dnf config-manager --add-repo https://download.docker.com/linux/rhel/docker-ce.repo   # works for Rocky 10
sudo dnf -y install docker-ce docker-ce-cli containerd.io docker-compose-plugin
sudo systemctl enable --now docker          # starts after reboot
docker compose version                      
sudo usermod -aG docker deploy              # log out/in
```

## 4. Firewall (firewalld)
Only 80 (ACME + redirect), 443 and SSH are public. Docker publishes only the reverse-proxy ports; Zebra RPC, lightwalletd, scanner gRPC and PostgreSQL have **no** published ports.
```bash
sudo systemctl enable --now firewalld
sudo firewall-cmd --permanent --add-service=http --add-service=https
sudo firewall-cmd --permanent --add-rich-rule='rule family="ipv4" source address="ADMIN_IP/32" service name="ssh" accept'
sudo firewall-cmd --permanent --remove-service=ssh      # keep SSH only for the admin address above
sudo firewall-cmd --reload && sudo firewall-cmd --list-all
```
Docker manipulates iptables/nftables itself; verify from another machine that only 22 (from your admin IP), 80 and 443 answer: `nmap -Pn SERVER_IP`.

## 5. SELinux
Keep it **enforcing** (`getenforce`). This stack uses only named volumes and read-only bind mounts of repository files. If you bind-mount `./deploy/*` or `./certs`, add the `:z` flag (or `:Z`) so Docker relabels them — e.g. in a `compose.override.yaml`:
```yaml
services:
  reverse-proxy:
    volumes:
      - ./deploy/nginx-tls.conf:/etc/nginx/conf.d/default.conf:ro,z
      - ./deploy/proxy_params:/etc/nginx/proxy_params:ro,z
      - ./certs:/etc/nginx/certs:ro,z
```
If something is denied, read `sudo ausearch -m avc -ts recent` and fix the label; do not disable SELinux.

## 6. DNS and TLS
1. Create an `A` record `pay.example.com → SERVER_IP` (for a quick test, `SERVER-IP-WITH-DASHES.sslip.io` resolves to the server without owning a domain).
2. Obtain a certificate. Example with the certbot container (no host packages), port 80 must be free, so do it before the first start or after `docker compose stop reverse-proxy`:
   ```bash
   mkdir -p certs le
   docker run --rm -p 80:80 -v "$PWD/le:/etc/letsencrypt" certbot/certbot certonly --standalone -d pay.example.com \
     --agree-tos -m admin@example.com -n          # you accept the Let's Encrypt subscriber agreement with --agree-tos
   sudo cp le/live/pay.example.com/fullchain.pem le/live/pay.example.com/privkey.pem certs/ && sudo chmod 644 certs/fullchain.pem && sudo chmod 600 certs/privkey.pem   # the proxy container runs as root and can read it
   ```
3. Set `PUBLIC_URL=https://pay.example.com` and `APP_ENV=production` in `.env`, then `docker compose up -d --force-recreate reverse-proxy`. The proxy image detects `certs/fullchain.pem` + `privkey.pem` at start: it serves HTTPS, adds HSTS and redirects HTTP to HTTPS (log line `reverse-proxy: TLS certificates found`).
4. Renewal (every ~60 days): run the same certbot command with `renew` instead of `certonly ...`, copy the files again and `docker compose restart reverse-proxy`; put it into a systemd timer or cron job and test with `--dry-run`.

`APP_ENV=production` makes session cookies `Secure`, so it only works over HTTPS; use `development` while testing on plain HTTP.

(Caddy is an acceptable alternative proxy; this repository ships nginx.)

## 7. Application — no source code on the server
Images are built on a workstation and published to a registry; the server needs only two files.
```bash
# workstation, repository checkout: build, tag and publish (REGISTRY defaults to the Docker Hub namespace in compose.yaml)
docker compose build
for n in backend scanner frontend proxy; do
  docker tag legiotitanicus/zeccheckout-${n}:latest legiotitanicus/zeccheckout-${n}:v1
  docker push legiotitanicus/zeccheckout-${n}:latest && docker push legiotitanicus/zeccheckout-${n}:v1
done

# server
mkdir -p ~/zeccheckout && cd ~/zeccheckout        # then copy compose.yaml and a prepared .env here (scp)
chmod 600 .env
docker compose up -d                              # pulls images, creates volumes, starts everything
```
Example production `.env` (see `.env.example` for every option):
```
APP_ENV=production                 # development while on plain HTTP
PUBLIC_URL=https://pay.example.com
TAG=v1                             # pin a released tag instead of latest
ZCASH_NETWORK=mainnet              # only after you have tested on testnet
CONFIRMATIONS=10
LIGHTWALLETD_URL=http://lightwalletd:9067    # with --profile node; otherwise a lightwalletd you trust
TELEGRAM_BOT_TOKEN=                # optional
DEMO_PAY=                          # must stay empty in production
```
Secrets: the `secrets-init` service generates the Ed25519 JWT key and the PostgreSQL password into the `app_secrets` volume on first start (never overwritten). To use your own, mount them at `/run/app-secrets/jwt_ed25519.pem` and `/run/app-secrets/postgres_password`.

Own node: `docker compose --profile node up -d`. Migrations run automatically when `api`/`worker` start (advisory lock, safe if both start at once). Containers use `restart: unless-stopped` and Docker is enabled at boot, so the stack returns after a reboot.

Registry note: Docker Hub repositories created by a push are public unless you change them (the free plan allows one private repository). The images contain compiled code but no secrets (`.env` is excluded by `.dockerignore`). For private images run `docker login` on the server.

## 8. Verify (checklist from TZ §21.7)
```bash
docker compose ps                                  # every service healthy
curl -sI https://pay.example.com/login | head -1   # 200, with Strict-Transport-Security
curl -sI http://pay.example.com/ | head -1         # 301 to https
curl -s https://pay.example.com/api/v1/public/config
docker compose logs zebra --tail 3                 # (node profile) check sync height against a block explorer
docker compose logs wallet-scanner --tail 5
```
Then register, connect a viewing key (Settings → Wallet shows sync progress), create a small invoice and pay it — on **testnet first**. `python3 scripts/e2e.py` automates this on testnet.

Nothing except nginx may listen publicly: `ss -ltnp` on the host should show only the proxy's 80/443 (plus sshd).

## 9. Backups and recovery
Back up **three** things (`scripts/backup.sh` does all of them consistently):
1. PostgreSQL — `pg_dump` custom format.
2. Scanner state — `wallet.sqlite` and `scanner.sqlite` through SQLite's online backup API (never copy live WAL-mode files with `cp`). The block cache and the blockchain volumes are rebuildable and skipped.
3. `app_secrets` — without the JWT key all sessions die; without the DB password the dump cannot be used with the same stack.

```bash
scripts/backup.sh /srv/backups/$(date +%F)     # run from cron/systemd timer, ship off-host, encrypt (it contains viewing keys)
scripts/restore-check.sh /srv/backups/2026-12-19   # proves restorability in a scratch container
```
**Restore** onto a fresh host: install as above, `docker compose create`, then
```bash
docker run --rm -v zecpay_app_secrets:/s -v BACKUP_DIR:/b debian:bookworm-slim tar -C /s -xf /b/app_secrets.tar
docker run --rm -v zecpay_wallet_scanner_data:/d -v BACKUP_DIR:/b debian:bookworm-slim sh -c 'cp /b/scanner-wallet.sqlite /d/wallet.sqlite && cp /b/scanner-scanner.sqlite /d/scanner.sqlite && chown 10001:10001 /d/*.sqlite'
docker compose up -d postgres && docker compose exec -T postgres pg_restore -U zeccheckout -d zeccheckout --clean --if-exists < BACKUP_DIR/postgres.dump
docker compose up -d
```
Rehearse this on a spare machine; a backup that was never restored is not a backup. (Volume names are prefixed with the Compose project name, `zecpay` by default.)

## 10. Operations
* Logs are structured JSON on stdout: `docker compose logs -f api worker`. Configure the Docker `local`/`journald` log driver with rotation (`/etc/docker/daemon.json`: `{"log-driver":"local","log-opts":{"max-size":"20m","max-file":"5"}}`) or ship them to your log stack.
* Watch disk space (`df -h /var/lib/docker`, especially `zebra_data`) and container resources (`docker stats`); alert on the `/readyz` endpoint (`curl http://127.0.0.1/api/v1/...` through the proxy or `docker compose exec api /app/api healthcheck`).
* Updates: `git pull && docker compose build && docker compose up -d` (migrations are forward-only; take a backup first).
* Rotating the JWT key: replace `jwt_ed25519.pem` in the volume and restart `api`/`worker` — every user must sign in again.
* Never put spending keys on this server. The only wallet material it needs is the viewing key.
