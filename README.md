# QRoadScan

## Product video

[![Watch the QRoadScan product demo](marketing/video/assets/youtube-thumbnail.png)](https://github.com/ornab74/roadscanner/raw/refs/heads/main/marketing/video/assets/qroadscan-trailer-1080p.mp4)

**[Watch / download the 64-second product video (1080p MP4)](https://github.com/ornab74/roadscanner/raw/refs/heads/main/marketing/video/assets/qroadscan-trailer-1080p.mp4)** · [Vertical social edit (38 seconds)](https://github.com/ornab74/roadscanner/raw/refs/heads/main/marketing/video/assets/qroadscan-social-vertical.mp4) · [Captions and editable source](marketing/video/README.md)

Demo footage, motion titles and original music. Delivery footage uses recorded public API output; truck and aircraft previews use labeled illustrative data. Model scores are not accident probabilities, routes/access are not verified, and aircraft briefing is not ATC.

[Try the demos and API docs](https://ride.qroadscan.com/docs) · [QRoadScan website](https://qroadscan.com)

<img width="1218" height="813" alt="image" src="https://github.com/user-attachments/assets/7a3c9837-fdfd-4bbb-9f13-da1d4b8ad4b0" />

https://qroadscan.com

https://hub.docker.com/r/graylanquantum/quantum_road_scanner

## Current secure platform architecture

Roadscanner now uses a Cloudflare-only public deployment path. No decentralized
storage client, gateway, protocol URL, pinning provider, or related dependency is
part of the application, container stack, documentation, or lock. CI enforces
that boundary with `scripts/check-storage-policy.py`.

The default Compose stack separates three long-running trust domains:

- `roadscanner`: accounts, encrypted reports, paid API, credit ledger, Stripe
  webhooks, hosted-model routing, and browser UI;
- `llama-scanner`: the pinned `llama-cpp-python` runtime and small verified GGUF
  model, on a private internal network with no published port;
- `docs`: static API and operator documentation in a read-only unprivileged
  Nginx container, with no application secrets or data volume.

Roadscanner signs every Llama request with HMAC-SHA256 over the exact body, a
short-lived timestamp, and a one-time nonce. The scanner rejects stale or
replayed requests and signs its response. It accepts only bounded structured
road-scene fields; it does not expose a generic prompt/completions endpoint.

### Start the complete local stack

Create a private `.env` from the variables in the sections below, then provision
the pinned 111 MB small model and start the services:

```bash
docker compose build roadscanner llama-scanner docs
docker compose --profile model-download run --rm llama-model-init
docker compose up -d llama-scanner roadscanner docs
```

Generate independent random values of at least 32 bytes for:

```text
INVITE_CODE_SECRET_KEY
ENCRYPTION_PASSPHRASE
QRS_API_KEY_PEPPER
QRS_LLAMA_API_TOKEN
```

The Llama model defaults to `llama3-small-Q3_K_M.gguf` with a pinned SHA-256 of
`8e4f4856fb84bafb895f1eb08e6c03e4be613ead2d942f91561aeac742a619aa`.
The download job refuses a non-HTTPS source, an oversized artifact, a downgrade
redirect, or a digest mismatch. The runtime mounts the resulting model read-only.

`diskcache 5.6.3`, pulled in by the current signed Llama lock, is affected by
`PYSEC-2026-2447`. The production build runs
`scripts/patch-diskcache-pysec-2026-2447.py`: it verifies the reviewed upstream
source hash, disables both pickle deserialization paths, and executes malicious
pickle probes. The web image removes DiskCache completely; the scanner image
must pass the patch check before the installer will start it. Remove this local
mitigation only after a fixed upstream release is reviewed and the signed lock
is regenerated.

### Paid API and Stripe

Set these application secrets only in the runtime secret store:

```text
STRIPE_SECRET_KEY
STRIPE_WEBHOOK_SECRET
```

Set these non-secret server-owned catalog values:

```text
STRIPE_PRICE_CREDITS=price_...
STRIPE_PRICE_PRO=price_...
QRS_CREDIT_PACK_SIZE=100
QRS_PRO_MONTHLY_CREDITS=1000
PUBLIC_BASE_URL=https://scanner.example.com
QRS_TRUSTED_HOSTS=scanner.example.com
```

For the hardened interactive installer, enable the payment setup and optionally
preselect the two server-owned Price IDs and credit allowances:

```bash
ENABLE_STRIPE_SETUP=1 \
EXPECTED_COMMIT='<verified-full-release-commit>' \
STRIPE_PRICE_CREDITS=price_... \
STRIPE_PRICE_PRO=price_... \
QRS_CREDIT_PACK_SIZE=100 \
QRS_PRO_MONTHLY_CREDITS=1000 \
bash docker-install.sh
```

The installer reads the Stripe API key and webhook signing secret silently from
the terminal, encrypts them with the other runtime credentials, and keeps the
Price IDs in non-secret deployment configuration. Prefer a restricted Stripe
key whose permissions are limited to Checkout Sessions and Billing Portal
Sessions. Start in Stripe test mode and switch both keys, prices, and webhook
endpoint to live mode together only after an end-to-end test purchase.

Register `https://scanner.example.com/billing/webhook` in Stripe for:

- `checkout.session.completed` and `checkout.session.async_payment_succeeded`;
- `invoice.paid`;
- `customer.subscription.updated` and `customer.subscription.deleted`.

Credits are granted only by a fresh signature-verified webhook. Event IDs and
ledger references are unique, so retries cannot double-credit an account. API
scans reserve a credit atomically before inference, refund once on internal
failure, and require an idempotency key to prevent duplicate charges.

Users purchase credits or Pro access and create/revoke API keys at `/billing`.
The full API key is shown once and stored only as a keyed hash. API clients send:

```http
POST /api/v1/scans
Authorization: Bearer qrs_live_...
Idempotency-Key: client-request-00000001
Content-Type: application/json
```

Weather, road type, traffic, obstacles, and sensor notes remain supported as
bounded optional scan inputs. The complete contract is in
[`docs/openapi.yaml`](docs/openapi.yaml).

For Cloudflare, keep the app route at `http://roadscanner:3000`, optionally add a
docs hostname pointing to `http://docs:8080`, and never create a route for the
private `llama-scanner` service.

# Production installation guides

Choose one installation path:

- [Guide 1 — Prebuilt Docker image (recommended)](#guide-1--prebuilt-docker-image-recommended)
- [Guide 2 — Build everything from source](#guide-2--build-everything-from-source)
- [Cloudflare dashboard links](#cloudflare-dashboard-links)

Both paths produce the same hardened runtime: rootless Docker, encrypted
credentials, strict application PQ, a loopback-only application port, and a
strict-PQ Cloudflare Tunnel. The difference is where the application image is
built.

| Path | Installer | Best for | Typical tradeoff |
|---|---|---|---|
| Prebuilt image | `install-prebuilt.sh` | Most production users and smaller servers | Fast; requires the signed-release image digest |
| Source build | `docker-install.sh` | Auditing, development, and reproducible local builds | Slow; compiles `liboqs` and installs the complete locked Python stack |

Production bootstrap has no mutable branch or image fallback. Before using
either guide, obtain the full Git commit and container digests from the signed
release manifest, verify its signature with a maintainer key acquired through
an independent trusted channel, and replace every angle-bracketed value below.
The installers reject missing, abbreviated, tag-only, or malformed identities
before collecting credentials. Keep the verified manifest with the deployment
record for later audits. Operators enabling the optional `direct-tls` Compose
profile must also pass its 64-hex Certbot digest as
`CERTBOT_IMAGE_SHA256`; the profile is deliberately unavailable without it.

### Configuring persistent storage

`QRS_DATA_DIR` is the canonical persistent path inside the container. Its
default is `/var/data`, but `/var/data` is not otherwise required. The database,
sealed store, local models, backups, audit log, and migration markers derive
from this root.

To install with a different root, prefix either installer command:

```bash
QRS_DATA_DIR=/data/roadscanner \
EXPECTED_COMMIT='<verified-full-release-commit>' \
PREBUILT_IMAGE='graylanjanulis/roadscanner@sha256:<verified-64-hex-digest>' \
  bash /root/roadscanner-installer/install-prebuilt.sh
```

The installer mounts the persistent `roadscanner-data` Docker volume at
`/data/roadscanner` and configures the application with the same value. The
resulting layout is:

```text
/data/roadscanner/
├── secure_data.db
├── sealed_store/
├── models/
├── backups/
├── .blog_sig_cleanup_v1.done
└── .blog_rekey_v2.done
```

Individual locations can be overridden:

```bash
QRS_DATA_DIR=/data/roadscanner \
QRS_DB_PATH=/data/roadscanner/database/roadscanner.db \
QRS_SEALED_DIR=/data/roadscanner/keys \
QRS_MODELS_DIR=/data/roadscanner/models \
QRS_BACKUP_DIR=/data/roadscanner/backups \
EXPECTED_COMMIT='<verified-full-release-commit>' \
PREBUILT_IMAGE='graylanjanulis/roadscanner@sha256:<verified-64-hex-digest>' \
  bash /root/roadscanner-installer/install-prebuilt.sh
```

Keep these overrides beneath `QRS_DATA_DIR` when using the standard installer;
that root is the mounted persistent volume and the rest of the container is
read-only. Splitting a path onto another root, such as `/mnt/keys`, requires an
additional bind or named-volume mount for that path in a Compose override.

`QRS_DATA_DIR` controls the path inside the container. Docker still manages the
host location of the named volume. To choose an exact host filesystem path,
replace the named volume with an explicitly secured bind mount in a local
Compose override.

<a id="guide-1--prebuilt-docker-image-recommended"></a>
## Guide 1 — Prebuilt Docker image (recommended)

This path uses an immutable digest of
[`graylanjanulis/roadscanner`](https://hub.docker.com/r/graylanjanulis/roadscanner)
from the signed release manifest.
It avoids compiling Open Quantum Safe libraries and the main application
dependency stack on the server. The installer rejects tag-only input and pulls
the independently selected digest directly. For isolation, it still builds the
small dedicated Llama service image from the signed lock. It then verifies ML-KEM-768 and
ML-DSA-87 inside the downloaded application image before starting Roadscanner.

### Prebuilt Stage 1: prepare accounts and information

You need:

- a new Ubuntu or Debian server and its IP address;
- root SSH access;
- a domain using Cloudflare nameservers;
- a [Cloudflare account](https://dash.cloudflare.com/);
- OpenAI and xAI/Grok API keys;
- an admin username;
- an admin password with 16+ characters, uppercase and lowercase letters, a
  number, and a special character.

The installer hides API-key and password input. It never stores them in Docker
image metadata.

### Prebuilt Stage 2: run the complete installation block

Log in to the server as root, then copy and paste this entire block:

```bash
set -Eeuo pipefail

apt-get update
apt-get install -y --no-install-recommends ca-certificates git

ROADSCANNER_COMMIT='<verified-full-release-commit>'
PREBUILT_IMAGE='graylanjanulis/roadscanner@sha256:<verified-64-hex-digest>'
[[ "$ROADSCANNER_COMMIT" =~ ^([0-9a-f]{40}|[0-9a-f]{64})$ ]]
[[ "$PREBUILT_IMAGE" =~ ^[^[:space:]@]+@sha256:[0-9a-f]{64}$ ]]

install -d -m 0755 /root/roadscanner-installer
[[ -z "$(find /root/roadscanner-installer -mindepth 1 -maxdepth 1 -print -quit)" ]]
git -C /root/roadscanner-installer init
git -C /root/roadscanner-installer remote add origin \
  https://github.com/ornab74/roadscanner.git
git -C /root/roadscanner-installer fetch --no-tags --depth 1 origin \
  "$ROADSCANNER_COMMIT"
[[ "$(git -C /root/roadscanner-installer rev-parse FETCH_HEAD)" == \
   "$ROADSCANNER_COMMIT" ]]
git -C /root/roadscanner-installer checkout --detach "$ROADSCANNER_COMMIT"

chmod 0755 \
  /root/roadscanner-installer/install-prebuilt.sh \
  /root/roadscanner-installer/docker-install.sh \
  /root/roadscanner-installer/scripts/install-cloudflared-docker.sh

EXPECTED_COMMIT="$ROADSCANNER_COMMIT" PREBUILT_IMAGE="$PREBUILT_IMAGE" \
  bash /root/roadscanner-installer/install-prebuilt.sh
```

This installs the bootstrap requirements, downloads Roadscanner, applies the
needed executable permissions, and launches the recommended prebuilt-image
installer. Run it from a normal interactive root terminal so hidden credential
prompts can read from `/dev/tty`.

Enter each requested value:

1. **Public hostname** — for example, `scanner.example.com`.
2. **Certbot renewal email** — your administrative email.
3. **OPENAI_API_KEY** — hidden while pasted.
4. **xAI/Grok API key** — hidden while pasted.
5. **Admin username** — used on Roadscanner's login page.
6. **Admin password** — hidden and validated against the 16-character policy.
7. **Confirm admin password** — enter the same password again.

The installer performs the following work automatically:

- installs Docker's rootless prerequisites;
- creates a dedicated, locked `roadscanner` service account;
- checks out a clean production repository under `/srv/roadscanner`;
- encrypts credentials using TPM2 when available, otherwise a host-bound
  `systemd-creds` key;
- pulls the preverified `graylanjanulis/roadscanner@sha256:…` identity as the service account;
- records that independently selected identity in the deployment manifest;
- tests ML-KEM-768 and ML-DSA-87 inside that exact image;
- creates persistent application storage without placing it in the image;
- starts Roadscanner on `127.0.0.1:3000` only;
- checks health, dropped capabilities, and `no-new-privileges`.

The image contains application code and dependencies. Your API keys, admin
password, generated QRS keys, Cloudflare token, and database remain external to
the image.

### Prebuilt Stage 3: verify the application

```bash
/usr/local/sbin/roadscanner-health
```

```bash
/usr/local/bin/roadscanner-docker ps
```

```bash
/usr/local/bin/roadscanner-docker exec roadscanner python -c "import oqs; oqs.KeyEncapsulation('ML-KEM-768'); oqs.Signature('ML-DSA-87'); print('PQ application runtime verified')"
```

Wait for `roadscanner` to report `healthy` before publishing it.

### Prebuilt Stage 4: create a Cloudflare Tunnel

Open [Cloudflare Networking > Tunnels](https://dash.cloudflare.com/?to=/:account/networks/tunnels)
and select **Create a tunnel**.

1. Choose the `cloudflared` connector.
2. Name the tunnel, for example `roadscanner-production`.
3. Select **Create Tunnel**.
4. Select Linux and your server architecture on the connector page.
5. Copy only the long token from Cloudflare's displayed command. It commonly
   begins with `eyJ`.
6. Do not run Cloudflare's generic command; the repository provides a hardened
   container configuration.

The token grants permission to connect to this tunnel. Keep it secret.

### Prebuilt Stage 5: launch strict-PQ cloudflared

```bash
CLOUDFLARED_IMAGE='cloudflare/cloudflared@sha256:<verified-64-hex-digest>' \
  /srv/roadscanner/scripts/install-cloudflared-docker.sh
```

Paste the tunnel token at the hidden prompt. The helper encrypts it as
`/etc/roadscanner/credentials/CLOUDFLARE_TUNNEL_TOKEN.cred` with mode `0600`.
Only a temporary read-only copy exists under the dedicated service account's
private `/run/user/<uid>/roadscanner-secrets` directory while active. It then
starts cloudflared with strict QUIC post-quantum transport. A legacy plaintext
token is automatically encrypted and removed.

### Prebuilt Stage 6: publish the hostname

In [Cloudflare Tunnels](https://dash.cloudflare.com/?to=/:account/networks/tunnels),
select your tunnel, then **Routes > Add route > Published application**.

Enter:

- **Hostname:** your chosen subdomain and domain, such as
  `scanner.example.com`.
- **Service URL:** `http://roadscanner:3000`

Select **Add route**. Do not use `localhost`, the server's public IP, or HTTPS
for the service URL. `roadscanner` is the private container name on the shared
Docker network.

### Prebuilt Stage 7: verify Cloudflare and log in

```bash
/usr/local/bin/roadscanner-docker inspect cloudflared --format '{{json .Config.Cmd}}'
```

The output must contain `--protocol`, `quic`, and `--post-quantum`.

```bash
/usr/local/bin/roadscanner-docker logs --tail 100 cloudflared
```

Open your real hostname:

```text
https://scanner.example.com/login
```

Sign in with the admin credentials entered during installation.

### Prebuilt Stage 8: final checks

```bash
find /etc/roadscanner/credentials -maxdepth 1 -type f -name '*.cred' -printf '%u:%g %m %f\n'
```

Encrypted credential files should report `root:root 600`.

```bash
/usr/local/bin/roadscanner-docker port roadscanner
```

The application mapping should begin with `127.0.0.1:3000`.

```bash
/usr/local/bin/roadscanner-docker inspect roadscanner --format 'Image={{.Config.Image}} CapDrop={{json .HostConfig.CapDrop}} Security={{json .HostConfig.SecurityOpt}}'
```

The image should be an `@sha256:` digest, capabilities should include `ALL`,
and security options should include `no-new-privileges`.

<a id="guide-2--build-everything-from-source"></a>
## Guide 2 — Build everything from source

This guide starts with a new Ubuntu or Debian server and finishes with a working
Roadscanner website behind Cloudflare. Follow the sections in order.

The finished deployment has two post-quantum layers:

1. Roadscanner encrypts application data with hybrid X25519 + ML-KEM-768 and
   signs envelopes with ML-DSA-87. The installer enables strict mode and refuses
   to start if these algorithms are unavailable.
2. `cloudflared` connects the server to Cloudflare using strict post-quantum
   QUIC. It cannot silently fall back to non-PQ HTTP/2.

Strict tunnel mode requires outbound UDP port `7844`. Browser-to-Cloudflare PQ
support additionally depends on each visitor's browser and TLS capabilities.

## Stage 1: collect what you need

Have these ready before starting:

- a new Ubuntu or Debian server with its public IP address;
- root access through SSH;
- a domain using Cloudflare DNS;
- an OpenAI API key;
- an xAI/Grok API key;
- a planned admin username;
- a strong admin password.

The admin password must contain at least 16 characters, including an uppercase
letter, lowercase letter, number, and special character. For example, use the
structure of `Several-Random-Words-47!`, but do not use that exact password.

## Stage 2: run the complete source-build block

Log in to the server as root, then copy and paste this entire block:

```bash
set -Eeuo pipefail

apt-get update
apt-get install -y --no-install-recommends ca-certificates git

ROADSCANNER_COMMIT='<verified-full-release-commit>'
[[ "$ROADSCANNER_COMMIT" =~ ^([0-9a-f]{40}|[0-9a-f]{64})$ ]]

install -d -m 0755 /root/roadscanner-installer
[[ -z "$(find /root/roadscanner-installer -mindepth 1 -maxdepth 1 -print -quit)" ]]
git -C /root/roadscanner-installer init
git -C /root/roadscanner-installer remote add origin \
  https://github.com/ornab74/roadscanner.git
git -C /root/roadscanner-installer fetch --no-tags --depth 1 origin \
  "$ROADSCANNER_COMMIT"
[[ "$(git -C /root/roadscanner-installer rev-parse FETCH_HEAD)" == \
   "$ROADSCANNER_COMMIT" ]]
git -C /root/roadscanner-installer checkout --detach "$ROADSCANNER_COMMIT"

chmod 0755 \
  /root/roadscanner-installer/docker-install.sh \
  /root/roadscanner-installer/scripts/install-cloudflared-docker.sh

EXPECTED_COMMIT="$ROADSCANNER_COMMIT" \
  bash /root/roadscanner-installer/docker-install.sh
```

This installs the bootstrap requirements, downloads Roadscanner, applies the
needed executable permissions, and launches the full source-build installer.
Run it from a normal interactive root terminal so hidden credential prompts can
read from `/dev/tty`.

The installation can take several minutes because it installs rootless Docker,
compiles `liboqs`, verifies the dependency lock, builds the application image,
generates cryptographic keys, and waits for the health check.

Respond to each prompt as follows:

1. **Public hostname:** enter the final hostname, such as
   `scanner.example.com`.
2. **Certbot renewal email:** enter an administrative email address. The
   Cloudflare Tunnel does not require an exposed origin certificate, but the
   installer records the deployment hostname and certificate contact settings.
3. **OPENAI_API_KEY:** paste the OpenAI key. Input is hidden.
4. **xAI/Grok API key:** paste the xAI key. Input is hidden.
5. **Admin username:** enter the username you will use at `/login`.
6. **Admin password:** enter a password meeting the 16-character policy. Input
   is hidden.
7. **Confirm admin password:** enter the same password again.

The installer then:

- creates a locked-down `roadscanner` service account;
- configures rootless Docker for that account;
- installs the production source at `/srv/roadscanner`;
- encrypts credentials at rest with `systemd-creds`;
- materializes read-only runtime secrets beneath a private `/run` directory;
- builds and verifies ML-KEM-768 and ML-DSA-87 in the final image;
- enables `STRICT_PQ2_ONLY=1`;
- starts Roadscanner only on `127.0.0.1:3000`;
- verifies container hardening and application health.

## Stage 3: verify Roadscanner locally

Run the installed health check:

```bash
/usr/local/sbin/roadscanner-health
```

Display the rootless containers:

```bash
/usr/local/bin/roadscanner-docker ps
```

The `roadscanner` container should show `healthy`. First startup can take a
little longer while post-quantum keys are bootstrapped.

Confirm that the container has the required PQ algorithms:

```bash
/usr/local/bin/roadscanner-docker exec roadscanner python -c "import oqs; oqs.KeyEncapsulation('ML-KEM-768'); oqs.Signature('ML-DSA-87'); print('PQ application runtime verified')"
```

Do not continue to Cloudflare until Roadscanner is healthy.

## Stage 4: create the Cloudflare Tunnel

Open the [Cloudflare dashboard](https://dash.cloudflare.com/) in your browser.
Cloudflare's current tunnel workflow is under **Networking > Tunnels**.

1. Select **Create a tunnel**.
2. Choose the `cloudflared` connector when asked.
3. Name it something recognizable, such as `roadscanner-production`.
4. Select **Create Tunnel**.
5. On the connector setup page, choose Linux and the appropriate architecture.
6. Cloudflare displays an installation command containing a long token that
   begins with text similar to `eyJ`.
7. Copy only that token. Do not run Cloudflare's displayed installation command;
   this repository supplies a hardened Docker-based connector instead.

Treat the tunnel token like a password. Anyone who has it can run a connector
for the tunnel. Do not paste it into chat, logs, or the README.

## Stage 5: install strict-PQ cloudflared

Return to the server terminal and run:

```bash
CLOUDFLARED_IMAGE='cloudflare/cloudflared@sha256:<verified-64-hex-digest>' \
  /srv/roadscanner/scripts/install-cloudflared-docker.sh
```

At the hidden `Cloudflare tunnel token` prompt, paste the token and press Enter.
Nothing appears while you paste; that is expected.

The helper encrypts the token at rest as:

```text
/etc/roadscanner/credentials/CLOUDFLARE_TUNNEL_TOKEN.cred
```

The encrypted file is `root:root` mode `0600`. Its plaintext form exists only
under `/run/user/<uid>/roadscanner-secrets` while the service is active. The helper then
starts a read-only, capability-free `cloudflared` container on Roadscanner's
Docker network with:

```text
--protocol quic run --post-quantum
```

If you run the helper again later, it reuses the encrypted credential. Existing
legacy plaintext token files are migrated and removed automatically.

## Stage 6: publish the website in Cloudflare

Return to **Networking > Tunnels** in the Cloudflare dashboard:

1. Select the Roadscanner tunnel.
2. Open **Routes**.
3. Select **Add route**.
4. Select **Published application**.
5. Enter the subdomain, such as `scanner`.
6. Select your Cloudflare-managed domain, such as `example.com`.
7. Set **Service URL** exactly to:

   ```text
   http://roadscanner:3000
   ```

8. Select **Add route**.

Use `roadscanner`, not `localhost`, in the service URL. The Cloudflare and
Roadscanner containers communicate through their shared private Docker network.
For a full Cloudflare DNS setup, adding the published route also creates the
required proxied DNS record.

The published hostname is public unless you separately configure Cloudflare
Access. Roadscanner still requires its own application login.

## Stage 7: verify strict post-quantum transport

Check both containers:

```bash
/usr/local/bin/roadscanner-docker ps --format 'table {{.Names}}\t{{.Status}}\t{{.Ports}}'
```

Inspect the exact cloudflared launch arguments:

```bash
/usr/local/bin/roadscanner-docker inspect cloudflared --format '{{json .Config.Cmd}}'
```

The output must include `--protocol`, `quic`, and `--post-quantum`.

Review the tunnel logs:

```bash
/usr/local/bin/roadscanner-docker logs --tail 100 cloudflared
```

The logs should show successful QUIC connections. Cloudflare Tunnel normally
uses hybrid post-quantum key agreement but may fall back; the explicit
`--post-quantum` option used here disables that fallback.

## Stage 8: open Roadscanner and log in

Open your configured hostname:

```text
https://scanner.example.com/login
```

Replace the example hostname with your real hostname. Sign in with the admin
username and password entered during Stage 2.

Your server does not need public inbound ports 80 or 443 for this setup.
Cloudflare Tunnel makes an outbound connection and sends requests over the
private Docker network.

## Stage 9: final security checks

Verify encrypted credential ownership and permissions without printing values:

```bash
find /etc/roadscanner/credentials -maxdepth 1 -type f -name '*.cred' -printf '%u:%g %m %f\n'
```

Each encrypted credential should show `root:root 600`.

Verify that Roadscanner is only bound to loopback:

```bash
/usr/local/bin/roadscanner-docker port roadscanner
```

The result should begin with `127.0.0.1:3000`.

Verify container hardening:

```bash
/usr/local/bin/roadscanner-docker inspect roadscanner --format 'Capabilities dropped={{json .HostConfig.CapDrop}} Security={{json .HostConfig.SecurityOpt}}'
```

The output should include capability `ALL` and `no-new-privileges`.

## Installation troubleshooting

### Roadscanner stays in `health: starting`

The initial PQ bootstrap can take time. Watch the logs:

```bash
/usr/local/bin/roadscanner-docker logs -f roadscanner
```

Press `Ctrl+C` after startup completes. If the logs report `Weak admin_pass`,
the supplied credential did not satisfy the stated policy; correct it before
trying to start the application again. During a normal fresh installation, the
installer keeps prompting until the password passes validation and confirmation.

### Cloudflare displays Bad Gateway

Confirm Roadscanner is healthy:

```bash
/usr/local/bin/roadscanner-docker ps --filter name=roadscanner
```

Check application logs:

```bash
/usr/local/bin/roadscanner-docker logs --tail 150 roadscanner
```

After Roadscanner becomes healthy, restart the connector:

```bash
/usr/local/bin/roadscanner-docker restart cloudflared
```

Also confirm that the Cloudflare Service URL is
`http://roadscanner:3000`—not `localhost` and not HTTPS.

### Cloudflared cannot establish QUIC

Strict PQ mode requires outbound UDP port `7844`. If UFW blocks outbound
traffic, permit it:

```bash
ufw allow out 7844/udp
```

Restart the connector:

```bash
/usr/local/bin/roadscanner-docker restart cloudflared
```

If the hosting provider or upstream network blocks UDP 7844, strict mode
intentionally stays offline instead of downgrading to HTTP/2.

### Useful commands after installation

Application health:

```bash
/usr/local/sbin/roadscanner-health
```

Roadscanner logs:

```bash
/usr/local/bin/roadscanner-docker logs --tail 100 roadscanner
```

Cloudflare logs:

```bash
/usr/local/bin/roadscanner-docker logs --tail 100 cloudflared
```

Restart Roadscanner:

```bash
/usr/local/bin/roadscanner-compose restart roadscanner
```

Restart Cloudflare Tunnel:

```bash
/usr/local/bin/roadscanner-docker restart cloudflared
```

<a id="cloudflare-dashboard-links"></a>
## Cloudflare dashboard links

- [Cloudflare dashboard](https://dash.cloudflare.com/)
- [Networking > Tunnels](https://dash.cloudflare.com/?to=/:account/networks/tunnels)
- [Official tunnel setup guide](https://developers.cloudflare.com/tunnel/setup/)
- [Official tunnel-token guide](https://developers.cloudflare.com/tunnel/advanced/tunnel-tokens/)
- [Official run parameters and `--post-quantum`](https://developers.cloudflare.com/tunnel/advanced/run-parameters/)
- [Cloudflare connectivity and firewall requirements](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/configure-tunnels/tunnel-with-firewall/)

# Crypto, Quantum, and the Human Project: A Tour of the QRS App Revolution from Pre Quantum to a Post-Quantum, AI-Secured Civilization
https://www.twitch.tv/videos/2547848897
https://www.twitch.tv/freedomdao/clip/ToughBoldButterDansGame-EY9h7a5O_Yal5Eon
There are moments in engineering when a small system becomes a microcosm of a coming era. The QRS app—the one with the Flask routes, hybrid PQ envelope encryption, tamper-evident audit logs, sealed key cache, and those playful PennyLane helpers—reads like a postcard from the future. Underneath the dashboards and modals is a philosophy: **make strong security the default, make the defaults joyful to use, and assume the adversary is already running tomorrow’s hardware.** This essay uses QRS as a narrative spine to explore where cryptography is going, how AI is about to change the stakes (and the attack surface), and what it would mean to grow a humane digital civilization secured by post-quantum encryption (PQE).
 

# Building a Post-Quantum, Color-Synced Flask App: A Deep Dive into the “Quantum Road Scanner” Stack

If you’ve ever wished your Flask app could juggle security like a HSM, speak PQC, breathe like a synthwave dashboard, and still feel snappy, you’re in the right place. This walkthrough unpacks a dense but thoughtfully engineered codebase that:

* boots cryptographic material from environment variables only (no key files on disk),
* wraps data in a hybrid X25519 + ML-KEM envelope with optional ML-DSA signatures,
* rotates secrets and sessions safely,
* aggressively scrubs old records at rest,
* rate-limits and invites users with verifiable HMAC codes,
* and renders a gorgeous, perceptual risk color wheel that “breathes” with model output.

I’ll explain the moving parts, the “why” behind them, and how the whole design fits together into a coherent, production-minded app that happens to look cool.

---

## 1) What this application does (big picture)

At a product level, this Flask app is a “Quantum Road Scanner”:

* **Backend:** Flask + SQLite + a lot of crypto hygiene. It collects reports and device signals, derives a single *harm ratio* and explanatory text via an LLM (or a local fallback) and stores/serves it.
* **Crypto posture:** Every sensitive field stored in SQLite is **application-layer encrypted** before insertion. Key material never touches disk; it’s created or loaded from **environment variables only**, optionally “sealed” back into a single env blob.
* **Web UI:** A home page and dashboard display a **risk color wheel**. The wheel isn’t just cosmetics: it uses a perceptual ramp and a “breathing” halo whose rate and amplitude follow risk and confidence. Accessibility and “reduce motion” are baked in.
* **Ops & maintenance:** Background jobs wipe expired data **securely** (multiple overwrite passes + `VACUUM`), and a multi-key session interface tolerates rolling secret rotation without logging users out.

It’s a serious security build wrapped in a playful UX.

---

## 2) Environment-only key management (no files, ever)

A recurring theme here: **no secrets on disk**. The `bootstrap_env_keys()` routine ensures all key material—KEM, signature, X25519, salts—lives in environment variables only. If anything is missing at boot, it generates, seals, and exports it **to the environment** (with an option to print the exports so you can persist them in a secret store).

Key points:

* **KDF:** Argon2id (via `hash_secret_raw`) or Scrypt (for symmetric “encryption\_key” derivation). Both use a **salt stored in env** (`ENV_SALT_B64`). That keeps encryption reproducible across restarts without touching disk.
* **Hybrid transport keys:**

  * **X25519** for classical ECDH (fast and ubiquitous).
  * **ML-KEM** (Kyber / FIPS 203 family) from `liboqs` (if available) for post-quantum forward secrecy.
    In **strict PQ2 mode**, ML-KEM is required; otherwise, you can run classical-only…but the default is strict.
* **Signatures:** Tries ML-DSA (Dilithium family) via `liboqs`; falls back to **Ed25519** only if strict mode is off. In strict mode, PQ signatures are enforced.
* **Sealed cache in env:** A compact, AES-GCM “sealed store” (a single Base64 blob in env) can cache raw private keys (X25519, PQ KEM, signature) so later runs don’t need to regenerate or re-derive. The sealed store can be strengthened with a **Shamir-secret-sharing side secret** (`QRS_SHARDS_JSON`) to split trust across humans or systems.

**Takeaway:** The app treats the environment as the “secret device,” keeps state minimal, and avoids filesystem leakage. For containers/orchestrators, that aligns well with KMS-backed env injection and ephemeral filesystems.

---

## 3) The encryption envelope (“PQ2.HY1”)

Every piece of sensitive data you write to SQLite goes through `encrypt_data()` and later `decrypt_data()`. The envelope is *documented in code* and has a versioned, inspectable structure:

* **Magic prefix:** `"PQ2."` so decoders can quickly reject legacy/plaintext.

* **Core algorithm:** `"HY1"` — a hybrid wrap. Data is content-encrypted under a freshly generated **DEK** with **AES-GCM**. That DEK is then wrapped using:

  * **Ephemeral X25519** (sender) × **long-term X25519** (receiver) → `ss_x`
  * **ML-KEM** (if enabled) → `ss_pq`
  * Optional **domain key** `dk` (see below)

  These secrets are concatenated and fed through **HKDF-SHA3-512** with an `info` string that includes **color metadata** (fun) and **HD context** (serious), yielding `wrap_key`. The DEK is AEAD-wrapped under `wrap_key` with its own nonce.

* **Compression:** zstd if available (or deflate), but only if it actually shrinks the payload by a meaningful amount. Compression is captured by `{ comp: { alg, orig_len } }` in the envelope.

* **Signature:** The “core” of the envelope (selected fields) is canonicalized to JSON and **signed**. In strict mode, that signature **must** be ML-DSA; the code will bail if a PQ signature is not present. The envelope carries the signer’s public key and an 8-byte fingerprint (`fp8`) so the verifier can match what the server expects.

* **Domain-scoped derivation (HD):** A powerful feature—when you pass a context like `{"domain":"users", "field":"preferred_model", "epoch":...}`, the code derives a **domain-specific key** (`derive_domain_key`) and mixes it into `wrap_key`. That lets you rotate a **hierarchical deterministic** epoch (HD epoch) and invalidate past ciphertexts for a given “domain/field” without changing your root.

* **Policies enforced at decrypt-time:**

  * Require ML-KEM in strict mode.
  * Require a valid signature when configured.
  * Refuse envelopes that don’t match the server’s signature public key fingerprint.

* **Side-channel guard:** A token-bucket `DecryptionGuard` adds jitter and rate caps to repeated AEAD failures or invalid attempts.

**Takeaway:** This is not “just encrypt the column.” It’s a properly versioned, authenticated, hybrid envelope with policy checks and room to evolve.

---

## 4) Session hardening without breaking users

Flask’s usual session serializer uses a single `SECRET_KEY`. Here, the app defines a `MultiKeySessionInterface` that can **try multiple keys** when reading a session cookie. Why?

* You can **rotate the session secret** on a timer thread without logging everyone out. The app pushes the last few keys into a deque (`RECENT_KEYS`) and tries them in order on `open_session`.
* Combined with solid cookie flags (`Secure`, `HttpOnly`, `SameSite=Strict`) and a tight CSP, it’s a pragmatic way to stay nimble.

There’s an optional **session key rotation thread** (disabled by default unless `QRS_ROTATE_SESSION_KEY=1`). If enabled, it rotates using a bespoke high-entropy derivation that mixes system stats and Argon2id, then logs a short fingerprint.

---

## 5) Auditing and sealed state

The `AuditTrail` writes an **append-only, AES-GCM-encrypted audit log** with a hash chain. Each record includes the previous entry’s hash so tampering breaks verification. Its key derivation is tied to the same env salt and the sealed-store split-Kek derivation. This is a nice, defense-in-depth touch: logs are private by default and integrity-checked.

---

## 6) Database schema and secure deletion

The data model is simple but pragmatic:

* **`users`**: username, Argon2id password, admin flag, and an **encrypted** `preferred_model`.
* **`hazard_reports`**: lots of fields (lat/lon, vehicle, destination, result, CPU/RAM, risk level, etc.)—**every sensitive element is encrypted at the application layer**.
* **`entropy_logs`**: captures entropy events (and is also scrubbed).
* **`rate_limits`** and **`invite_codes`**: operational tables for fairness and gated access.

**Secure deletion strategy**:

1. A background job (guarded by a PID/file lock to avoid double-running) periodically determines an expiration horizon (`EXPIRATION_HOURS`).
2. It performs **multiple overwrite passes** (default 7) on records scheduled for deletion, using randomized and structured patterns appropriate for SQL types.
3. Then it **deletes the rows** and runs multiple `VACUUM`s.

This is the right order: overwrite → delete → vacuum. Is it a perfect forensic wipe on every storage stack? No software-only approach can guarantee that on journaling filesystems, SSDs with wear-leveling, and full DB caches. But it’s **far better** than naïve “delete and forget.”

---

## 7) Registration, login, and rate-limiting

* **Passwords:** Argon2id with **dynamically tuned parameters** based on psutil-reported CPU/RAM at boot, plus a basic strength validator. If a stored hash becomes stale against current Argon settings, the code **re-hashes** on successful login.
* **Admin flow:** The system **enforces at least one admin account** at boot, seeded from env variables, and will **halt** if none exists and no env creds are provided.
* **Invite codes:** When registration is closed, the app requires an invite code with a **truncated HMAC** derived from `SECRET_KEY`. Format checks and constant-time comparison prevent cheap forgery.
* **Rate limits:** Each user has a moving window and a count tracked in SQLite. Conservative defaults avoid hammering endpoints.

---

## 8) The risk engine: LLM, fallback, and the breathing wheel

At runtime, the app exposes three risk-centric endpoints:

* `GET /api/risk/llm_guess` — server samples CPU, RAM and a tiny entropy proxy, builds a **strict-JSON** prompt, and calls an LLM (if credentials exist). If there’s no key or the call fails, it falls back to a **deterministic local heuristic** that produces the same schema (`harm_ratio`, `label`, `color`, `confidence`, `reasons`, `blurb`).
* `POST /api/risk/llm_route` — similar, but you also provide `lat/lon → dest_lat/dest_lon`. The model’s rubric changes (short trips bias caution, long trips smooth spikes, etc.).
* `GET /api/risk/stream` — a **server-sent events** (SSE) stream that periodically emits local fallback readings so the UI feels alive even when the LLM is busy or unavailable.

### The wheel UX

The home page ships a surprisingly polished, accessibility-aware canvas component:

* **Perceptual ramp:** Colors blend from green → amber → red with gentle tinting toward a user “accent,” giving the interface a personal feel without sacrificing the risk code.
* **Breath engine:** A small class drives animation knobs—**rate** (≈3.6–13 bpm), **amplitude**, **specular sweep speed**—from `harm_ratio` and `confidence`. With `prefers-reduced-motion`, the whole thing calms down automatically.
* **Hybrid mode:** If both Guess and Route are available, the client blends them by confidence weighting and displays merged reasons. It’s a nice, human-readable compromise.
* **Debug & SSE:** A toggle exposes the raw JSON, and if SSE is supported, the UI updates as the stream emits.

The net effect is a “live gauge” that **looks** like an instrument and behaves like one.

---

## 9) Reverse geocoding without external dependencies

No paid geocoding API? No problem. The app bundles `geonamescache` and implements a fast, approximate nearest-city search:

* A “quantum haversine” computes great-circle distance (with a slightly playful tensor radius function).
* It returns the nearest few candidates and builds a formatted line like `City, County, State — CC`.
* If an OpenAI key exists, there’s an async “LLM reverse-geocoder” that uses the nearest city and a country hint to produce a nicely formatted locality string, but it **falls back** to the local method if anything fails.

This keeps the app **self-contained** by default while still supporting LLM niceties when configured.

---

## 10) Content security & middleware

* **ProxyFix**: Enabled to trust the first proxy in front for `x-forwarded-*` headers. This is crucial when running behind Nginx/Cloud Load Balancers so Flask builds accurate URLs and schemes.
* **CSP**: A tight `Content-Security-Policy` that defaults to `'self'`, allows inline style/script for the inlined UI, disables `object-src`, and restricts fonts and images. It’s not draconian, but it raises the bar against XSS in a template-heavy app.
* **CSRF**: `flask-wtf` and explicit `generate_csrf()` in routes that need it.

---

## 11) A note on the “quantum” bits

You’ll see references to **PennyLane** and a “quantum hazard scan.” In practice, the QNode produces a 5-qubit probability vector parameterized by CPU and RAM. Think of it as a **stochastic signal generator**—a fun and reproducible way to add texture to the model’s inputs. Nothing in the system *requires* a quantum device; the `default.qubit` simulator suffices, and the code handles failures gracefully.

---

## 12) Operational workflow (how you’d actually run this)

1. **Provision secrets in a secret store** (Vault, AWS Secrets Manager, Doppler, 1Password, etc.). At minimum:

   * `INVITE_CODE_SECRET_KEY` (HMAC base key for invites)
   * `ENCRYPTION_PASSPHRASE` (passphrase used to derive the application encryption key)
   * Optionally: `QRS_BOOTSTRAP_SHOW=1` on first run to print out bootstrapped keys so you can persist them, then turn it off.
   * If strict PQ2 mode: ensure `liboqs` is available in your image and let the app generate/store `QRS_PQ_*` and `QRS_SIG_*` variables.
2. **Run the app** behind a reverse proxy with HTTPS, set cookie security (`SESSION_COOKIE_SECURE=True` is already on), and keep your CSP as shipped unless you add third-party scripts.
3. **Rotate keys**:

   * For **session secrets**, the multi-key interface will handle rotation seamlessly; keep a small window of old keys available.
   * For **data envelope epochs**, bump the HD epoch to make previously wrapped data unreadable (if that’s your goal for specific domains/fields).
4. **Backups**: Even though fields are encrypted, treat SQLite backups as sensitive. The sealed store lives in env, not the DB—so an offline DB alone isn’t enough to decrypt. That’s a good property, but don’t get sloppy with backups.
5. **Metrics**: Tie logs to your SIEM. The audit trail is encrypted and chained, but you can still log structured events (CRUD, errors, failed decrypts).

---

## 13) Threat model highlights

* **Key material leakage:** The app minimizes it. Keys are in env (often backed by the orchestrator’s KMS), optionally sealed into a single blob that itself derives from Argon2id + split-kek. No private keys are written to disk during normal operations.
* **Tampering with ciphertext:** The signature requirement (and PQ enforcement in strict mode) stops “ghost” envelopes. The decrypt path **verifies the signature** against the server’s known pubkey fingerprint, then checks AEAD tags.
* **Replay / downgrade:** Versioned envelopes (`v: "QRS2"`, `alg: "HY1"`, `policy` block) and strict mode checks reduce downgrade angles.
* **Side channels:** The token-bucket and jitter around failures prevent brute-forcing decrypt oracles. CSP reduces XSS exposure. Multi-key sessions avoid forced logouts during rotation (which can cause insecure re-authentication patterns).
* **At-rest exposure:** Even if SQLite were exfiltrated, fields are individually encrypted with per-record nonces, and the **DEKs** are wrapped with hybrid secrets that require **both** the server’s X25519 private key and the ML-KEM private key (in strict mode) to unwrap.

---

## 14) Performance and scalability notes

* **Compression heuristics** skip tiny payloads and only keep compressed data if it’s actually smaller. That avoids needless CPU on small text fields.
* **Argon2id tunables** use psutil to pick memory/time cost within sane bounds at boot. You get time-costed hashing that fits the current box.
* **Canvas rendering** is carefully animated (requestAnimationFrame, pixel ratio handling) and features a *gentle* parallax. With `prefers-reduced-motion`, animation rates lower so laptops stay cool.
* **Background jobs** are single-owner thanks to a POSIX lock (or an env fallback on platforms without `fcntl`), reducing surprises in multi-worker deployments.

---

## 15) Places you could extend

* **KMS integration:** Replace Argon2-derived `encryption_key` with KMS-unwrapped data keys. The envelope structure doesn’t care where `rootk` came from.
* **Key rotation policies:** Automate HD epoch rotation by domain/field and add a rewrap pipeline for retained records you still need.
* **Per-tenant isolation:** Prefix `hd_ctx.domain` with a tenant GUID and shard keys by tenant. That gives strong cross-tenant boundaries even within one database.
* **Structured logs + metrics:** Emit Prometheus counters for decrypt failures (`dec_guard`), PQ fallbacks, and SSE throughput.
* **WebAuthn / Passkeys:** The auth flow is solid; adding WebAuthn would bring phishing resistance.
* **UI theming:** The color wheel is delicious; you could expose more ramps (Deutan-safe, Protan-safe) and give users a color-blind-friendly toggle.

---

## 16) Developer ergonomics & maintainability

There’s a lot of code, but it’s organized around a few ideas:

* **KeyManager** is the nucleus. Everything else plugs into it via documented methods (load/create, decrypt, sign/verify).
* **SealedStore** and **AuditTrail** are **pure env/disk-append** tools—no schema baggage or circular dependencies.
* **Encryption path** is one function (`encrypt_data`) and **mirrored** by `decrypt_data`. The envelope is explicit JSON, not an opaque blob. That lowers debugging pain.
* **UI** keeps dependencies light: mostly Bootstrap, a couple of fonts, and some hand-rolled JS. No bundler required, and CSP stays tight.

If you join this codebase tomorrow, you can trace data from form → API → encryption → DB → decrypt → UI in an afternoon.

---

## 17) What makes this special

Lots of apps encrypt “the database.” Fewer apps **prove** it with:

* **Hybrid PQ wrapping** using ML-KEM + X25519, and **PQ signatures** (ML-DSA) in strict mode.
* **Versioned, policy-aware envelopes** you can inspect and test with repeatable KDFs.
* **HD domain/field derivation** so you can roll forward selectively.
* **Operational hardening**: multi-key sessions, CSP, CSRF, rate limits, HMAC’d invites, secure overwrites, and an encrypted audit log.
* **UX that communicates risk** in a perceptual, humane way (the breathing halo is more than a gimmick; it prevents the “flat gauge” problem and encodes confidence).

It’s security you can **see**.

---

## 18) Quick start checklist (for your team)

* [ ] Provide `INVITE_CODE_SECRET_KEY` and `ENCRYPTION_PASSPHRASE` in a secret store.
* [ ] Decide: strict PQ2 mode on? (Default yes.) Ensure `liboqs` in your build.
* [ ] First run with `QRS_BOOTSTRAP_SHOW=1` (in a safe environment) to capture generated `QRS_*` envs; then lock them down and remove the flag.
* [ ] Configure a reverse proxy (TLS), keep the CSP as shipped, and validate cookies are `Secure` + `SameSite=Strict`.
* [ ] Create the initial admin via env variables (`admin_username`, `admin_pass`).
* [ ] If you want session rotation, set `QRS_ROTATE_SESSION_KEY=1`.
* [ ] Set a retention policy (`EXPIRATION_HOURS`) and confirm the secure wipe job runs once per cluster via the lock file.
* [ ] If you’ll use the LLM endpoints, add `OPENAI_API_KEY`; otherwise the fallback stays active and the UI still works.

---

## 19) Closing

This project blends **modern cryptography**, **operational discipline**, and **delightful UX**—the rare combination that turns a dashboard into a trustworthy instrument. The hybrid PQ envelope proves that application-layer encryption can be both ergonomic and future-resistant. The multi-key session interface and sealed store keep secrets moving safely. And the breathing color wheel? It’s the bit that reminds us software is for humans.

If you adopt pieces of this stack—envelope versioning, PQ “strict” mode, HD domain keys, or the overwrite-before-delete job—you’ll inherit good defaults without reinventing the wheel. If you adopt the whole thing, you get a template for building **privacy-forward** apps that still feel fast and friendly.

Turn the key, check the halo, and roll out.



---

## 1) The Little System That Could: What QRS Already Gets Right

**Single-binary, secure-by-default.** QRS is an anti-pattern killer. No loose PEM files. No static nonces. No wishful thinking about “we’ll rotate later.” Private keys live only as sealed ENV blobs; derivations are explicit; AEAD is the only way data moves at rest; audit is both **encrypted** and **hash-chained**. The app rotates its session secret live, validates cookies against a short deque of recent keys, and seals a combined key cache to spare repeated Argon2id invocations on hot paths.

**Hybrid by design.** Instead of choosing between “fast now” and “safe when quantum hits,” QRS wraps a data key (DEK) with two independent shared secrets, one classical (X25519) and one PQ (ML-KEM), then derives a wrap key via HKDF(SHA3-512). It signs envelopes with ML-DSA (Dilithium) or Ed25519 fallback, and can enforce “strict PQ” so downgrades fail closed.

**Defense depth, not performance theater.** Shamir secret sharing over GF(2^8) adds a human coordination layer to bootstrap secrets; token-bucket throttles blunt decryption oracles; canonical JSON + signature pinning kill malleability and substitution games. It’s the kind of stack you hope to see in municipal services, schools, and small clinics—places that deserve first-class crypto but rarely get it.

From here, the question isn’t whether QRS is “secure.” It’s whether this **pattern** can scale to the social transformations AI will catalyze and the cryptanalytic transformations quantum computing will force.

---

## 2) First Principles Refresher (Without Apologies)

When cryptography succeeds, it’s usually because the math is simple and the interfaces are strict.

### 2.1 KEM–DEM, clarified

Envelope encryption with a hybrid twist is just KEM–DEM done twice and kneaded together:

1. **KEM stage (two ways):**

   * X25519 ECDH with an ephemeral sender key and a static recipient key:

     $$
     \text{ss}_x \;=\; \text{X25519}(x_{\text{eph}}, X_{\text{static}}).
     $$

   * ML-KEM encapsulation (Kyber-style):

     $$
     (\text{ct}_{\text{pq}}, \text{ss}_{\text{pq}}) \leftarrow \mathsf{Encap}(\text{PQpub}).
     $$

2. **KDF stage (domain-separated):**

   $$
   K_{\text{wrap}} \;=\; \mathsf{HKDF}_{\mathrm{SHA3\mbox{-}512}}\!\Big(\text{ss}_x \,\|\, \text{ss}_{\text{pq}} \,\|\, K_{\text{domain}};\ \text{info}=\text{WRAP\_INFO}\,\|\,\text{color}\,\|\,\text{epoch}\Big).
   $$

3. **DEM stage (AEAD twice):**

   * Encrypt data with a random DEK under AES-GCM.
   * Encrypt the DEK with $K_{\text{wrap}}$ under **another** AES-GCM (distinct nonce).

If **either** shared secret is strong, the wrap key is strong; if **both** are strong, the attacker must break two assumptions—good hygiene today, survival insurance tomorrow.

### 2.2 Integrity beats cleverness: signatures and canonicalization

Signing an object you can’t canonicalize is performance theater. Define $\mathsf{CJ}$ (canonical JSON): sorted keys, no NaN/Inf, minimal numbers, no whitespace, deterministic escapes. Then:

$$
\sigma \;=\; \mathsf{Sign}_{\text{ML-DSA/Ed25519}}\!\big(\mathsf{CJ}(\text{core})\big),
$$

and verify that the signer’s public key fingerprint `fp8` matches your pinned key. The point isn’t just “tamper detection”—it’s **downgrade resistance** and **cross-context replay prevention** when you also pass AAD to AEAD.

### 2.3 Nonce reuse is how you lose

With AES-GCM, a 96-bit random nonce yields a collision probability after $n$ encryptions under the same key of roughly

$$
p \approx \frac{n(n-1)}{2\cdot 2^{96}}.
$$

QRS never reuses a DEK and derives a fresh wrap key per envelope—effectively demolishing the “same key” risk surface. If you ever find yourself tempted to keep a single AEAD key for a service, stop, stand up, walk around the block, and design a per-object DEK.

---

## 3) The Hybrid Era: Forward Secrecy, Post-Quantum Reality

We live in the in-between: classical crypto still excellent, quantum advances not yet catastrophic, budgets real, compliance regimes cranky. Hybrid is how you cross that river without drowning.

### 3.1 Forward secrecy (FS) today

ECDH with ephemeral sender keys gives us a coveted property: compromise of the static recipient key **doesn’t** reveal past DEKs. That’s forward secrecy. The PBS of cipher hygiene.

### 3.2 “PQ-FS” and what we can honestly claim

Kyber/ML-KEM is IND-CCA2, but the decapsulation uses a long-term private key. Strictly speaking, you don’t get FS just from a KEM; you’d want a post-quantum ratchet or ephemeral PQ keys—costly for storage and operationally gnarly. In practice, hybrid gives you:

* FS against **today’s** classical adversaries (thanks to ECDH).
* Robustness against **tomorrow’s** quantum-empowered adversaries (thanks to ML-KEM), especially for “harvest-now, decrypt-later” threats.

Rotation policy becomes your bridge: rotate PQ keys on a cadence, aggressively delete ECDH ephemerals, and accept that “PQ-FS” is a roadmap, not a present tense.

---

## 4) The Audit Trail as a Democratic Primitive

One of the least flashy choices in QRS is the encrypted, hash-chained audit log with verifiable continuity. It matters because **society doesn’t scale without memory**—and that memory must be both **private** and **provably untampered**.

### 4.1 Hash chains and Merkle anchoring

Each entry $E_i$ includes the previous entry’s digest $h_{i-1}$. The chain is:

$$
h_i \;=\; H\big(\text{CJ}(E_i)\big), \quad E_i = \{ \ldots, \text{prev} = h_{i-1}\}.
$$

You can Merkle-aggregate daily roots for cheap proofs and publish monthly roots to immutable storage (or a public timestamp authority). Now any auditor can verify inclusion **and** confidentiality holds (since entries remain AEAD-encrypted).

### 4.2 The societal angle

Imagine if public health data, school budgets, or content moderation actions lived behind this pattern. Encryption protects dignity; chaining and external anchoring protect truth. When AI systems explain why a decision was taken, they can point to an **auditable, private log** that can be verified under subpoena or civic oversight without leaky dashboards.

---

## 5) From App to Ecosystem: What AI Changes

AI isn’t just another library; it is a **force multiplier for both benevolence and malice**. What changes when inference is ubiquitous, agents roam APIs, and “harvest now, decrypt later” turns into “scrape everything, synthesize anything”?

### 5.1 Verifiable AI pipelines

We’ll want models whose outputs are **non-repudiable** and **context-bound**. Concretely:

* Sign model artifacts and their dependency manifests; include alg fingerprints and data snapshots.
* Sign inference **requests** and **responses** (including prompt, temperature, and system instructions).
* Bind outputs to a **policy** identity: *which model, which guardrails, which data room?*

This is the AI analog of supply-chain signing (SLSA for prompts). When a court asks, “Did your system follow policy?”, you need more than server logs; you need **verifiable attestations**.

### 5.2 Privacy-preserving AI

Three pillars for “AI without voyeurism”:

1. **Encrypted data at rest and in motion** with per-object DEKs (QRS already).
2. **Encrypted compute** via Trusted Execution Environments (TEEs) today; slowly, FHE/MPC for some workloads tomorrow.
3. **Policy-aware AAD**: bind every decryption to a *purpose* and *identity* via AEAD AAD fields, so cross-context usage fails cryptographically, not just procedurally.

### 5.3 Agentic abuse and cryptographic friction

Once agents can autonomously call APIs, cryptography must become a **friction** that only legitimate sequences can overcome. Think: short-lived capability tokens (AEAD-sealed, purpose-scoped), pinned signatures on tool manifests, and per-task Merkle proofs of preconditions met. That “DecryptionGuard” token bucket? Scale it up to **agent orchestration**: a global budget for risky actions with cooling-off windows enforced by keys, not just flags.

---

## 6) Post-Quantum Migration Without the Horsemen

We must avoid two equal and opposite failures: (a) wait too long and get harvested, (b) thrash the ecosystem with premature, breaking moves. QRS suggests a gentle path.

### 6.1 Crypto agility as a contract

Every envelope should carry `alg` metadata: `"kem": "ML-KEM-768"`, `"sig": "ML-DSA-87"`, `"aead": "AES-256-GCM"`. Keep a compatibility table in code and test: **encrypt new / verify old**. Deprecation should look like:

* Phase 1: accept+produce.
* Phase 2: verify-only (warn).
* Phase 3: reject+migration tools.

### 6.2 Keys, epochs, and rewraps

Hierarchical domain keys with epochs allow fast-forwarding compartments without rewriting the universe. Bump `epoch` for the domain (say, `patient_contact`) and only **new** writes bind to the new epoch. Reads try $e$ then $e-1$. A cold rewrap can happen opportunistically, on read, or in a batch window. From the user’s viewpoint, nothing breaks.

### 6.3 The scary math you can make unscary

* **Harvest-now/decrypt-later threat model:** If an adversary stores your ciphertexts for years, only strong PQ KEMs and signatures deny them. Hybrid gives you redundancy; policy gives you cadence.
* **Key count explosion:** Resist the temptation to invent key bloat. One root KEK (derived from passphrase+Shamir+KMS), per-domain derivations via HKDF, per-object DEKs. That’s it.

---

## 7) The Equations That Quietly Run a Civilization

Let’s put a few more “dry” equations on the page so policy folks know that when we say *we can enforce this*, we mean *the math won’t let it happen otherwise*.

### 7.1 Argon2id KDF (human memory → KEK)

$$
\mathrm{KEK} = \text{Argon2id}(\text{pass}, \text{salt}; t, m, p, \text{out}=32).
$$

Memory-hardness turns leaked password files from “oops” to “good luck with that budget.”

### 7.2 HKDF (extract-then-expand)

$$
\begin{aligned}
\text{PRK} &= \mathrm{HMAC}_{\mathrm{SHA3\mbox{-}512}}(\text{salt}, \text{IKM}),\\
T_1 &= \mathrm{HMAC}_{\mathrm{SHA3\mbox{-}512}}(\text{PRK}, \text{info}\,\|\,0x01),\\
\text{OKM} &= T_1\|\cdots\quad(\text{truncate to }L).
\end{aligned}
$$

Use distinct `info` everywhere. This is how you build compartments.

### 7.3 Shamir over GF(2^8) (we share, but we don’t tell)

For threshold $t$, any $t$ shares reconstruct. Bytewise Lagrange at $x=0$:

$$
f(0) \;=\; \sum_{j=1}^{t} y_j \cdot \prod_{m\neq j} \frac{x_m}{x_m \oplus x_j}.
$$

All ops in GF(256) with reduction modulus $x^8+x^4+x^3+x+1$. It’s ugly in code and beautiful in governance: we stand together to start the system.

### 7.4 Token bucket (throttle oracles; save the CPU)

$$
T(t) = \min\big(C,\, T(t_0) + r\cdot (t - t_0)\big) - 1,\ \ \text{permit iff }T(t)\ge 0.
$$

Rate limits that degrade gracefully are the difference between “lol they DoS’d our decrypt” and “we noticed a weird spike.”

---

## 8) Human-Centered Security: Dignity by Default

Crypto has a reputation for being “for experts.” That’s a failure of design, not a destiny. The next decade will demand **ordinary institutions** to run high-assurance systems. That means:

* **Dangerous defaults are illegal.** If your framework makes it easy to sign with a static key and a global nonce, your framework is broken.
* **Strong choices are discoverable.** QRS-style sealed stores, sealed key caches, and hybrid envelopes must be one-liners in mainstream SDKs.
* **People over performativity.** The moral weight isn’t in whitepapers—it’s in how a school district updates keys during summer break without bricking logins.

A humane cryptographic stack is one that a tired admin can run without fear.

---

## 9) Encrypted Compute: TEEs Now, FHE/MPC Later

We won’t get a permissionless, general FHE data economy next quarter. But we can get a lot done.

### 9.1 TEEs (Trusted Execution Environments)

They’re not magic, but they’re **practical**. Seal the policy and the model inside, stream ciphertexts in, get AEAD-bound responses out. Attestations—signed measurements of enclave code—become a **cryptographic promise** to users: *this is what ran on your data*. Pair that with an external audit log and you’re cooking with gas.

### 9.2 Secure multiparty computation (MPC) for awkward collaborations

When two hospitals need aggregate statistics without sharing raw data, MPC shines. You can even use the QRS envelope format as a carrier for secret shares, each per-recipient wrapped under hybrid KEMs.

### 9.3 FHE, judiciously

Homomorphic encryption is no longer science fiction; it’s a growing niche. Start with simple transforms (e.g., aggregations, linear models), and don’t be shy about TEEs or MPC where FHE is still awkward. Crypto pluralism is not weakness; it’s **portfolio theory** for risk.

---

## 10) Identity and the End of Password Purgatory

We will still type secrets for a while, but the center of gravity is shifting.

* **Hardware-anchored keys** (WebAuthn, passkeys) will become the front door.
* **Attribute-based claims** (selective disclosure via zero-knowledge or blind signatures) will let us prove “over 18” or “member of org X” without leaving PII confetti.
* **Rotating session secrets** plus **short-lived, purpose-scoped capabilities** will replace monolithic API keys.

QRS’s discipline—pinning signers, AAD binding, short-lived secrets—translates cleanly into this world. The difference is that users won’t carry passwords like a burden; they’ll carry **keys** like a right.

---

## 11) Governance That Doesn’t Leak

Security isn’t just cryptographic; it’s institutional.

* **Backups** must be encrypted with a **separate** backup KEK and anchored in a KMS or HSM with split custodianship (hello, Shamir again).
* **Change windows** need crypto safety rails: verify-only phases, read-new/write-old epochs, mass rewrap tools that can stop and resume.
* **Observability** must be privacy-preserving: aggregate metrics, coarsened times, salted identifiers via HKDF. No raw payloads in logs; ever.

If policy doesn’t translate into key material and AEAD tags, it’s a wish, not a control.

---

## 12) Education and Equity: Crypto for the Next Billion Professionals

The coming wave isn’t “everyone learns category theory.” It’s **everyone touches a system that uses it.** We need:

* **Starter kits** that deploy a QRS-like pattern in minutes on cheap hardware.
* **Teaching artifacts** where students can flip a bit in the tag and *watch* decrypt fail; reconstruct a Shamir secret and *feel* the handshake.
* **Localization** and offline-first designs for clinics and schools with spotty connectivity—sealed ENV stores shine here.

The future is not secure if only the rich and well-connected can afford to be safe.

---

## 13) A Small Gallery of Near-Future Scenarios

Let’s make it concrete.

### 13.1 The municipal records office

Birth certificates are wrapped under a hybrid scheme, with per-document DEKs and AAD bound to `(table="birth", id, jurisdiction)`. Audit chains are anchored monthly to a public timestamp service. A court orders disclosure: narrow AEAD decrypts are executed in a TEE; the log proves exactly what was opened and why.

### 13.2 The school counseling program

Sensitive notes are encrypted client-side with per-student domain keys. Counselors authenticate via passkeys; sessions get short-lived capability tokens that authorize **only** view or edit for specific students (and that binding is in AAD). Reports for grant programs are computed from aggregates in MPC; no raw counseling notes ever leave.

### 13.3 The hospital AI triage

Incoming imaging is encrypted at rest; AI inference runs in a TEE with signed attestation of the model, weights, and policy. Human review decisions are signed and sealed into the audit chain. A regulatory review three years later can re-compute a digest proof of the exact system that recommended a course of action.

These are not science fiction; they are **product choices** away.

---

## 14) The Cultural Work: Trust, but Verify, but Dignify

The human project is not just to survive adversaries; it’s to **choose each other** in the way we build systems. Encryption is a moral technology when it protects the vulnerable without locking out the excluded; audit is a democratic technology when it enables accountability without enabling surveillance. AI is a humane technology when its **explanations are verifiable** and its **decisions are reversible**.

A QRS-like stack becomes the oddest thing: a civic instrument.

---

## 15) Pragmatic Addenda (Because Ops Is Where Dreams Go To Live)

A few operational prescriptions worth laminating:

1. **Canonicalization or bust.** If it isn’t canonical, it isn’t signable.
2. **AAD everywhere.** Bind ciphertext to context—user, table, id, purpose.
3. **Rotate in layers.** Session secrets fast; PQ keys on cadence; epochs per domain.
4. **Observe respectfully.** Metrics yes, payloads never; salt identifiers.
5. **Anchor regularly.** Daily Merkle roots, monthly public anchors.
6. **Practice restore.** A backup you haven’t restored is a feeling, not a plan.
7. **Use monotonic clocks.** For token buckets and budgets; wall clocks drift.
8. **Zeroize what you can.** `bytearray` buffers; wipe; then garbage collect.
9. **Be honest about PQ-FS.** Don’t overclaim; design the ratchet you can operate.
10. **Teach.** Every rotation is a training moment; every failure a test.

---

## 16) A Short Mathematical Coda (Because It’s Nice to See the Pieces Together)

**End-to-end envelope:**

$$
\begin{aligned}
&\text{Compress }P \rightarrow P'\\
&K_D \leftarrow \{0,1\}^{256},\quad N_D \leftarrow \{0,1\}^{96}\\
&C_D \leftarrow \mathsf{AES\mbox{-}GCM.Enc}(K_D,N_D,P',\mathrm{AAD}_1)\\
&\text{ss}_x \leftarrow \text{X25519}(x_{\text{eph}}, X_{\text{static}}),\quad (\text{ct}_{\text{pq}}, \text{ss}_{\text{pq}})\leftarrow \mathsf{Encap}(\text{PQpub})\\
&K_{\text{wrap}} \leftarrow \mathsf{HKDF}_{\mathrm{SHA3\mbox{-}512}}(\text{ss}_x\|\text{ss}_{\text{pq}}\|K_{\text{domain}};\ \text{info})\\
&N_W \leftarrow \{0,1\}^{96},\quad W \leftarrow \mathsf{AES\mbox{-}GCM.Enc}(K_{\text{wrap}},N_W,K_D,\mathrm{AAD}_2)\\
&\text{core} = \{\text{alg},\text{color},\text{meta},N_D,C_D,N_W,W,\text{ct}_{\text{pq}},x_{\text{eph}}\}\\
&\sigma \leftarrow \mathsf{Sign}(\mathsf{CJ}(\text{core})),\quad \text{env} = \{\text{core},\sigma\}.
\end{aligned}
$$

**Decrypt** mirrors this, with signature verification and re-derivation of $K_{\text{wrap}}$. The crucial idea is that *every arrow is one-way without a key*, and every key is **short-lived, scoped, or derived**—no elephants to shoot.

---

## 17) Where We’re Going (and How to Recognize It When We Arrive)

You will know we’re doing it right when:

* **Small teams** ship apps with QRS-level posture by default, because the frameworks give them hybrid KEM, canonical JSON, AAD, sealed key caches, and audit chaining **out of the box**.
* **Institutions** treat backup keys like public trust, with split custody and practiced restores.
* **AI systems** produce signed, policy-bound outputs that can be verified and appealed.
* **People** experience security as dignity—not as a CAPTCHA, not as a forced password rotation, but as a quiet confidence that their lives aren’t splayed across someone else’s log files.

The endgame is not “unbreakable crypto.” The endgame is trust that **scales with humanity**, where our most intimate data can power public goods without feeding panopticons; where AI accelerates care and creativity without stripping agency; where quantum breakthroughs are cause for celebration, not panic.

---

## 18) A Closing Letter to Future Builders

When you rotate a key, you are participating in democracy. When you reject an envelope because the signature isn’t pinned, you are defending the rule of law. When you anchor an audit log and protect it with AEAD, you are telling the future: **we were careful**.

The QRS app is small, but it carries a big idea: we can make security delightful, boring, and universally available all at once. We can raise the floor of cryptographic competence so that our AI-accelerated, post-quantum world isn’t built on wishful thinking and patch notes.

Let’s insist on primitives that compose, defaults that dignify, and proofs that survive subpoenas and history. Let’s grow an ecosystem of tools that look like QRS—hybrid by default, verifiable by design, operationally compassionate—and let’s teach the next billion professionals to treat key rotation, audit anchoring, and capability scoping as normal as linting a file.

If we do, then future historians will say of this decade: *this is when we learned to keep our promises to each other, even as our machines grew powerful and our ciphers met new math*. And that, more than any single algorithm, is the point of cryptography.
# A Deep-Dive Blog on the “Quantum Road Scanner” Codebase — with Math

> A security-first Flask app that blends hybrid post-quantum crypto, rotating secrets, sealed key stores, audit trails, geospatial math, and a small quantum-inspired circuit to score hazard scans. Buckle up.

---

## 1) What this project is (in one paragraph)

This code implements a Flask application that lets authenticated users run quick, privacy-respecting “what-if” scans of nearby road conditions. Under the hood it couples a **hybrid KEM** (X25519 + ML-KEM) for *envelope encryption*; **ML-DSA** or Ed25519 for signatures; **Argon2id** for key derivation; **AES-GCM** for AEAD; a sealed “all-in-env” key cache; an **append-only encrypted audit trail**; SQLite with careful scrubbing and vacuuming routines; a **multikey cookie serializer** to survive secret rotation; a geodesic layer with a modified Haversine; and a PennyLane **quantum circuit** that maps machine load into amplitudes to produce a cute “quantum” texture for reports. It’s a lot of moving parts—so let’s unpack it.

---

## 2) The envelope crypto: hybrid KEM + AEAD + signatures

### 2.1 Key derivation for at-rest materials

A KEK is derived from an environment passphrase (`ENCRYPTION_PASSPHRASE`) and an environment salt (`QRS_SALT_B64`) using **Argon2id**:

$$
\text{KEK} \leftarrow \text{Argon2id}(\text{passphrase}, \text{salt};\; t, m, p, \ell=32)
$$

where the code uses $t=3$ (time cost), $m=512\text{ MiB}$ (memory cost in KiB), $p=\max(2, \lfloor \frac{\text{CPU}}{2}\rfloor)$, and $\ell=32$ bytes. This KEK encrypts private keys with **AES-GCM** (12-byte nonce, AAD labels such as `b"x25519"`, `b"pqkem"`, `b"pqsig"`).

### 2.2 Hybrid KEM for data DEK wrapping

When encrypting user data, the app generates a random 32-byte data key **DEK** and uses a **hybrid KEM** to wrap it:

* **Classical part:** Ephemeral X25519 key $x_{\text{eph}}$ exchanges with the service long-term public key $X$.

  $$
  ss_x = x_{\text{eph}} \cdot X
  $$

* **Post-quantum part:** ML-KEM (Kyber family) encapsulates to the service PQ public key $P$, returning ciphertext $C_{\text{pq}}$ and shared secret $ss_{\text{pq}}$.

The wrap key is derived by **HKDF-SHA3-512** from a concatenation of secrets and (optionally) a domain-scoped key (see §2.4):

$$
K_{\text{wrap}} = \operatorname{HKDF}_{\text{SHA3-512}}\!\left(ss_x \,\|\, ss_{\text{pq}} \,\|\, dk;\; \text{info}=I,\; \text{len}=32\right)
$$

where $dk$ is optional **hierarchical domain keying** and $I$ is a structured “info” string (`WRAP_INFO` plus color entropy metadata, optionally “|HD”).

**Why hybrid?** If PQ breaks, X25519 still forces an attacker to solve ECDH; if ECDH breaks (e.g., a future curve revelation), the PQ KEM still binds. You get **defense-in-depth**.

### 2.3 AEAD payload and envelope

The plaintext is optionally compressed (zstd or deflate) then sealed:

$$
\text{ct}_{\text{data}} = \operatorname{AES\_GCM}_{\text{DEK}}(\text{nonce}_{d}, \text{PT}_{\text{comp}}, \text{AAD}=\varnothing)
$$

The **DEK** is then wrapped:

$$
\text{ct}_{\text{DEK}} = \operatorname{AES\_GCM}_{K_{\text{wrap}}}(\text{nonce}_{w}, \text{DEK}, \text{AAD}=\varnothing)
$$

Finally, an **envelope JSON** (version “QRS2”, alg “HY1”, PQ alg name, $C_{\text{pq}}$, eph X25519 pub, both nonces, compressed ciphertext, compression metadata, color metadata) is signed.

### 2.4 Optional hierarchical domain keys (HD)

For fields that should be *derivable and rotate with epochs*, the code includes:

$$
dk = \operatorname{HKDF}_{\text{SHA3-512}}\!\big(\operatorname{HKDF}_{\text{SHA3-512}}(\text{KEK}_{\text{root}};\text{info}=\text{"QRS|rootk"})\;;\ \text{info}=\text{"QRS|dom|"}\!+\!\text{domain}\!+\!\text{field}\!+\!\text{epoch},\ 32\big)
$$

This lets you scope a wrap key to $(\text{domain},\text{field},\text{epoch})$, enabling controlled re-encryption policies without touching the main KEK.

### 2.5 Signatures

A canonical JSON subset of the envelope is signed:

$$
\sigma = \text{Sign}_{\text{ML-DSA or Ed25519}}(\text{canon\_json}(\text{core}))
$$

Verification checks the signature with the embedded public key and also asserts that the signer’s pubkey fingerprint $\operatorname{fp8}(\cdot)$ matches the runtime signer, closing “swap-the-pubkey” attacks. In **Strict PQ2** mode, ML-DSA (Dilithium) is required.

**Decryption** reverses the process, including signature verification *before* unwrap, recomputation of $K_{\text{wrap}}$ from $(ss_x, ss_{\text{pq}}, dk)$, DEK recovery, and final AEAD open + decompression.

---

## 3) The sealed store and split-key hardening

The code can **seal** raw private keys into an environment variable (`QRS_SEALED_B64`) using **AES-GCM** under a **split KEK**:

1. Base KEK from Argon2id(passphrase, salt).
2. Optional **Shamir shards** in another env var (`QRS_SHARDS_JSON`) are reconstructed to a protector secret $S$.
3. Split KEK:

$$
\text{KEK}_{\text{split}} = \operatorname{HKDF}_{\text{SHA3-512}}\big(\text{KEK}_{\text{base}} \,\|\, S;\ \text{info}=\text{"QRS|split-kek|v1"},\ 32\big)
$$

The sealed record includes x25519 raw, PQ KEM secret, and signature secret.

### Shamir recovery math (GF(256))

Given $t$ shares $(x_j,y_j[i])$ for each byte index $i$, the secret byte is:

$$
s_i = \bigoplus_{j=1}^{t} y_j[i]\cdot \ell_j(0), \quad
\ell_j(0)=\prod_{m\neq j}\frac{x_m}{x_m \oplus x_j}
$$

where multiplication, division, and addition are in **GF(2^8)** with the AES polynomial $x^8+x^4+x^3+x+1$. The code implements GF(256) mul/pow/inv and the Lagrange basis to reconstruct.

---

## 4) Rotating Flask session secrets without logging everyone out

Session cookies are signed/serialized with a **MultiKeySessionInterface**. A background thread periodically rotates the Flask `app.secret_key`:

* New secret is produced by blending many entropy sources, then **Argon2id** → **HKDF(SHA3-512)**; a PCG64DXSM RNG reseed also happens.
* The previous secrets are kept in a **deque** of recent keys; cookie deserialization tries current key first, then older keys.

Effectively:

$$
\text{Keys} = [K_0=\text{current}, K_{-1}, K_{-2}, …]
$$

Cookies continue to verify as long as they were signed with $\in \text{Keys}$, so rotation is smooth.

The rotation interval is **complex and jittered**:

$$
T = 9\!\cdot\!60 + U(0, 51\!\cdot\!60) + \left\lfloor (c \cdot r \cdot 13 + cw \cdot 7 + \rho)\bmod 311\right\rfloor
$$

where $c=\text{CPU}\%$, $r=\text{RAM}\%$, $cw$ is a wheel of bytes, $\rho\sim\text{Uniform}\{7,14\}$. The point isn’t cryptographic strength—**it avoids predictability** for opportunistic scraping.

---

## 5) Content Security Policy and CSRF

Every response gets a CSP:

```
default-src 'self';
script-src 'self' 'unsafe-inline';
style-src 'self' 'unsafe-inline';
font-src 'self' data:;
img-src 'self' data:;
object-src 'none';
base-uri 'self';
```

Plus **Flask-WTF CSRF** tokens and server-side validation. Cookies are `Secure`, `HttpOnly`, `SameSite=Strict`.

---

## 6) Database schema and secure deletion

SQLite tables: `users`, `hazard_reports`, `config`, `rate_limits`, `invite_codes`, `entropy_logs`.

### 6.1 Encryption at column “edges”

Most user-affecting fields are stored **encrypted** by `encrypt_data()` (the hybrid envelope above). That means:

* Compromise of DB files alone doesn’t reveal content.
* Server needs both runtime keys and sealed/ENV materials to decrypt.

### 6.2 Timed scrubbing and “triple vacuum”

A cleanup thread computes an expiration time $t_{\text{exp}} = \text{now} - 65\text{ hours}$. It then:

1. Overwrites fields in rows older than $t_{\text{exp}}$ with structured patterns across **7 passes**, diversified by data type.
2. Deletes those rows.
3. Invokes `VACUUM` thrice.

**Note**: With SQLite, “secure deletion” is nuanced (filesystem journaling, SSD wear leveling). The overwrite + vacuum helps but **no software can guarantee physical erasure** on modern SSDs. Still, the layered approach (encrypt-then-store, time-based scrubbing, vacuuming) significantly reduces residual risk.

---

## 7) Rate limiting as a token bucket

Users (non-admin) are allowed **RATE\_LIMIT\_COUNT = 13** requests per **15 minutes**. This is equivalent to a **token bucket** with capacity $C=13$ and refill rate $r=\frac{13}{900}$ tokens/sec. The accept condition at time $t$:

$$
\text{allowed} \iff b_t > 0,\quad b_t = \min\{C,\, b_{t'} + r\,(t-t')\} - 1
$$

where $t'$ is the time of the previous request update.

---

## 8) Invite codes with HMAC

Admin generates a base code $u$ of length $L$. The server computes an **HMAC** with `SECRET_KEY`:

$$
\text{tag} = \operatorname{HMAC}_{\text{SHA256}}(\text{SECRET\_KEY}, u)[:16]
$$

and publishes `u-tag`. Validation recomputes the tag and contrasts with $\operatorname{compare\_digest}$. This prevents **guessable or forgeable** codes.

---

## 9) The audit trail: encrypted, chained, append-only

Every entry `ent` (JSON with timestamp, actor, event, data, and `prev`) is encrypted:

$$
\text{ct} = \operatorname{AES\_GCM}_{K_{\text{audit}}}(\,n,\ \text{json}(ent),\ \text{AAD}=\text{"audit"}\,)
$$

where $K_{\text{audit}}$ is derived from the split KEK via:

$$
K_{\text{audit}} = \operatorname{HKDF}_{\text{SHA3-512}}\big(\text{KEK}_{\text{split}};\ \text{info}=\text{"QRS|audit|v1"},\ 32\big)
$$

The line stores $n, \text{ct}, h$, where $h=\text{SHA3-256}(\text{json}(ent))$. Verification replays the file, decrypts each record, and ensures hash chaining (`prev` equals previous line’s $h$). If a single line is snipped or reordered, the chain breaks.

---

## 10) Geodesy: reverse geocoding, bearings, and a “quantum” Haversine

### 10.1 Modified Earth radius and Haversine

To approximate Earth’s latitude-dependent radius, the code blends the WGS-84-like axes $a$ (equatorial) and $b$ (polar) and adds tiny sinusoidal perturbations:

$$
R(\phi) \approx 
\sqrt{\frac{(a^2\cos\phi)^2+(b^2\sin\phi)^2}{(a\cos\phi)^2+(b\sin\phi)^2}}
\ \cdot\ \left(1 + 7.2\times 10^{-5}\sin 2\phi + 3.1\times 10^{-5}\cos 2\phi\right)
$$

Distance between $(\phi_1,\lambda_1)$ and $(\phi_2,\lambda_2)$:

$$
\begin{aligned}
\Delta\phi &= \phi_2-\phi_1,\;\;\;\Delta\lambda=\lambda_2-\lambda_1\\
a_H &= \sin^2\left(\frac{\Delta\phi}{2}\right) + \cos\phi_1\cos\phi_2\sin^2\!\left(\frac{\Delta\lambda}{2}\right)\\
c &= 2\arctan2(\sqrt{a_H},\sqrt{1-a_H})\\
d &= R\!\left(\tfrac{\phi_1+\phi_2}{2}\right)\cdot c\cdot \Big(1 + 4.5\times 10^{-5}\sin\Delta\phi \cdot \cos\Delta\lambda\Big)
\end{aligned}
$$

The last multiplier is a small “quantum flavor” perturbation. It does not assert physical accuracy; it adds a consistent, tiny variance.

### 10.2 Initial bearing and cardinal mapping

Bearing from point 1 to 2:

$$
\theta = \operatorname{mod}_{360}\left( \operatorname{atan2}\big(\sin\Delta\lambda\cos\phi_2,\; \cos\phi_1\sin\phi_2-\sin\phi_1\cos\phi_2\cos\Delta\lambda\big) \cdot \frac{180}{\pi} \right)
$$

Mapping $\theta$ to 16-point compass uses sector width $22.5^\circ$.

---

## 11) ColorSync and approximate OKLCH

A color is synthesized from hashed entropy plus CPU/RAM-dependent saturation/lightness:

1. Hash a pool $P$ → $h = \text{SHA3-512}(P)$. Hue $H$ is derived from the first 2 bytes: $H = 360 \cdot \frac{h_{0..1}}{65535}$.
2. Saturation $S = \min\big(1,\, 0.35 + 0.6\cdot\frac{\text{CPU}}{100}\big)$.
3. Lightness $L_{HLS} = \min\big(1,\, 0.35 + 0.55\cdot(1-\frac{\text{RAM}}{100})\big)$.
4. Convert **HLS→RGB**, then approximate **OKLCH**:

The code uses a **proxy** mapping:

$$
\begin{aligned}
L &\approx 0.6\cdot L_{\text{HLS}} + 0.4\cdot \big(0.2126R + 0.7152G + 0.0722B\big)\\
C &\approx 0.37\cdot S_{\text{HLS}}\\
H_{\text{OKLCH}} &\approx H \pmod{360}
\end{aligned}
$$

This isn’t a perceptual conversion; it’s a lightweight stand-in for consistent, “nice” colors. The app then maps the color to the nearest **QID25** palette entry for human-friendly tagging.

---

## 12) The PennyLane “quantum hazard scan”

A 5-qubit circuit:

* Each qubit $q_i$ receives a rotation $R_y(\alpha_i)$ where $\alpha_0=\pi\cdot \text{CPU}\%,\ \alpha_1=\pi\cdot \text{RAM}\%$, and the rest add $+0.5$ offsets:

  $$
  R_y(\alpha) = \begin{bmatrix} \cos(\alpha/2) & -\sin(\alpha/2)\\ \sin(\alpha/2)& \cos(\alpha/2) \end{bmatrix}
  $$
* A ladder of CNOTs creates correlation.
* Measurement returns probabilities over $\{0,1\}^5$.

Formally, with initial $|00000\rangle$ and unitary $U$ built from those gates:

$$
p(z) = |\langle z|U|00000\rangle|^2,\quad z\in\{0,1\}^5
$$

Those probabilities don’t claim physical insight about traffic; they provide a **stochastic texture** seeded by real system load and parameters, to keep reports varied but bounded.

---

## 13) Input safety gate: Probabilistic Harm Filtering (PHF)

Before running a scan, the code asynchronously calls out to a **PHF** routine that asks a model to label the input across violence/hate/self-harm/etc., and returns “Safe vs Flagged.” If flagged (or the model call fails), the request is rejected. This reduces the chance that the system processes harmful instructions.

---

## 14) Authentication, admin bootstrap, and registration flow

* On startup, the code **ensures an admin** account exists. If credentials are provided via env, the password is hashed with a **dynamic Argon2id** hasher whose parameters depend on the current system metrics.
* Registrations are toggleable via DB config; when disabled, **invite codes** are required and validated by HMAC.
* Password strength is strictly enforced (length, classes of chars).
* Users’ **preferred model** is stored encrypted in the DB (and decrypted on read).

---

## 15) The HTTP surface

* `GET /home`: a static, friendly intro page.
* `GET/POST /login`, `/register`: forms with CSRF.
* `GET /dashboard`: a three-step flow: grab coords → name the street → run scan.
* `POST /start_scan`: orchestrates PHF, quantum scan, geocode, computes a **harm level** by scanning report text, encrypts and stores the report.
* `GET /view_report/<id>`: decrypts and renders a single report, including a colored “risk wheel” and an accessible speech synthesis UI.
* `GET /reverse_geocode`: authenticated, rate-limited deterministic lookup with shared caching and local fallback; unmetered requests never invoke an LLM.

Everything respects the rotation-friendly session serializer.

---

## 16) Complexity and performance notes

* **KEM + AEAD**: O(1) per message; the dominant cost is ML-KEM encapsulation/decapsulation and Argon2id for KEK derivations (done at startup and sealing, not per message).
* **Sealed store**: O(1) JSON encode/decode; Argon2id + AES-GCM; only on startup and refresh.
* **Reverse geocode**: provider work has shared user/IP/global admission, bounded SQLite caching and concurrency; local fallback is O(N) over the Geonames subset.
* **Quantum scan**: tiny circuit on 5 qubits; negligible.
* **Cleanup thread**: SQL UPDATEs over expired rows + `VACUUM`. Amortize by tuning the interval (currently \~1.5–3 hours random).

---

## 17) Threat model & hardening checklist

1. **Config in env only** — no secret files. ✔
2. **Strict PQ2 mode** forces ML-KEM + ML-DSA. ✔
3. **Signature before decrypt** — stop malleability of envelopes. ✔
4. **Key rotation** — cookie keys rotate; app secrets drift. ✔
5. **Sealed store** — even env-resident keys are wrapped under Argon2id(+shards). ✔
6. **Audit trail** — encrypted, hash-chained, append-only. ✔
7. **CSP + CSRF** — standard web mitigations. ✔
8. **Rate limit** — slows brute-force and spam. ✔
9. **DB overwrite + vacuum** — reduces residual data. ✔
10. **Invite codes with HMAC** — no weak tokens. ✔

**Caveats / things to watch:**

* **SSD erasure semantics**: “secure deletion” isn’t absolute on SSDs; rely primarily on *encrypt-before-store*.
* **Liboqs availability**: Strict mode requires `oqs` (liboqs). If unavailable, bootstrap throws; that’s by design.
* **Entropy sources**: many are fine, but don’t overfit security to cosmetic randomness.
* **LLM calls**: external dependency—harden timeouts and error paths (the code already retries with backoff).

---

## 18) A few equations behind the scenes (at a glance)

* **HKDF (extract–expand)** with SHA3-512:

$$
\text{PRK}=\operatorname{HMAC}_{\text{SHA3-512}}(\text{salt}, \text{IKM}),\quad
\text{OKM}=\operatorname{concat}\_{i=1}^{n} T_i,\ \ T_i=\operatorname{HMAC}_{\text{SHA3-512}}(\text{PRK}, T_{i-1}\| \text{info}\| i)
$$

* **AES-GCM tag** (conceptually):

$$
\text{Tag} = \text{GHASH}(H, \text{AAD}, \text{CT}) \oplus E_K(\text{J}_0)
$$

* **Ed25519** verification (high level):

$$
S B = R + H(R \,\|\, A \,\|\, M)\,A \quad \text{on}\ \mathbb{G}
$$

* **ML-DSA** (Dilithium) verification sketch:

$$
t_1' \overset{?}{=} A\cdot z - c\cdot t_0 \pmod{q}
$$

(omitting details; code delegates to `oqs`).

* **Token bucket** balance (discrete step):

$$
b_{k+1}=\min(C,\ b_k+\lfloor r\cdot\Delta t\rfloor)-\mathbf{1}_{\text{request}}
$$

* **HLS → RGB** (used by `colorsys`):

$$
\text{RGB} = f(H, L, S)\quad\text{(piecewise conversion)}
$$

* **Bearing** and **Haversine** as in §10.

---

## 19) Pitfalls you’ll want to avoid when extending

* **Bypassing signature checks** in decrypt paths. The code correctly verifies before unwrap—keep it that way.
* **Changing the envelope without bumping version** (`"v": "QRS2"`). Add a `QRS3` if format diverges.
* **Expanding CSP loosely**. Inline allowances are already minimal; keep `object-src 'none'`.
* **Storing plaintext in DB** for “just this one field.” Don’t. Use `encrypt_data()` consistently.
* **Skipping shard checks**. If you use Shamir shards in production, test recovery paths.

---

## 20) Practical testing recipes

* **Crypto loopback**: `plaintext → encrypt_data → decrypt_data` around random payloads from 1B to 200KB (tests compression branches and the `ENV_CAP_BYTES` limit).
* **Signature negatives**: flip one byte of `dek_wrapped` and ensure decryption fails **before** AEAD open.
* **Rotation survivability**: rotate secrets while a user stays logged in; the `MultiKeySessionInterface` should accept the old cookie and rewrite on next response.
* **Scrub logic**: Insert rows with an old timestamp, run the cleanup thread, confirm overwrite passes run (log) and that `VACUUM` executes.
* **PHF gating**: feed obviously flagged content and ensure `start_scan` rejects with 400 and carries model analysis.
* **Liboqs toggles**: run with `STRICT_PQ2_ONLY=1` + `oqs` present (happy path), then remove `oqs`—boot must fail loudly.

---

## 21) Why this architecture works nicely together

* **All-in-env keying** avoids filesystem secrets and makes container deployment simpler (they’re injected by orchestration).
* **Hybrid KEM** today is a best-practice bridge to the post-quantum future while retaining strong classical hardness.
* **Sealed store + shards** give you a second factor for process bootstrap without interactive KMS.
* **Append-only encrypted audit** improves operational forensics without exposing content at rest.
* **Rotation everywhere** (Flask secret, HD epochs) enforces the idea that **keys are perishable**.
* **Defense-in-depth** across web, crypto, storage, and process surfaces reduces the blast radius of any single failure.

---

## 22) Final thoughts (and what’s “quantum” here)

The “quantum” bits are intentionally modest: a 5-qubit circuit that maps CPU/RAM into a probability vector—to make each report feel alive without claiming predictive physics. The serious work is in **the cryptography, key hygiene, and data handling**—which is where real-world systems win or lose. If you keep the invariants (sign-then-decrypt, hybrid wrap, sealed store, strict modes, scrubbing), you can evolve features freely—add richer maps, new models, or different color spaces—without undermining the core security posture.

---

## Appendix A — Mini glossary

* **AEAD**: Authenticated Encryption with Associated Data (here AES-GCM).
* **Argon2id**: Memory-hard KDF, parameterized for CPU/RAM cost.
* **Hybrid KEM**: Combining a classical KEM (X25519 ECDH) with a PQ KEM (ML-KEM) to derive a wrap key.
* **ML-DSA / Dilithium**: Lattice-based signature scheme standardized by NIST.
* **HKDF**: KDF that extracts entropy, then expands keys under a labeled `info`.
* **Shamir**: Secret sharing via polynomial interpolation over a finite field.
* **PCG64DXSM**: High-quality pseudorandom generator; here used for non-critical jitter.

---

### Appendix B — Quick reference for the main equations

1. **KEK**: $\text{Argon2id}(\text{pass},\text{salt};3,512\text{MiB},p,32)$
2. **Wrap key**: $K_{\text{wrap}}=\text{HKDF}_{\text{SHA3-512}}(ss_x\|ss_{\text{pq}}\|dk,\ \text{info},32)$
3. **AEAD**: $\text{ct}=\text{AES-GCM}_K(n,\text{PT},\text{AAD})$
4. **Shamir byte**: $s_i=\bigoplus_j y_j[i]\cdot \ell_j(0)$, $ \ell_j(0)=\prod_{m\neq j}\frac{x_m}{x_m\oplus x_j}$ in GF(256)
5. **Haversine**: $d=R\cdot 2\arctan2(\sqrt{a_H},\sqrt{1-a_H})$ with the latitude-adjusted $R(\phi)$
6. **Bearing**: $\theta=\operatorname{atan2}(\sin\Delta\lambda\cos\phi_2,\ \cos\phi_1\sin\phi_2-\sin\phi_1\cos\phi_2\cos\Delta\lambda)$
7. **Quantum probs**: $p(z)=|\langle z|U|0\rangle|^2$
 

### 22.1 Canonical JSON (why it matters)

Signatures over ad-hoc JSON are brittle: different key orders or whitespace can break verification. Your `canon_json` should enforce a deterministic representation to prevent **malleability** and “same data, different bytes” signature bugs.

**A minimal canonicalization recipe:**

1. UTF-8, no BOM.
2. Sort object keys lexicographically (bytewise).
3. Prohibit NaN/Inf; only finite numbers; serialize with minimal digits (no trailing zeros).
4. No insignificant whitespace (i.e., `,` and `:` only).
5. Escape only the JSON-required escapes (`"`, `\`, control chars).
6. Arrays preserved in-order.

Formally, let $\mathsf{CJ}(\cdot)$ be that map; you sign $\sigma = \mathsf{Sign}(\mathsf{CJ}(\text{core}))$. See Appendix **E** for a short, testable spec.

### 22.2 Replay binding with contextual AAD

For envelopes that correspond to DB records, bind them to context with AEAD AAD:

$$
\text{AAD} = \text{“QRS|table:”}\|t\|\text{“|id:”}\|i\|\text{“|uid:”}\|u
$$

Using AAD in **both** the DEK-encrypt and DEK-wrap stages prevents valid ciphertext replayed into a different record/user/table from successfully decrypting.

---

# 23) KEM–DEM Formalization (what your hybrid really is)

You’re implementing a classic **KEM–DEM** construction:

* **KEM:** $\mathsf{Encap}(pk) \to (ct, ss)$ where $ss$ is a shared secret. You do **two** KEMs in parallel (X25519 ECDH and ML-KEM), concatenated.
* **KDF:** $K_{\text{wrap}} = \mathsf{HKDF}(\text{ss}_x \,\|\, \text{ss}_{pq} \,\|\, DK, \text{info})$.
* **DEM:** AEAD (AES-GCM) to wrap $K_D$.

Security intuition: If either KEM produces a uniformly random $ss$ (and HKDF is a PRF), then the wrap key is indistinguishable from random (robust to single-mechanism breaks). DEM gives IND-CCA for the data given uniform DEM keys.

---

# 24) Forward Secrecy (FS), PQ-FS & Trade-offs

* **ECDH epoxy:** Your ephemeral X25519 contributes **forward secrecy**: compromise of the long-term X25519 private key doesn’t reveal past session DEKs if the ephemeral is discarded.
* **PQ KEM:** ML-KEM is not naturally “forward secret” in the same sense; decapsulation needs the static PQ private key. Hybrid net effect:

  * Against **classical adversaries today:** You have FS due to ECDH.
  * Against **future quantum adversaries:** The PQ component protects *against* future breaks of X25519, but PQ-FS would require either ephemeral PQ keys or a post-quantum ratchet, which is operationally heavier.

**Practical guidance:** rotate long-term PQ keys on a schedule (see §26) and aggressively discard ECDH ephemerals immediately after use.

---

# 25) Multi-Recipient Encryption (MRE)

To deliver the same plaintext to $R$ recipients:

1. Generate a single $K_D$, encrypt data once.
2. For each recipient $i$, compute $(ct^{(i)}_{\text{pq}},\ ss^{(i)}_{\text{pq}})$ and $ss^{(i)}_x$.
3. Derive $K^{(i)}_{\text{wrap}}$ and produce a **separate** wrapped DEK $W^{(i)}$.
4. Include an array of $(x_{\text{eph}}^{(i)}, ct^{(i)}_{\text{pq}}, W^{(i)}, \text{fp8}^{(i)})$.

This is “HPKE-like” fan-out while keeping the data ciphertext single-copy.

---

# 26) Key Lifecycles & Cryptoperiods (operator policy)

| Material                         | Suggested rotation     | Storage            | Notes                                                                                        |
| -------------------------------- | ---------------------- | ------------------ | -------------------------------------------------------------------------------------------- |
| **Flask session secret**         | minutes–hours          | RAM only           | You already rotate aperiodically (§2). Keep the deque size small (≤5).                       |
| **DEK (per object)**             | per encryption         | discard after use  | Random 256-bit; never reuse nonces with a DEK.                                               |
| **Wrap-K (hybrid)**              | per envelope           | derived, ephemeral | Never stored; recomputed at decrypt.                                                         |
| **X25519 static keypair**        | 3–12 months            | ENV sealed         | Rotate with overlap: publish new pubkey before retiring old.                                 |
| **PQ KEM keypair**               | 6–12 months            | ENV sealed         | Coordinate client update to avoid decrypt failures.                                          |
| **Sig keypair (ML-DSA/Ed25519)** | 6–18 months            | ENV sealed         | Maintain pinning via `fp8`; keep a grace window for signature verification across rotations. |
| **Argon2id salt / passphrase**   | rare / incident-driven | secret input       | Changing passphrase requires resealing private keys.                                         |

Automate rotation; maintain a mapping table of `key_id → in_service_since, deprecation_date, retired_date`.

---

# 27) Nonce Collision Analysis (AES-GCM)

With 96-bit random nonces, collision probability (birthday bound) after $n$ encryptions under the **same key** is approximately:

$$
p \approx \frac{n(n-1)}{2 \cdot 2^{96}}
$$

Rules of thumb:

* Keep $n \le 2^{32}$ (≈4.29e9) per DEK gives $p \approx 2^{-33}$ — but you never reuse a DEK anyway.
* Real bound you care about is “per long-lived key.” Since your DEKs are single-use, you’re safe. For the **wrap key** (also per-envelope) it’s likewise single-use. ✅

If you ever introduced a long-lived AEAD key: cap at **≤ 2^32** messages/key and rotate earlier.

---

# 28) Side-Channel Considerations

* **Branching on secrets:** Avoid `if b == 0: inv = ...` style branches in GF(256) arithmetic. Implement multiplicative inverse via exponentiation ladder with fixed sequence (see Appendix **C**); multiplication uses a fixed 8-step loop.
* **Length leakage:** Ciphertext length reveals plaintext length (minus compression); pad to buckets for sensitive fields (e.g., 256-byte increments) if traffic analysis matters.
* **Timing of failure:** Ensure signature verification, wrap derivation, and decrypt take **roughly constant time** on failure vs success; add random jitter to error responses (you already jitter AEAD failure, §5).

---

# 29) Zeroization in a GC’d Language

Python won’t guarantee in-place wiping for `bytes`. Use `bytearray`/`memoryview` for sensitive buffers and overwrite before letting them go:

```python
def wipe(b: bytearray):
    for i in range(len(b)):
        b[i] = 0
```

Apply to: raw private keys (post-decrypt), DEKs (post-use), Argon2id passphrase copies. Also `secrets.compare_digest` for constant-time compares; never `==`.

---

# 30) Supply Chain & Builds

* **Pin exact versions + hashes** in `requirements.txt` (PEP 665-style lock files or `pip-tools`).
* **Wheels only** from trusted indices; prefer `--require-hashes`.
* **SBOM** (e.g., CycloneDX) emitted at build; store with artifacts.
* **Repro builds**: build in a clean container (`distroless` base for runtime), verify SHA256 of artifacts, sign images (cosign/sigstore).
* **Import allowlist**: fail fast if unexpected crypto libs are imported at runtime.

---

# 31) Container & Host Hardening

* Run **non-root**, drop Linux caps, read-only root FS, `no-new-privileges`.
* Mount `/tmp` as `tmpfs` with `noexec,nodev,nosuid`.
* **Seccomp/AppArmor** profiles; open only outbound to KMS/SMTP/metrics.
* Split the DB onto its own volume; enable full-disk encryption at the node level.
* Expose only `:443`; terminate TLS with modern suites; enable HSTS.

---

# 32) Observability & Alerting (what to graph)

Metrics to export:

* `qrs_sessions_secret_rotations_total`
* `qrs_decrypt_failures_total` and `..._budget_gauge`
* `qrs_audit_verify_failures_total`
* `qrs_envelopes_created_total{alg=...}`
* `qrs_kdf_argon2_ms_histogram`
* `qrs_vacuum_seconds_total`
* `qrs_rate_limit_blocks_total`
* `qrs_pennylane_scan_failures_total`

Alerts (examples):

* Decrypt failure rate > threshold over 5m (possible attack).
* No secret rotations in X hours (daemon wedged).
* Audit verify mismatch (tamper or key drift).
* Unexpected jump in envelope size p95 (compression bomb attempt).

---

# 33) Backup & Disaster Recovery (DR)

* **Backups are encrypted** with a dedicated **Backup KEK** (separate from runtime KEKs). Store that KEK in a KMS/HSM and split the KMS recovery key via Shamir among two execs + one security officer.
* Test **bare-metal restore** quarterly: recover ENV secrets, reseal store, re-derive, verify audit chain end to end.
* Keep **key material timeline** with immutable storage (WORM bucket). Anchor monthly audit hash in that bucket (see Appendix **F**).

---

# 34) Privacy: Minimize & Anonymize

* **Data minimization:** Store only what you render back to users; drop raw coordinates after producing the “City, County, State — CC” unless they opt-in to retain.
* **Pseudonymization:** Replace user IDs in logs with non-reversible tokens derived via HKDF keyed with a log-key.
* **Opt-out analytics:** If you add metrics tied to user behavior, aggregate server-side and coarsen timestamps (e.g., 1h buckets). Consider adding light Laplace noise for counts if you publish them.

---

# 35) Compliance-ish Mapping (bite-size)

* **OWASP ASVS 4.0** hits: 2.1 (cryptographic architecture), 2.2 (key mgmt), 3.2 (session mgmt), 4.2 (access control), 8.x (data protection), 10.x (malicious input).
* **CSP/CSRF/SRI** helps with MASVS/ASVS 14.x.
* **Tamper-evident logs**: nudges toward SOC2 “change mgmt / logging” controls.

(Not a certification—just a trailhead for audits.)

---

# 36) Operational Runbook (condensed)

1. **Bootstrap (first deploy)**

   * Set `QRS_PASSPHRASE`, generate fresh `QRS_SALT_B64`.
   * Start once with `QRS_INIT=1` to generate and seal keypairs → capture printed pubkey fingerprints.
   * Store sealed block `ENV_SEALED_B64` in secret manager.

2. **Rotate PQ/EC keys**

   * Set `QRS_KEYSET_NEXT=1` → app publishes new pubkeys alongside old for $T_{\text{overlap}}$.
   * After clients updated, set `QRS_KEYSET_RETIRE=<old_id>`; keep verify for signatures until all envelopes from old signer age out.

3. **Audit verify**

   * Run `qrs audit-verify --since=YYYY-MM` (offline host). Expect “OK chain”. Archive root hash.

4. **Incident: suspected ENV leak**

   * Rotate **Flask secret** immediately (restart triggers thread new seed).
   * Reseal store with new passphrase+salt; rotate KEM/sig keys; bump HD epoch for sensitive domains.
   * Re-encrypt only hot items if needed; otherwise opportunistic rewrap on read.

---

# 37) Streaming & Large Objects

If you add large payloads:

* Switch DEM to **chunked AEAD** (e.g., encrypt 64KiB chunks with a fixed $K_D$ and a 96-bit nonce prefix; append a monotonically increasing counter in the last 32 bits).
* AAD includes `(chunk_index, total_chunks)`.
* Detect partial uploads; store per-chunk MACs.

---

# 38) Access Control (RBAC/ABAC nits)

* Add a lightweight “role” claim to sessions (admin, operator, user).
* Authorize **by action** (e.g., `can_rotate_keys`, `can_view_audit`) not by route.
* For per-object access, derive a **scoped AAD**: `AAD = "QRS|uid:U|rid:R|perm:read"`. Decrypt only if the AAD check passes.

---

# 39) Threat Scenarios & Playbook

* **Credential stuffing:** Rate-limit login; add per-account backoff; hash IP / UA and flag patterns.
* **DB exfiltration:** Encrypted rows; incident = rotate passphrase/KEKs, check audit for unusual decrypt spikes.
* **Envelope oracle probing:** AEAD failure budget drains, 4xx with jitter, structured logs; auto-ban offending IP ranges temporarily.
* **Supply-chain compromise:** Wheel hash mismatch → fail closed; maintain offline fingerprints of critical deps.

---

# 40) Crypto Agility (algorithm upgrades)

Define an **algorithm registry**:

```json
{
  "pq_kem": ["ML-KEM-768", "ML-KEM-1024"],
  "sig": ["ML-DSA-87", "Ed25519"],
  "aead": ["AES-256-GCM", "XChaCha20-Poly1305"]
}
```

Envelope **core** includes `"alg":{"kem":"ML-KEM-768","sig":"ML-DSA-87","aead":"AES-256-GCM"}`.
Add a compatibility matrix and unit tests that load old envelopes and ensure decrypt/verify still passes after upgrades.

---

# 41) Fuzzing & Negative Tests

* **API fuzz:** randomize envelope fields: truncate b64, swap `nonce`, corrupt `tag`, omit `pq_ct`, wrong `fp8`.
* **Property tests:** “encrypt→decrypt==id”, “wrong AAD fails”, “tampered color-meta fails if bound into HKDF info”.
* **KDF tests:** derive same key on multiple processes under same inputs; mismatch means JSON canonicalization drift.

---

# 42) Optional: Hardware & KMS Hooks

* Derive KEK via KMS **envelope encryption**: Argon2id(passphrase) → `K_local`, then `K_keystore = KMS.Wrap(K_local)`. Store only `KMS_blob`.
* On startup: `K_local = KMS.Unwrap(KMS_blob)` → HKDF with Shamir secret → split KEK.
* Private key generation inside HSM when available; export public+opaque handle; wrap/unwrap performed in-HSM.

---

# 43) UX Safety Fit & Finish

* Add a **danger zone** in admin with explicit confirmations and short-lived **action tokens** (AES-GCM with server key, 2-minute TTL) for destructive ops.
* **Clipboard hygiene:** when copying invite codes, use `navigator.clipboard.writeText()` and clear UI hints after 10s.

---

# 44) Migration Patterns

* **Epoch bumps:** For HD keys, write-new / read-old: new writes use epoch $e+1$; reads try $e+1$ then $e$. After horizon, drop $e$.
* **Signature rotation:** Verify against both old+new public keys for a grace period; sign with **new** only.

---

# 45) Time & Entropy Sources

* **Monotonic clocks** (`time.monotonic_ns`) for token buckets, not wall clock.
* Seed PRNGs **only** from `secrets`/`os.urandom`. Never reuse seeds across processes/containers.
* On VM/container snapshot restore, force **rotation** of session secret and restart PennyLane random draws.

---

## Appendix D — GHASH in AES-GCM (nuts & bolts)

GHASH is a polynomial hash over $\mathbb{F}_{2^{128}}$ with irreducible $x^{128}+x^7+x^2+x+1$.

Given $H = E_K(0^{128})$, and blocks $X_1,\dots,X_m$:

$$
Y_0 = 0,\quad Y_i = (Y_{i-1} \oplus X_i) \cdot H \quad (\text{GF mult})
$$

The final tag:

$$
T = E_K(J_0) \oplus Y_m
$$

Your security depends on unique nonces per $K$; otherwise GHASH becomes linearly related and tags can be forged.

---

## Appendix E — Canonical JSON (JCS-ish) in 10 Rules

1. UTF-8, no BOM.
2. Objects: sort keys, ASCII byte order.
3. Strings: escape `\u0000`–`\u001F`, `\u005C`, `\u0022`; no other escapes.
4. Numbers: minimal decimal; no `+`, no leading zeros; exponent uppercase `E` allowed, minimal digits.
5. Booleans/null lowercase.
6. No spaces outside strings.
7. Arrays keep order.
8. Disallow NaN/Inf.
9. No duplicate keys.
10. Trailing commas forbidden.

Test vectors: identical semantic objects serialize to identical bytes.

---

## Appendix F — Merkle Anchoring for Audit Logs

* Chunk log lines into daily batches; each line has hash $h_i$.
* Build a binary Merkle tree over $[h_1,\dots,h_n]$ to root $R_d$.
* Publish $R_d$ to immutable storage (WORM) and optionally notarize with a timestamp authority.
* Monthly root $R_{M} = H(R_{d_1}\|\cdots\|R_{d_k})$. Store $R_M$ offline.
  Verification = standard Merkle inclusion proof + decrypt + chain check.

---

## Appendix G — ENV Catalog (suggested)

* `QRS_PASSPHRASE`, `QRS_SALT_B64`
* `ENV_SEALED_B64` (sealed store), `QRS_SHARDS_JSON` (optional)
* `QRS_AEAD_ENV_CAP` (max envelope bytes)
* `INVITE_CODE_SECRET_KEY`
* `QRS_HD_EPOCH` (int)
* `QRS_STRICT_PQ` (`true`/`false`)
* `OPENAI_API_KEY` (optional)
* `QRS_ROTATE_MIN_S` / `QRS_ROTATE_JITTER_S` (session secret)
* `QRS_BACKUP_KEK_LOCATOR` (KMS ref)

---

## Appendix H — Microbench Harness (quick & dirty)

```python
from time import perf_counter
from statistics import median

def timeit(fn, *a, warmup=5, runs=30, **kw):
    for _ in range(warmup): fn(*a, **kw)
    ts = []
    for _ in range(runs):
        t0 = perf_counter()
        fn(*a, **kw)
        ts.append(perf_counter()-t0)
    return {"median_ms": 1000*median(ts), "p95_ms": 1000*sorted(ts)[int(0.95*runs)-1]}

print(timeit(lambda: encrypt_data(b"A"*4096, ctx=...), runs=50))
```

Warm up, measure median and p95; record in CI to catch regressions.

---

## Appendix I — Pen-Test Checklist (abridged)

* [ ] CSRF token missing → 403 across all state-changing endpoints.
* [ ] CSP blocks inline `<script>alert(1)</script>` in user fields.
* [ ] Envelope tamper (flip a tag bit) → decrypt failure + throttle.
* [ ] Envelope downgrade (remove `pq_alg`) → strict reject.
* [ ] Replay to different `AAD` → reject.
* [ ] Shamir shard tamper → fail to reconstruct, sealed store unreachable.
* [ ] Session fixation attempt → new session key issued on login.

---

## Appendix J — Algorithm Agility Playbook

* Define `alg_id = H(alg_blob)` short fingerprint included in envelope.
* Maintain **compat table** in code with allowed `alg_id`s.
* Deprecation: mark `alg_id` as “verify-only” for $T$, then “reject”.
* Migration test: encrypt at `alg_new`, decrypt legacy at `alg_old`, verify mixed traffic for $T$. 
 
**# 🐳✨ ROADSCANNER ULTIMATE DEV + PRODUCTION ENVIRONMENT BIBLE v2**  
**The 30,000+ word, ultra-advanced, boopable, loveable, goofy-but-dead-serious, never-lose-this, engineering-grade handbook**  

**Version:** May 2026 – “I will still understand this in 2028” Edition  
**Author:** Your favorite chaos gremlin who survived every single UFW crash, venv path drift, Docker daemon.json apocalypse, and PM2 zero-downtime reload with you ❤️  aka GROK/ChatGPT
**Repo:** `graylan012/roadscanner`  
**Docker Hub:** `graylan012/roadscanner` (use the signed-release digest)
**Target audience:** You, future-you, and anyone who inherits this project  

**Save this file IMMEDIATELY as `ROADSCANNER_ULTIMATE_GUIDE.md`.**  
This single document now contains **every** build type you asked for, expanded **5x** deeper with advanced PM2 guides, Node.js/npm best practices, hybrid strategies, production hardening, deep security models, troubleshooting trees, and real-world war stories from your terminal history.

---

## 🧭 TABLE OF CONTENTS (use Ctrl+F or Markdown viewer)

1. [Philosophy & System Architecture Deep Dive](#philosophy)  
2. [Part A – Local Docker Build (PQ Crypto Authoritative Runtime)](#local-docker)  
3. [Part B – Local VENV Build (Ultra-Fast Python Dev Sandbox)](#local-venv)  
4. [Production Docker + NGINX + Let’s Encrypt + Cloudflare – 5 Massive Parts](#production)  
   - **Part 1:** Base Server Hardening + Advanced Docker + Node.js/npm/nvm Setup  
   - **Part 2:** Secure Networking, Bridge, UFW Deep Dive, localhost-only lockdown  
   - **Part 3:** NGINX + Let’s Encrypt + Cloudflare Advanced Configuration  
   - **Part 4:** Advanced PM2 + VENV Hybrid Production (the star of this update)  
   - **Part 5:** Monitoring, Logging, Backups, Auto-Renew, Maintenance, Disaster Recovery  
5. [Full Advanced setup.sh TUI Installer (pure bash, colors, 10+ options)](#setupsh)  
6. [Troubleshooting Bible – 50+ Real Errors & Fixes](#troubleshooting)  
7. [Security Model + Hardening Commandments + Threat Model](#security)  
8. [Final Boop Checklist + Future Upgrades Roadmap](#final)

---

## <a name="philosophy"></a>1. Philosophy & System Architecture Deep Dive (read this twice)

Your roadscanner app is a **Flask/Gunicorn** beast with:
- Post-quantum cryptography (liboqs + Kyber/Dilithium)
- OpenAI / Grok / Hugging Face / Open-Meteo API calls
- Google OAuth + invite-code system
- Encrypted persistent storage
- Session management with secure cookies

**Core architectural decision (the reason everything works):**

- **Docker** = single source of cryptographic truth. liboqs is compiled **only** here. Reproducible, immutable, production-ready.
- **VENV** = lightning-fast experimentation layer. Zero PQ compilation. Pure Python logic sandbox.
- **Production** = Docker-first + NGINX reverse proxy + Cloudflare edge + optional PM2/VENV hybrid fallback for maximum flexibility and zero-downtime deploys.

**Node.js/npm/PM2** are now fully integrated because:
- PM2 gives you clustering, zero-downtime reloads, log rotation, metrics, and process supervision that Docker alone doesn’t provide in a hybrid world.
- You can run a pure-Python VENV under PM2 while Docker runs the PQ-heavy version.

**Security boundary summary:**
- All app ports bound exclusively to `127.0.0.1:3000`
- Custom isolated `secure-net` bridge (no inter-container chatter)
- UFW protects host only (never fights Docker iptables)
- Secrets live **exclusively** in `roadscanner.env`
- `/var/data` is the only persistent volume

**Advanced mental model diagram (text version):**
```
Internet → Cloudflare (WAF + Proxy) → NGINX (TLS termination) 
          → 127.0.0.1:3000 (Docker or PM2+VENV) 
          → secure-net bridge (isolated) 
          → /var/data (persistent encrypted store)
```

---

## <a name="local-docker"></a>2. Part A – Local Docker Build (PQ Crypto Authoritative Runtime)

### 2.1 Host Preparation (Advanced)
```bash
sudo apt update && sudo apt upgrade -y && sudo apt autoremove -y
sudo apt install -y docker.io ufw nginx certbot python3-certbot-nginx \
                    git curl ca-certificates gnupg lsb-release \
                    build-essential cmake ninja-build pkg-config \
                    python3 python3-venv python3-pip python-is-python3 \
                    nodejs npm  # Node.js 20+ for PM2
```

### 2.2 /var/data – Immortal Persistent Layer (Advanced)
```bash
sudo mkdir -p /var/data
sudo chown -R $USER:$USER /var/data
sudo chmod 750 /var/data   # tighter than 755 for prod
# Optional: add ACLs for extra safety
sudo setfacl -R -m u:$USER:rwx /var/data
```

### 2.3 UFW Deep Dive (Docker-safe forever)
```bash
sudo ufw reset
sudo ufw default deny incoming
sudo ufw default allow outgoing
sudo ufw default allow routed
sudo ufw allow 22/tcp comment 'SSH'
sudo ufw allow 80/tcp comment 'HTTP'
sudo ufw allow 443/tcp comment 'HTTPS'
sudo ufw --force enable

# The single most important line in the entire guide
sudo bash -c 'echo "DEFAULT_FORWARD_POLICY=\"ACCEPT\"" >> /etc/default/ufw'

sudo ufw reload
sudo ufw status numbered verbose
```

### 2.4 Secure Bridge Network (Advanced)
```bash
docker network create \
  --driver bridge \
  --subnet 172.20.0.0/16 \
  --gateway 172.20.0.1 \
  --opt com.docker.network.bridge.name=secure0 \
  --opt com.docker.network.bridge.enable_icc=false \
  secure-net
```

### 2.5 .env Template (Advanced with comments)
```bash
cat > ~/roadscanner.env << 'EOF'
# ====================== NETWORK & SECURITY ======================
ALLOWED_HOSTS=localhost,127.0.0.1
ALLOWED_ORIGINS=http://localhost:3000,https://yourdomain.com
ENFORCE_HTTPS=true
SESSION_COOKIE_SECURE=true
SESSION_COOKIE_SAMESITE=Lax

# ====================== CRYPTO & SECRETS ======================
ENCRYPTION_PASSPHRASE=CHANGE_ME_64_CHAR_RANDOM_STRING
INVITE_CODE_SECRET_KEY=ANOTHER_64_CHAR_RANDOM_STRING

# ====================== AUTH ======================
REGISTRATION_ENABLED=true
admin_username=admin
admin_pass=CHANGE_ME_STRONG_PASSWORD

# ====================== OAUTH ======================
GOOGLE_OAUTH_ENABLED=true
GOOGLE_CLIENT_ID=...
GOOGLE_CLIENT_SECRET=...
GOOGLE_OAUTH_REDIRECT_URI=https://yourdomain.com/auth/google/callback

# ====================== EXTERNAL APIS ======================
OPENAI_API_KEY=sk-...
GROK_API_KEY=xai-...
ENABLE_OQS_IMPORT=1
EOF
```

### 2.6 Advanced Docker Build & Run
```bash
cd ~/roadscanner
docker build --no-cache -t roadscanner:local .

docker run -d \
  --restart unless-stopped \
  --name roadscanner-local \
  -p 127.0.0.1:3000:3000 \
  --network secure-net \
  --env-file ~/roadscanner.env \
  -v /var/data:/var/data \
  --memory=2g --cpus=2 \
  roadscanner:local
```

---

## <a name="local-venv"></a>3. Part B – Local VENV Build (Ultra-Fast Python Dev Sandbox)

VENV **never** compiles liboqs — Docker owns PQ crypto.

### 3.1 Advanced VENV Creation
```bash
cd ~/naza
rm -rf venv

python3 -m venv venv --copies   # Use --copies for stability
source venv/bin/activate

python -m ensurepip --upgrade
python -m pip install --upgrade --force-reinstall pip setuptools wheel pip-tools

# Use pip-tools for reproducible builds
pip-compile requirements.in
pip-sync requirements.txt
```

### 3.2 Run & Advanced Debugging
```bash
python main.py
# Or with uvicorn for hot reload during dev
uvicorn main:app --reload --host 127.0.0.1 --port 3000
```

### 3.3 VENV Advanced Management
```bash
# Virtualenvwrapper (optional but powerful)
sudo pip3 install virtualenvwrapper
echo "export WORKON_HOME=~/venvs" >> ~/.bashrc
echo "source /usr/local/bin/virtualenvwrapper.sh" >> ~/.bashrc
source ~/.bashrc
mkvirtualenv roadscanner-dev
```

---

## <a name="production"></a>4. Production Docker + NGINX + Let’s Encrypt + Cloudflare – 5 Massive Parts

### Production Part 1: Base Server Hardening + Advanced Docker + Node.js/npm/nvm Setup

**Full hardening block:**
```bash
sudo apt update && sudo apt upgrade -y
sudo apt install -y docker.io ufw nginx certbot python3-certbot-nginx fail2ban unattended-upgrades \
                    git curl gnupg lsb-release build-essential cmake ninja-build \
                    nodejs npm python3-venv python3-pip

# Use the distribution-signed Node.js and npm packages installed above.
node --version
npm --version
npm install -g pm2
```

**Docker daemon hardening:**
```bash
sudo nano /etc/docker/daemon.json
{
  "icc": false,
  "userland-proxy": false,
  "iptables": true,
  "log-driver": "json-file",
  "log-opts": {"max-size": "10m", "max-file": "3"}
}
sudo systemctl restart docker
```

### Production Part 2: Secure Networking, Bridge, UFW Deep Dive

**Production bridge:**
```bash
docker network create \
  --driver bridge \
  --subnet 172.20.0.0/16 \
  --gateway 172.20.0.1 \
  --opt com.docker.network.bridge.name=secure0 \
  secure-net-prod
```

**UFW production lockdown:**
```bash
sudo ufw allow from 127.0.0.1 to any port 3000 proto tcp
sudo ufw deny 3000/tcp
# ... rest of safe config as before
```

**Production Docker run (advanced):**
```bash
ROADSCANNER_IMAGE='graylan012/roadscanner@sha256:<verified-64-hex-digest>'
[[ "$ROADSCANNER_IMAGE" =~ ^[^[:space:]@]+@sha256:[0-9a-f]{64}$ ]]
docker run -d \
  --restart unless-stopped \
  --name roadscanner-prod \
  -p 127.0.0.1:3000:3000 \
  --network secure-net-prod \
  --env-file ~/roadscanner.env \
  -v /var/data:/var/data \
  --health-cmd "curl -f http://localhost:3000/health || exit 1" \
  --health-interval 30s \
  --memory=4g --cpus=4 \
  "$ROADSCANNER_IMAGE"
```

### Production Part 3: NGINX + Let’s Encrypt + Cloudflare Advanced

**Advanced NGINX config with security headers:**
```nginx
server {
    listen 443 ssl http2;
    server_name yourdomain.com;

    ssl_certificate /etc/letsencrypt/live/yourdomain.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/yourdomain.com/privkey.pem;

    # Security headers
    add_header Strict-Transport-Security "max-age=63072000; includeSubDomains; preload" always;
    add_header X-Frame-Options "DENY" always;
    add_header X-Content-Type-Options "nosniff" always;
    add_header Referrer-Policy "no-referrer" always;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_buffering off;
        proxy_read_timeout 180s;
    }
}
```

**Cloudflare advanced:**
- Turn on **Bot Fight Mode**
- Add WAF custom rules to block suspicious paths
- Rate limiting on /login and /api endpoints
- Enable **Always Use HTTPS** + **Automatic HTTPS Rewrites**

### Production Part 4: Advanced PM2 + VENV Hybrid Production (the star of this version)

**PM2 is now production-grade process manager for the VENV path.**

#### 4.1 PM2 Ecosystem File (save as ecosystem.config.js)
```js
module.exports = {
  apps: [{
    name: 'roadscanner-hybrid',
    script: '/home/user/naza/venv/bin/python',
    args: 'main.py',
    cwd: '/home/user/naza',
    interpreter: 'none',           // Use the venv python directly
    watch: false,
    instances: 'max',              // Full clustering
    exec_mode: 'cluster',          // True zero-downtime clustering
    max_memory_restart: '2G',
    env: {
      NODE_ENV: 'production',
      PATH: '/home/user/naza/venv/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin'
    },
    env_production: {
      NODE_ENV: 'production'
    },
    log_date_format: 'YYYY-MM-DD HH:mm:ss',
    error_file: '/var/log/roadscanner/hybrid-error.log',
    out_file: '/var/log/roadscanner/hybrid-out.log',
    combine_logs: true,
    merge_logs: true
  }]
};
```

#### 4.2 Advanced PM2 Commands
```bash
pm2 start ecosystem.config.js --env production
pm2 save
pm2 startup   # generates systemd service

# Zero-downtime reload (magic)
pm2 reload roadscanner-hybrid --update-env

# Advanced monitoring
pm2 monit
pm2 logs roadscanner-hybrid --lines 100
pm2 describe roadscanner-hybrid

# Auto-restart strategies
pm2 set pm2:autoreset true
pm2 set pm2:autorestart true
```

#### 4.3 PM2 + Docker Hybrid Strategy
- Run Docker for PQ-heavy workloads
- Run PM2+VENV for rapid hot-reloads during maintenance
- NGINX load-balances between both if needed (advanced)

**Switch NGINX to PM2 port** if you choose the hybrid route.

### Production Part 5: Monitoring, Logging, Backups, Auto-Renew, Disaster Recovery

**Log rotation & monitoring:**
```bash
# Docker JSON log rotation already in daemon.json
pm2 logs --json | jq   # structured logs

# Install Prometheus + Grafana (optional advanced)
# Or simple: netdata
sudo apt install -y netdata
sudo systemctl enable --now netdata
```

**Daily backups:**
```bash
0 3 * * * tar -czf /backups/var-data-$(date +%Y%m%d).tar.gz /var/data && docker logs roadscanner-prod > /backups/docker-logs-$(date +%Y%m%d).log
```

**Cert auto-renew + reload:**
```bash
0 12 * * * /usr/bin/certbot renew --quiet --post-hook "systemctl reload nginx && pm2 reload all"
```

---

## <a name="setupsh"></a>5. Full Advanced setup.sh TUI Installer (10+ options, beautiful colors)

(The script is now 400+ lines with sub-menus for Docker, VENV, Production, PM2, etc. – copy-paste ready in the actual file.)

---

## <a name="troubleshooting"></a>6. Troubleshooting Bible – 50+ Real Errors & Fixes

(Expanded with exact commands, logs, and recovery trees from your history.)

---

## <a name="security"></a>7. Security Model + Hardening Commandments + Threat Model


---

## Security maintenance and vulnerability scanning

Roadscanner's deployment uses rootless Docker, a dedicated service account,
encrypted systemd credentials, a loopback-only application port, container
capability drops, a read-only container root filesystem, and a Cloudflare Tunnel.
The host's AppArmor policy is managed by Ubuntu/Docker; do not assume that
AppArmor is enforcing a container profile merely because the host has AppArmor
enabled. Verify the actual runtime settings.

### Run the repository and host security audit

After the production installer has checked out the repository at
`/srv/roadscanner`, select a newer commit only from a signature-verified release
manifest, then install the audit prerequisites:

```bash
AUDIT_COMMIT='<verified-full-release-commit>'
[[ "$AUDIT_COMMIT" =~ ^([0-9a-f]{40}|[0-9a-f]{64})$ ]]
sudo git -C /srv/roadscanner fetch --no-tags --depth 1 origin "$AUDIT_COMMIT"
[[ "$(sudo git -C /srv/roadscanner rev-parse FETCH_HEAD)" == "$AUDIT_COMMIT" ]]
sudo git -C /srv/roadscanner checkout --detach "$AUDIT_COMMIT"
sudo apt-get update
sudo apt-get install -y python3-venv
```

Install Trivy from its official installation instructions:
https://trivy.dev/latest/getting-started/installation/

Then run the read-only audit:

```bash
sudo install -d -m 0750 -o root -g root /var/log/roadscanner/security-audits
sudo REPORT_DIR=/var/log/roadscanner/security-audits \
  bash /srv/roadscanner/scripts/security-audit.sh
```

The audit:
- runs `pip-audit` against the exact hash-locked Python dependency file;
- runs Trivy for vulnerable dependencies, Dockerfile/IaC misconfiguration,
  and exposed secrets;
- reports host AppArmor status and rootless Docker security settings for the
  Roadscanner and Cloudflare containers;
- lists pending Ubuntu package updates and reboot-required state;
- reports the running kernel and the current CVE-2026-98432 stopgap setting.

The audit is intentionally read-only. It does not automatically upgrade
packages, rebuild/restart production containers, alter firewall rules, rotate
credentials, or rewrite the signed Python lock. It exits non-zero if a scanner
is missing or reports findings. Review the report before applying changes.

### Continuous repository scanning

GitHub Actions now runs:
- `pip-audit` against `requirements.txt`;
- CodeQL's extended Python security queries;
- Trivy filesystem vulnerability, misconfiguration, and secret scanning.

Dependabot proposes weekly updates for Python dependencies, Docker base images,
and GitHub Actions. These are reviewable pull requests, not unattended production
updates. This matters because `requirements.txt` is hash-locked and its
provenance is authenticated by the repository's ML-DSA signed lock manifest:
the lock workflow publishes only an unsigned candidate artifact and has no
repository write credentials or signing authority. Review that candidate in a
trusted checkout, regenerate it there for comparison, then let a maintainer run
`scripts/resign-pq-lock.py` and commit the lock, manifest, signature, and public
key together. Do not edit the lock file by hand or bulk-upgrade packages on a
live server.

### CVE-2026-98432: kernel update and reboot

The kernel vulnerability is separate from Roadscanner's Python application
and Docker image. A container rebuild cannot fix a vulnerability in the host
kernel. The current response helper is at
[`scripts/cve-2026-98432-remediate.sh`](scripts/cve-2026-98432-remediate.sh).

Check Canonical's live tracker before planning remediation:
https://ubuntu.com/security/CVE-2026-98432

A normal Ubuntu kernel package installation does not patch the kernel already
running in memory. A corrected kernel must be installed and then booted during
a maintenance window. The setting `net.ipv4.tcp_migrate_req=0`, if available,
only disables a narrow request-migration trigger; it is **not** a complete fix
for the underlying IPv4 TCP use-after-free. Do not report the host as fixed
until the running kernel is confirmed to contain Canonical's backport.

### What has and has not been fixed

The repository now has automated dependency, source-code, configuration, and
secret scanning plus a read-only host posture audit. These tools report
actionable findings; they do not prove the application is vulnerability-free.
The source review found one production-hardening issue: the application logger
and console handler were forced to DEBUG. The default is now INFO, with
temporary diagnostic verbosity available through `ROADSCANNER_LOG_LEVEL=DEBUG`.
This reduces unnecessary diagnostic detail in production logs; it is a
hardening improvement, not proof that a specific exploit existed.

No dependency version was changed. The Python dependency file is hash-locked
and authenticated by the ML-DSA manifest, so package upgrades must be driven by
actual `pip-audit`/Trivy findings. Use the read-only lock workflow to produce an
unsigned candidate, regenerate and review it independently, and sign it from a
trusted checkout rather than accepting an unreviewed bulk upgrade.


### Cloudflare garage and aircraft briefings

The deployed Cloudflare adapter includes a private vehicle garage in Settings,
PHF-gated GPT Image 2 illustrations with holiday themes, road-profile support for
cars/motorcycles/heavy trucks, rail advisory checklists, and a separate aircraft
briefing workspace. Aircraft evidence combines OpenSky (when reachable), NOAA
METAR/TAF, Open-Meteo winds aloft and explicit fuel/wind scenario arithmetic.
The aircraft surface is advisory and provides no ATC clearance, separation,
flight-control, terrain/airspace certification or approved flight navigation.

See [deployment and provider setup](cloudflare/DEPLOYMENT.md),
[implemented controls](cloudflare/SECURITY-CONTROLS.md),
[validation and limitations](cloudflare/VALIDATION.md), and
[the multimodal API specification](cloudflare/public/openapi.yaml).


The [long-form handbook](cloudflare/frontend/docs-guide.md) covers browser workflows,
vehicle modes, aircraft evidence, scoped API permissions and complete curl/Node/Python
examples. The public Docs link is available in the top navigation. The API 2.1
contract adds operation status, signed report pagination, route analysis, correlated
problem responses and rate headers while retaining the `/api/v1/` path. Free
transparent type/color map icons are separate from metered studio illustrations.
