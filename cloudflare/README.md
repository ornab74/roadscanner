# Cloudflare Worker and scanner

The Worker implements account sessions, hashed API keys, metered scan requests,
atomic D1 credit reservations/refunds, and AES-GCM encrypted reports in private
R2 storage. Its private Durable Object starts a checksum-verified TinyLlama
Container and signs each request after readiness. Scanner responses are verified
before settlement. Direct OpenAI GPT-5.5 inference is also available with the Worker’s
`OPENAI_API_KEY` secret. The public homepage uses direct Grok with `GROK_API_KEY`, the original
guess-mode prompt, percentage/color/confidence fields, and uncached refreshes.
It loads without login or location permission and is explicitly a simulation.
The original model alias currently resolves to grok-4.3 at xAI.
The dashboard combines three views in one map workspace.

- **Route** plans a driving or walking journey. Drivers can compare up to
  four preferences. The planner includes garage vehicles, entrance photos,
  an automatic map atlas, corridor weather and section caution scores.
- **Scene scan** (`/dashboard#scene`) assesses supplied observations with an
  available model. A destination name and one observed condition are enough
  once the observation point is set.
- **History** (`/dashboard#reports`) searches up to 100 recent reports by
  type, date or number. Opening a saved report preserves the route and scene
  drafts. Each draft and its single undo snapshot live only in page memory.

Review checks inputs locally before submission. The condition picker stages
changes until Apply. A selected mapped section can start a scene draft, and a
scene assessment can supply places for a route. Neither action spends a scan.

The Layers menu offers streets, night view, satellite imagery, RainViewer
radar and a choice of miles or kilometers. The browser saves only the explicit
unit setting in local storage. A matched proposal supports a full-screen,
location-free preview with playback, scrubbing and optional camera following.
GPS tracking requires a separate user action and pauses
on backgrounding. Off-route recovery stops GPS and creates an unsubmitted draft.
Always verify turns, restrictions and access independently. Cloudflare
inference credits are not used.

Payments are disabled for the initial launch. New accounts start with zero
credits. The initial model supports English and has not been validated for
driving-safety accuracy. The original Flask application remains separately
available; its legacy features and stored accounts have not all been migrated.

See [DEPLOYMENT.md](DEPLOYMENT.md) for components, credentials, supported features,
remaining migration work, model provenance, storage retention, and validation.
## Rebuilding and checking the interface

The Worker uses templates in `frontend/`, some shared elements from `main.py`,
and browser modules in `public/pages/`. Edit `frontend/planner.html`,
`public/pages/planner.css` and the planner modules for the dashboard. Rebuild
after changing any served scripts or styles so generated HTML and the
integrity manifest match the assets. From the `cloudflare` directory run

```sh
npm ci
python -m pip install -r frontend-requirements.txt
python build_frontend.py
npm test
```

Only local container inference needs the verified model from
`bash fetch-model.sh`. To exercise the UI from the repository root with
Playwright and Chromium, run

```sh
python -m pip install playwright
python -m playwright install chromium
python tests/browser/planner.py
python tests/browser/workspaces.py
python tests/browser/journey.py
python tests/browser/pages.py
```

The browser checks intercept network requests and use synthetic scene,
map, route and location fixtures. They do not call providers or require an
account. Set `QRS_SCREENSHOTS` to a directory to save the checked layouts.

The Python security-boundary and credit-invariant tests remain available with
`python -m unittest discover -s tests -v` from the repository root. Local SQLite
and protocol tests supplement staging checks; they do not substitute for running
the real Container and testing Cloudflare D1/R2 bindings.
