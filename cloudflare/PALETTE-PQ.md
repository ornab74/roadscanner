# Private Palette-PQ Worker experiment

This is a synthetic compatibility and timing exercise derived from PR #14 at
b7c7513 and the summary of an incomplete patch for e0c187d. The v1 tests and
implementation originate in that PR. The Worker v2 domain is separate. No
compatibility with the missing v2 implementation is claimed.

Run from cloudflare with the locked dependencies installed.

```sh
node --test ../tests/cloudflare-pq-*.test.mjs ../tests/cloudflare-security.test.mjs
npx wrangler dev --local --config wrangler.pq.jsonc --port 8935
# From another shell
curl -X POST http://localhost:8935/self-test
```

Deploy only with the dedicated config using
`npx wrangler deploy --config wrangler.pq.jsonc`. There is no public URL,
scheduled trigger or direct binding to the main application's
secrets, D1 database or R2 bucket. A private service binding can issue an
empty POST to /self-test. Each call performs expensive signing work.

Deploy the private service first, then deploy the site with wrangler.jsonc.
The main website uses the PALETTE_PQ service binding. In /admin, choose
**Palette-PQ self-test** and **Run self-test**. The site requires a recently
verified admin session and CSRF protection, audits the request and allows
three calls per five-minute window across all admins. It sends no session
headers or customer data to the private service. Success requires the expected
suite, one decrypted record and rejection of the duplicate claim.

Each exercise generates ephemeral receiver, producer and hybrid keys in one
isolate. The signed offer binds the challenge, time window, signing identities,
ephemeral key and fixed synthetic policy. The offer digest binds the v2
recipient identifier. The Worker uses the locked Noble implementation including
ML-KEM-1024 + P-384 and dual ML-DSA-87 and SLH-DSA-SHA2-256s signatures.
It does not load a native liboqs addon. The native repository pin remains 0.14.0.

A single SQLite Durable Object commits an offer digest and expiration before
success. Duplicate claims fail. Later attempts prune expired entries after
a grace period. No application job is executed or returned. Secret buffers are
cleared on a best-effort basis. JavaScript cannot guarantee zeroization.

This does not establish independent trust between parties. Worker wall and
performance clocks can advance only on I/O and do not provide independent
trusted clocks. A production channel would require independent key enrollment,
review of the full protocol, trusted time, recovery and replay semantics,
and measured CPU limits. Keep production report encryption and SSH separate.
