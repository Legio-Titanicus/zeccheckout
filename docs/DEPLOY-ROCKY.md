# Deploying ZecCheckout on Rocky Linux 9

> **Status:** this procedure follows TZ §21 and the official Docker documentation. The Compose files, TLS overlay, backup and restore scripts were exercised on another Linux host (Arch, Docker Compose v2); **a real Rocky Linux server was not available**, so run the verification checklist at the end and treat any deviation as a bug to report. Confirm the OS major version and CPU architecture (x86_64 assumed) before building images.

## 1. Sizing
| Component | Testnet | Mainnet |
|---|---|---|
| App only (public lightwalletd) | 2 vCPU / 2 GB RAM / 10 GB disk | same |
| + own Zebra + lightwalletd (`--profile node`) | +2 vCPU / +4 GB RAM / +50 GB | +4 vCPU / +8 GB RAM / **300 GB+ NVMe**, growing |

Measure initial sync time and disk growth on your own hardware before final provisioning; the figures above are starting points, not measurements. Using a public lightwalletd avoids the node but makes that operator learn **which blocks you scan** (not your keys or payments).

## 2. Base system
```bash
sudo dnf -y update && sudo reboot
sudo dnf -y install dnf-plugins-core git curl
```
Create a non-root admin user with SSH keys, then harden SSH (`/etc/ssh/sshd_config.d/10-zc.conf`): `PermitRootLogin no`, `PasswordAuthentication no`, optionally `AllowUsers deploy`. `sudo systemctl reload sshd`.

## 3. Docker Engine + Compose plugin
Follow https://docs.docker.com/engine/install/rockylinux/ (the RHEL-family repository is used below):
```bash
sudo dnf config-manager --add-repo https://download.docker.com/linux/rhel/docker-ce.repo
sudo dnf -y install docker-ce docker-ce-cli containerd.io docker-compose-plugin
sudo systemctl enable --now docker          # starts after reboot
docker compose version                      # needs >= 2.24 (compose.tls.yaml uses !override)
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
1. Create an `A` record `pay.example.com → SERVER_IP`.
2. Get a certificate (example with certbot standalone, before the stack is up so port 80 is free):
   ```bash
   sudo dnf -y install epel-release && sudo dnf -y install certbot
   sudo certbot certonly --standalone -d pay.example.com
   sudo mkdir -p certs && sudo cp /etc/letsencrypt/live/pay.example.com/{fullchain,privkey}.pem certs/ && sudo chmod 640 certs/privkey.pem
   ```
3. Renewal: a `certbot renew --deploy-hook` that copies the files into `certs/` and runs `docker compose exec reverse-proxy nginx -s reload`; enable `certbot-renew.timer`. Test with `certbot renew --dry-run`.

(Caddy is an acceptable alternative proxy; this repository ships nginx.)

## 7. Application
```bash
git clone <repository> zeccheckout && cd zeccheckout
cp .env.example .env && chmod 600 .env
```
Edit `.env` for production:
```
APP_ENV=production
PUBLIC_URL=https://pay.example.com
ZCASH_NETWORK=mainnet        # only after you have tested on testnet
CONFIRMATIONS=10
LIGHTWALLETD_URL=http://lightwalletd:9067    # with --profile node; otherwise a lightwalletd you trust
RATE_PROVIDER=coingecko
FIXED_RATE_KZT_PER_ZEC=0                     # or a safe fallback rate
TELEGRAM_BOT_TOKEN=...                       # optional
DEMO_PAY=                                    # must be empty in production
```
Secrets: the `secrets-init` service generates the Ed25519 JWT key and the PostgreSQL password into the `app_secrets` volume on first start (never overwritten). To use Docker Swarm secrets or files managed by your own tooling instead, mount them at `/run/app-secrets/jwt_ed25519.pem` and `/run/app-secrets/postgres_password`.

Start:
```bash
docker compose -f compose.yaml -f compose.tls.yaml --profile node up -d --build
# without your own node: drop "--profile node"
```
Migrations run automatically when `api`/`worker` start (guarded by an advisory lock, safe with both starting at once).

Containers have `restart: unless-stopped`; Docker starts at boot, so the stack returns after a reboot.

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
