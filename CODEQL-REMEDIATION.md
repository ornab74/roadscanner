# RoadScanner CodeQL remediation report

Reviewed 12 December 2026 against GitHub main at `bfc3e00`. The 17 distinct alerts supplied cover 12 high and 5 medium findings. Duplicate copies of an alert are counted once. Locations below refer to that revision. Each row records a local repair. GitHub closure requires a fresh CodeQL analysis and a check of each alert's state.

## High severity

| Alert | Original location | Assessment and local repair |
|---|---|---|
| #1 | main.py 4546 | Blog slugs stripped tags with a regex. Use the existing HTML parser and bound the title input to 8,192 characters. |
| #2 | main.py 4550 | The slug cleanup used an anchored expression. Strip edge hyphens directly. |
| #3 | main.py 4554 | The final word removal ran on at most 80 characters already. Use a single reverse partition to preserve the cutoff. |
| #4 | main.py 4533 | Tag separator cleanup used repeated whitespace matching. Split and trim fields within an 8,192-character input limit and keep the 2,000-character output limit. |
| #5 | main.py 546 | Optional bootstrap output included generated credentials. Remove console export. The installer receives only QRS fields through a checked private file on /run and encrypts them as before. |
| #6 | main.py 2384 | The missing-passphrase logger printed the environment variable name. The supplied statement did not establish password disclosure. Use a fixed diagnostic. |
| #14 | cloudflare/build_frontend.py 177 | The expression extracted a script from a repository template during build. Use BeautifulSoup to select the home script. This is a build step, not evidence of a live HTML injection incident. |
| #15 | main.py 10533 | The route debug statement included coordinates and other request fields. Replace it with a fixed event. |
| #16 | main.py 10533 | Same statement as #15. Destination and vehicle fields are omitted. |
| #17 | main.py 10533 | Same statement. The user identifier is omitted too. The alert label alone does not prove a password was logged. |
| #21 | services/llama_scanner/fetch_model.py 46 | Follow-up #24 restricts the directory to appuser with mode 0700. |
| #22 | services/llama_scanner/fetch_model.py 86 | Follow-up #23 uses 0600 during download and 0400 for verified files owned by appuser, including existing valid models. The scanner retains a read-only mount. |

## Medium severity

| Alert | Original location | Assessment and local repair |
|---|---|---|
| #7 | main.py 6479 | The response copied a supplied fingerprint back into a cookie. Issue a signed random fingerprint and replace legacy or invalid cookies. Valid cookies keep their original one-year expiry. |
| #13 | main.py 12853 | The denial log interpolated identifiers. Replace it with a fixed event and retain the 404 response. |
| #18 | services/llama_scanner/app.py 75 | The response helper serialized exception text supplied by the validation handler. Return a generic signed 400 response and retain signature verification. |
| #19 | main.py 14483 | Browser validation returned exception text. Send a fixed JSON error with status 400. |
| #20 | main.py 14576 | Apply the same response contract to the API validation handler. |

## Verification and rollout

- 34 Python tests passed, including six new regression tests. The new tests load selected functions without initializing production keys or databases. The frontend build, asset integrity test, Python compilation, Bash syntax and Compose configuration checks passed. Compose used an empty environment file.
- The frontend build reproduced the application assets. Two unrelated existing wording differences in generated docs were excluded.
- Before release, exercise first boot with a matching installer and rebuilt Python image. The old console export flag no longer supplies keys. Verify credential persistence across restart. If console exports were previously enabled, review log access and plan key migration before rotating any keys protecting stored data.
- Verify the model initializer on a fresh and existing volume with the scanner running as appuser. The initializer uses CHOWN, SETGID and SETUID for migration and drops privileges before network access. Tests use real file modes with simulated identity changes and model data. A full container startup with the real model remains unverified.
- Publish the changes and review all 17 IDs after CodeQL runs. A completed analysis alone does not establish resolution. The Python app and scanner require their own release. A Worker-only deployment would not update them.
