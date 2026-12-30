## API quick start

Check your key for free, then request a route between two points in Manhattan. The route example shows how to read the caution score for the final approach. You can stop after checking your key without spending an attempt.

### Create a key

1. Sign in and open [Settings → API access](/settings/user#apiAccess).
2. Give the key a name and an expiry. Choose **Road planner** for this guide. **Read-only** works for the checks in the next step.
3. Copy the secret once. Store it as `QRS_API_KEY` in your server environment. For a local Bash session, the following prompt keeps the value out of shell history.

```bash
read -rs -p 'QRoadScan API key: ' QRS_API_KEY
echo
export QRS_API_KEY
export QRS_BASE='https://ride.qroadscan.com'
```

> **Keep the key on your server.** Never paste it into these docs, a URL, a mobile bundle or browser JavaScript. [Revoke an exposed key](#authentication-permissions-and-key-lifecycle) and issue a replacement.

### Check your permissions

[GET /api/v1/key](#get-key) accepts any valid API key. Use a terminal, Python 3 or a Node.js module with built-in `fetch`. The examples on this site only display code. They never send a request on your behalf.

<!-- CHECK_KEY -->

Look for `routes:write` in `scopes`. The response also includes the key ID, expiry and a diagnostic `request_id`. It never echoes the secret. A `401` means authentication failed. A `403` on the next call can mean the key needs a different permission.

### Check the available balance

Use [GET /api/v1/account](#get-account) with `account:read`. You can also check [capabilities](#get-capabilities) for service features without using a scan.

```bash
curl --fail-with-body --silent --show-error \
  "$QRS_BASE/api/v1/account" \
  -H "Authorization: Bearer $QRS_API_KEY"
```

Continue only if `api_credits` is at least 1. This includes available API trial attempts and any paid balance. The browser allowance has a [separate limit](#free-access-and-usage-limits).

### Request a route {#complete-route-quick-start}

> **This step uses one attempt.** Capture the request body and a unique idempotency key before sending. If the connection drops, reuse both unchanged to [recover the same operation](#operation-status-and-idempotent-recovery).

Generate the key **once per new route** in your shell. `QRS_REQUEST_ID` below is your client’s idempotency key. The server’s `request_id` in a response is a different identifier.

```bash
export QRS_REQUEST_ID="$(python3 -c 'import uuid; print(uuid.uuid4())')"
```

Pick **one** client and run it in that environment. The cURL example uses `jq` to extract the result. [POST /api/v1/routes](#post-routes) builds its own map views from the coordinates.

<!-- ROUTE_EXAMPLES -->

### Read the final approach

This is an illustrative excerpt from the full response. Your route and score can differ. The cURL command prints just `status` and `destination`.

```json
{
  "status": "proposal",
  "endpoint_inspections": {
    "destination": {
      "adjacent_section_risk_score": 13,
      "access_verified": false
    }
  }
}
```

- **`proposal`** — inspect the steps and mapped line. Here, 13 out of 100 is the [modeled caution index](#road-color-and-severity-interpretation) of the last section. Access to the driveway still needs independent confirmation.
- **`needs_context`** — no connected proposal is available. Show the explanation, keep a missing score as unknown and ask the user to review the pins. No completed report is saved. Reusing that key can return `409 route_analysis_failed`.
- **HTTP error or timeout** — use the [recovery guide](#errors-request-ids-and-retries) before starting new work.

For a map, use [route geometry and section fields](#what-the-response-provides). To persist a request, save GeoJSON and fetch the report, start with a [complete example](#complete-route-integration-examples).

## Delivery driver demo

See how one API feature fits into a small delivery app: the driver reviews the destination approach, inspects the returned instructions, and completes a mock delivery.

[![Parcel delivery-driver demo showing the route diagram, destination-approach risk and driver briefing](/images/delivery-demo.png)](/demo/delivery)

[Open the interactive demo](/demo/delivery) · [Get the complete example source](https://github.com/ornab74/roadscanner/tree/main/examples/delivery-driver)

The hosted preview uses a **recorded response from a real API test at public Fifth Avenue endpoints**. Opening it and switching its mock states do not send model requests or spend credits. The diagram draws the returned GeoJSON; its decorative city blocks are not a geographic basemap. The order and driver are fictional. It does not track GPS, provide live traffic or contact a dispatch service.

### Run it locally

Requires Node.js 22 or later. No packages are needed:

```bash
git clone https://github.com/ornab74/roadscanner.git
cd roadscanner/examples/delivery-driver
node server.mjs
# Open http://127.0.0.1:8899
```

Without a key, it previews the recorded response. For a live request, configure a QRoadScan key with `routes:write` as `QRS_API_KEY` in the server environment before starting the server. The additional **Run live API · 1 attempt** button then appears. The key stays in Node; it is never included in browser HTML, JavaScript or storage. The local server posts to `/api/v1/routes`, and the UI reads `endpoint_inspections.destination`, `steps`, `risk_summary` and `route_geojson`.

Each new live analysis uses an eligible trial attempt or paid credit; failed free attempts still count. The local example permits at most three new upstream attempts per process, retains the browser's operation ID for retries, and returns cached successful responses on replay. This local guard is not an account-wide billing cap. The hosted preview has no live proxy endpoint.

This is a loopback-only teaching server, not a production deployment template. Before exposing a similar service publicly, add your own authenticated users, per-user ownership, CSRF protection appropriate to your session design, durable idempotency and budgets. Keep the existing QRoadScan account limits and permission checks. The app explicitly distinguishes unknown scores and unsupported connections from accepted route results.

## More API demo apps

Explore two more complete example interfaces. Hosted previews use **illustrative fixtures**, not live observations or actual vehicle-clearance/flight decisions. Switching preview states uses no API calls or credits.

### Haul — truck dispatch review

[![Truck-dispatch demo with vehicle dimensions, section caution and turn-review checks](/images/fleet-demo.png)](/demo/truck)

[Open truck demo](/demo/truck) · [Source and local setup](https://github.com/ornab74/roadscanner/tree/main/examples/truck-dispatch)

Shows an articulated-truck profile, section-level caution, high-attention maneuvers and unknown restriction/clearance states. Live mode sends an owned truck `vehicle_id` to `POST /api/v1/routes` and reads `truck_turn_review`. Turn reviews are checks to perform, not approved swept paths or verified access.

```bash
# Node.js 22+, no packages required. Run from the repository root.
node examples/truck-dispatch/server.mjs
# http://127.0.0.1:8900
```

For live mode, configure `QRS_API_KEY` with `routes:write` and `QRS_DEMO_TRUCK_ID` with the UUID of an owned truck profile before starting. Each new analysis uses an eligible route attempt; the existing free/paid limits apply. Vehicle dimensions come from that profile, not from the illustrative preview.

### Aero — aircraft briefing review

[![Aircraft-briefing demo with missing-provider states, illustrative wind samples and a review checklist](/images/flight-demo.png)](/demo/aircraft)

[Open aircraft demo](/demo/aircraft) · [Source and local setup](https://github.com/ornab74/roadscanner/tree/main/examples/aircraft-briefing)

Combines airport-weather availability, surveillance availability, corridor wind samples, incomplete fuel assumptions and a human-review checklist. The preview's wind values are explicitly fictional fixtures. Unavailable traffic never becomes “clear airspace”; missing fuel inputs never become a zero-fuel estimate. This is an advisory evidence interface, not ATC, collision avoidance, flight authorization or verified routing.

```bash
node examples/aircraft-briefing/server.mjs
# http://127.0.0.1:8901
```

For live mode, configure `QRS_API_KEY` with `aviation:review` and `QRS_DEMO_AIRCRAFT_ID` with an owned aircraft UUID. The server calls `POST /api/v1/aviation/briefing` for the fixed KGSP–KAVL scenario. No usable-fuel amount is assumed; incomplete aircraft assumptions remain incomplete. Aviation provider/AI quotas apply independently of the road trial, and upstream availability varies.

Both servers keep keys and profile IDs server-side, bind only to loopback, require the exact local Origin for requests, limit body sizes, cache results within the process and allow at most three new upstream attempts per process. No hosted live proxy is enabled. The aircraft endpoint does not promise upstream idempotency: after a transport failure its local operation is marked uncertain and is not automatically sent again. These are teaching apps; add authentication, ownership, durable operation storage and production budgets before any public deployment.

## Create a route from endpoints

**`POST /api/v1/routes`** is the recommended route-creation endpoint for server integrations. Supply coordinates; the server assembles the primary labeled overview, street and satellite endpoint close-ups, corridor imagery and available weather. You do not need to upload a browser map capture. The existing `/api/v1/route/analyze` interface remains available for integrations that explicitly supply georeferenced imagery.

This performs a real request through the mapping, weather and model pipeline. It is a review of available mapped data and imagery—not a live camera inspection, traffic feed, legal-turn certification or guaranteed safe route. Satellite image dates can be unknown. Coordinates identify the chosen endpoints; they do not prove that a particular driveway is usable.

### Request contract

| Field | Required | Meaning |
| --- | --- | --- |
| `start` | Yes | Object with numeric `latitude` and `longitude` only |
| `destination` | Yes | Same coordinate shape as start |
| `mode` | No | `driving` (default) or `walking` |
| `objective` | No | `balanced` (default), `fastest`, `simplest`, `caution`, or `fuel` |
| `vehicle_id` | No | UUID of an owned car, motorcycle or truck profile |
| `notes` | No | At most 1,200 characters of route preferences and endpoint details |

Latitude is limited to −84.8 through 84.8; longitude to −180 through 180. Endpoints must be at least one meter apart and no more than 90 km apart by direct distance. The bounded road-data coverage can impose a smaller usable area. Cross-antimeridian routes are not currently supported. Unsupported requests fail validation before a scan reservation or provider work. Unknown fields, arbitrary URLs and client-supplied model instructions are not accepted as configuration.

If you start from addresses, call `POST /api/v1/route/geocode` with `{"query":"YOUR ADDRESS, CITY, POSTCODE"}`, inspect the returned candidate labels and precision, and choose the correct coordinates. Do not silently use the first ambiguous or street-only result as an exact home entrance. Geocoding uses provider data; it does not consume a model scan allowance, but search rate limits apply.

### cURL: create one route

Set `QRS_API_KEY` on your trusted server first. The example endpoints are public locations in Manhattan, not a private residential address.

```bash
# Generate this once; retain it if you need to retry the same operation.
QRS_ROUTE_ID="$(python3 -c 'import uuid; print(uuid.uuid4())')"
curl --fail-with-body --silent --show-error --max-time 240 \
  'https://ride.qroadscan.com/api/v1/routes' \
  -H "Authorization: Bearer $QRS_API_KEY" \
  -H 'Content-Type: application/json' \
  -H "Idempotency-Key: $QRS_ROUTE_ID" \
  --data '{
    "start":{"latitude":40.75854190779626,"longitude":-73.97720754146576},
    "destination":{"latitude":40.753478752021245,"longitude":-73.98087680339813},
    "mode":"driving",
    "objective":"balanced",
    "notes":"Review visible crossings and the final public entrance."
  }'
```

### Python httpx: inspect geometry and section risk

```python
import os
import uuid
import httpx

operation_key = str(uuid.uuid4())  # Persist with the unchanged request for recovery.
journey = {
    "start": {"latitude": 40.75854190779626, "longitude": -73.97720754146576},
    "destination": {"latitude": 40.753478752021245, "longitude": -73.98087680339813},
    "mode": "driving",
    "objective": "balanced",
}
with httpx.Client(timeout=httpx.Timeout(240, connect=10), follow_redirects=False) as client:
    response = client.post(
        "https://ride.qroadscan.com/api/v1/routes",
        headers={
            "Authorization": f"Bearer {os.environ['QRS_API_KEY']}",
            "Idempotency-Key": operation_key,
        },
        json=journey,
    )
    response.raise_for_status()
    route = response.json()

if route["status"] != "proposal" or route.get("geometry_alignment", {}).get("status") != "matched":
    print("More context needed:", route["summary"])
    print(route["endpoint_inspections"]["guidance"])
else:
    print("Modeled caution index:", route["risk_summary"]["distance_weighted_score"])
    print("Scored-distance fraction:", route["risk_summary"]["scored_distance_fraction"])
    for step in route["steps"]:
        print(step["index"], step["instruction"], step["distance_m"], step["risk_score"])
    # Render route["route_geojson"] with a GeoJSON-capable map library.
    # GeoJSON coordinate order is [longitude, latitude].
```

### JavaScript: server-side request

```javascript
// Node.js server only. Retain the idempotency key and body for recovery.
const operationKey = crypto.randomUUID();
const response = await fetch("https://ride.qroadscan.com/api/v1/routes", {
  method: "POST",
  redirect: "error",
  signal: AbortSignal.timeout(240_000),
  headers: {
    Authorization: "Bearer " + process.env.QRS_API_KEY,
    "Content-Type": "application/json",
    "Idempotency-Key": operationKey
  },
  body: JSON.stringify({
    start: {latitude: 40.75854190779626, longitude: -73.97720754146576},
    destination: {latitude: 40.753478752021245, longitude: -73.98087680339813},
    mode: "driving"
  })
});
if (!response.ok) throw new Error("Route HTTP " + response.status);
const route = await response.json();
if (route.status === "proposal" && route.geometry_alignment?.status === "matched") {
  console.log(route.route_geojson, route.steps, route.risk_summary);
} else {
  console.log("No connected route accepted:", route.summary);
}
```

### What the response provides

| Property | Use it for | Interpretation |
| --- | --- | --- |
| `route_geojson` | Draw one connected proposal with independently styled sections | FeatureCollection; each feature is a section LineString in longitude/latitude order |
| `steps` | Build a turn-instruction list | Instruction, street, section distance, modeled score, reason and provenance; not verified lane navigation |
| `risk_summary` | Compare modeled caution and score coverage | Distance-weighted score, peak, unknown sections and illustrative-baseline distance fraction |
| `segments` | Access the original mapped review | Includes section geometry, components and supporting explanation |
| `endpoint_inspections` | Review the first and last approach | Chosen coordinates, mapped offsets, adjacent section scores, relevant imagery IDs and guidance |
| `weather` | Display source estimates and their validity | Missing estimates remain missing; they are not street-surface observations |
| `imagery_manifest` | Explain the captured views and their bounds | Includes the server overview; raw image bytes are not retained in the report |
| `route_metrics` | Display distance and time/fuel scenarios | Class-based estimates, not measured traffic or guaranteed arrival/consumption |
| `operation_id`, `report_id` | Recover work and load a saved result | Use owned operation/report endpoints and least-required read scopes |

The summary score averages only scored section distance. Always display `scored_distance_fraction` alongside it: a low index with poor coverage does not describe the whole journey. `peak_score` describes the largest available section index. Null scores stay unknown; do not replace them with zero. `illustrative_baseline_distance_fraction` tells you how much route length uses a modeled baseline rather than a weather/map-specific scoring basis. Scores are indices on a 0–100 scale, **not accident probabilities or a measured percentage of safety**.

For a chromographic ribbon, style each feature using its own `risk_score` and `score_basis`. One display convention is green below 40, amber from 40 to 74, red from 75, and gray for null/unsupported. Keep the explanation available on selection. A visual color does not turn a hypothesis into observed evidence.

An endpoint's `adjacent_section_risk_score` is the score of the accepted first/last mapped section, **not a separate certified driveway hazard scan**. `access_verified` remains false. Review the entrance imagery, mapped offset and endpoint guidance. Apartment numbers, indoor access, current obstacles and private permissions need independent confirmation.

A `needs_context` result contains empty `steps` and empty GeoJSON features with a null route summary score. No straight line is substituted for a missing road connection. If imagery or the model is unavailable, an error can be returned instead. Paid credits follow the refund rules; an admitted free attempt remains counted. One call requests one objective; comparisons require separate calls with separate idempotency keys and separate attempts.

## Free usage and limits {#free-access-and-usage-limits}

You can use up to **5 free browser attempts per UTC day** and **3 API trial attempts in total** per account. [Settings](/settings/user) shows what is available now. The browser trial works without a developer key.

### What uses an attempt?

| Action | Cost |
| --- | --- |
| Review a draft, preview the map atlas, play a saved proposal or reopen History | No scan |
| **Scan scene** or **Plan route** | One attempt |
| **Compare routes** | Up to four attempts, even when proposals overlap |
| [Check a key](#get-key) or [read your balance](#get-account) | No scan |
| Generate a vehicle illustration | One paid credit once generation starts. Free scans do not apply. |

> **Free attempts count when accepted.** A provider failure, expired reservation or `needs_context` result can use an attempt without saving a report. Check pending work before sending a second request.

### When do free scans reset?

- **Browser** — midnight UTC. Unused attempts do not roll over.
- **API** — three total across all keys. Creating a key or waiting until tomorrow does not replenish this trial.
- **Shared capacity** — up to 50 free attempts per UTC day and 500 per UTC month, across browser and API use. When a shared limit is reached, your available total can be lower than the personal limit.

For example, a browser user with five attempts can request four comparisons and one scene scan if capacity remains available. A new API trial with three attempts cannot cover all four objectives on its own.

### Understand the API balance

[GET /api/v1/account](#get-account) shows eligible amounts at the time of the read. It does not hold a place for your next request. Here is a shortened example for an account with two existing paid credits, five browser attempts and three API trial attempts.

```json
{
  "plan": "free",
  "status": "active",
  "api_credits": 5,
  "paid_credits": 2,
  "browser_scan_credits": 7,
  "free_allowance": {
    "enabled": true,
    "reset_timezone": "UTC",
    "browser_daily_limit": 5,
    "browser_remaining": 5,
    "api_trial_limit": 3,
    "api_trial_remaining": 3,
    "shared_daily_limit": 50,
    "shared_monthly_limit": 500,
    "shared_remaining": 50,
    "failed_attempts_count": true
  }
}
```

**Do not add the two totals.** `api_credits` is 3 + 2 and `browser_scan_credits` is 5 + 2. Both include the same two paid credits. The browser’s free attempts cannot fund API work.

### When a request is declined

- `402 insufficient_api_credits` — check the channel, shared limits and existing paid balance. [Purchases are disabled](#stripe-sandbox-billing).
- `429` — a separate [rate limit](#rate-limits-quotas-and-cost-controls) was reached. Follow `Retry-After` even when scans remain available.
- **You lost the response** — see [operation recovery](#operation-status-and-idempotent-recovery) before starting new work. A completed replay with the original API key and idempotency key uses no extra attempt.

## Request lifecycle {#authentication-and-request-lifecycle}

A route request can finish after your client disconnects. Keep the request, its result and the diagnostic ID together so that you can recover the outcome without duplicating work.

### Before sending

1. Create an [API key](#authentication-permissions-and-key-lifecycle) for this integration. Keep it on a trusted server. The [API quick start](#api-quick-start) sets up `QRS_API_KEY` and `QRS_BASE` for the shell examples.
2. Inspect [permissions](#get-key) and [available credits](#get-account). The account read cannot reserve a credit.
3. Validate the fields in the [reference](#endpoint-reference). Save one new idempotency key and the request body together for a metered write. A UUID works for routes, scene scans and image generation.

### At request time

Send `Authorization: Bearer <key>` over HTTPS to `https://ride.qroadscan.com`. Use `Content-Type: application/json` for JSON payloads and `Idempotency-Key` where required. Set a bounded timeout and disable redirects for authenticated requests. Keep secrets out of URLs, client bundles and logs.

### After a response

| Outcome | Next action |
| --- | --- |
| Successful response | Verify the content type. Inspect the result’s own status before rendering it. |
| `needs_context` | Show the explanation and allow the user to review their inputs. A revised request is new work. |
| Error response | Record `X-Request-ID` and the [error code](#errors-request-ids-and-retries). Avoid logging full addresses, images or credentials. |
| Connection lost | Follow [operation recovery](#operation-status-and-idempotent-recovery) with the original key and payload. |

Store owned report IDs to retrieve results later. For a complete implementation, choose one of the [seven route clients](#complete-route-integration-examples).

## API reference {#endpoint-reference}

All requests use `https://ride.qroadscan.com` and a server-side Bearer key. Open an endpoint to see its permission, inputs and responses. Download the [OpenAPI 3.1 specification](/openapi.yaml) or follow the [API quick start](#api-quick-start) to make a first request.

<!-- ENDPOINT_REFERENCE -->

### Common request headers

| Header | When to use | Value |
| --- | --- | --- |
| `Authorization` | Every versioned API request | `Bearer` followed by a space and your server key |
| `Content-Type` | JSON request bodies | `application/json` |
| `Idempotency-Key` | Metered writes | One unique value per operation, reused for the same payload on retry |
| `Accept` | Optional | `application/json` for JSON. Errors may use `application/problem+json`. |

### Response envelopes and pagination

Account and key endpoints return objects directly. Report lists return `data`, `pagination` and `meta`. Send `pagination.next_cursor` unchanged with the [next request](#reports-and-signed-pagination). Images and markers return image bytes. See [response formats](#endpoint-reference-and-response-shapes) for examples.

### API versioning and compatibility

The path prefix stays `/api/v1`. [Capabilities](#get-capabilities) reports the additive API contract version separately. Allow new response fields and handle unrecognized route states as unavailable until you can interpret them safely. The reference above is generated from the same file you download.

## App quick start {#quick-start-in-the-app}

Try a route between two public places, check the pins and preview a turn. You can explore the [delivery demo](/demo/delivery) without an account or follow the steps below in your own workspace.

### Open the planner

[Create an account](/register) or [sign in](/login), then open the [planner](/dashboard). Your remaining browser scans appear beside the planning controls. Select **Quick start** to reopen the guided tour at any time.

You can use the generic road profile. A saved [garage vehicle](#garage-profiles-and-vehicle-types) is optional for this example.

### Place two pins

1. Choose **Route**. Enter `40.7585419, -73.9772075` in **A · Start** and confirm the location.
2. Enter `40.7534788, -73.9808768` in **B · Destination**. Check that both pins are in Midtown Manhattan.
3. Leave **Travel mode** on **Driving** and **Preference** on **Balanced**. Choose **Review** beside **Plan route**.

> **No scan used yet.** Review checks your draft on this device. Select a row to fix a location or another input. You can do this even with zero scans available.

### Choose what to run

| Action | What you get | Browser scans |
| --- | --- | --- |
| **Plan route** | One proposed path for the selected preference | 1 |
| **Compare routes** | Up to four proposals for time, turns, caution and fuel | Up to 4 |
| [Scene scan](/dashboard#scene) → **Scan scene** | An assessment based on your observations at A | 1 |
| [History](/dashboard#reports) | A previously saved result | 0 |

Select **Plan route** once. Each admitted free attempt counts, even if the planner needs more information. See [free usage and limits](#free-access-and-usage-limits).

### Inspect the result

Select a colored section on the map. Read the proposed maneuver, its [caution score](#road-color-and-severity-interpretation) and the evidence behind it. Check the final approach against the actual entrance. If the planner asks for more context, [adjust the draft](#route-needs-context) before trying again.

On a matched route, choose **Guidance** → **Play** to preview it. The blue arrow follows the proposal with GPS off. Preview uses no additional scans. [Learn about GPS and voice](#transparent-map-markers-and-gps-position) before turning on location tracking.

### Return to a report

[History](/dashboard#reports) lists up to 100 saved results from the past 90 days. Filter by type or search by report number or date. **Back to history** returns to the same list. **Edit copy** starts a new draft and keeps the original report unchanged.

If a request was interrupted, check History first. **Check pending scan** reuses the original request identifier. If the server never received the first request, this can start the analysis.

## Scene scanner {#scene-scanner}

Use a scene scan to assess conditions you observed at **one location**. For example, you might have seen rain and roadwork near a station. The scanner works from what you enter. It cannot see the street through your device or verify current conditions.

### Describe the location

1. Open [Scene scan](/dashboard#scene). Set **A** to the observation point using an address, coordinates or a map pin. Use **Use my location** only if you are there.
2. Enter a destination name or address at **B**. A name is enough for a scene. A route needs two confirmed map points.
3. Choose **Vehicle** and **Scan model**. Add at least one observation.

### Record what you know

Use **Quick add** for common conditions. Select a chip again to remove it. Open **More** to choose several conditions together, then **Apply to scene**. Closing the picker discards its pending changes.

<figure class="walkthrough" id="observationDemo">
  <figcaption>
    <strong>Try Quick add</strong>
    <p>Practice describing the station approach. Nothing is sent and no scans are used.</p>
    <div class="demo-choices" role="group" aria-label="Sample observations">
      <button type="button" aria-pressed="false" data-value="Rain"><i data-icon="rain"></i>Rain</button>
      <button type="button" aria-pressed="false" data-value="Heavy"><i data-icon="traffic"></i>Heavy traffic</button>
      <button type="button" aria-pressed="false" data-value="Roadwork"><i data-icon="cone"></i>Roadwork</button>
    </div>
    <dl aria-live="polite" aria-atomic="true">
      <div><dt>Weather</dt><dd>Unknown</dd></div>
      <div><dt>Traffic</dt><dd>Unknown</dd></div>
      <div><dt>Obstacles</dt><dd>Unknown</dd></div>
    </dl>
  </figcaption>
</figure>

| Field | Example for the station | When unsure |
| --- | --- | --- |
| Weather | Rain | Leave blank if you did not observe the weather. |
| Traffic | Stop and go | Keep the field empty if the road was out of sight. |
| Road type | City street | Skip it if you only know the destination. |
| Obstacles | Roadwork beside the east entrance | Describe what you saw. Avoid guessing whether a lane is open. |
| Additional observations | Observed from the station at 08:30 | Include the time and source when relevant. |

Blank conditions remain unknown. **Clear** removes the observations. **Undo clear** restores them until your next observation edit.

### Review and scan

Choose **Review** to check your inputs without using a scan. Select a row to edit it. On narrow screens, use **Map** and **Back** to move between the map and the form.

> **One attempt.** Selecting **Scan scene** sends the location, destination and observations to the selected model. Leave out names, license plates and other personal details.

Read the supplied conditions alongside the explanation in the result. A missing obstacle in an assessment gives no assurance that the road is clear. Open a saved result from [History](/dashboard#reports) to review it again for free.

### Move between scene and route drafts

- **From a route** — select a mapped direction, then **Start a scene at section…**. Its first point becomes A. The route destination stays at B.
- **From a scene** — choose **Plan from this scene**. Confirm a typed destination on the map and check the vehicle and travel mode. Observations, attachments and access notes stay out of the new draft.
- **If you already have a draft** — open the existing one or start fresh. Switching drafts never submits a scan.

Route and Scene scan each keep their own draft in this tab. The second starts with the same locations the first time you switch. **New** starts over and **Undo** restores the last replaced draft. Reloading or leaving the planner clears unsaved drafts, including images.

For a server integration, see [Submit a scene scan](#submit-a-scene-scan).

## Types of results {#what-the-different-outputs-mean}

First check the source of a result. A score can describe a fictional scene, your own observations or one section of a proposed route.

| Result | What it uses | What to check yourself |
| --- | --- | --- |
| [Home simulation](/home) | A fictional road scene and modeled score | Actual conditions at your location. The simulation has no live sensor input. |
| [Scene scan](#scene-scanner) | Your location, vehicle type and observations | How recent and complete your observations are |
| [Route proposal](#car-route-workflow) | Map imagery, selected pins, mapped connections and available forecasts | Signs, closures, legal maneuvers, clearance and entrance access |
| [Garage illustration](#vehicle-illustrations-phf-and-holiday-themes) | The profile’s appearance settings | Actual equipment, dimensions and mechanical condition |
| [Aircraft briefing](#aircraft-briefing-workflow) | Airport observations, forecasts, traffic feeds, modeled winds and supplied assumptions | Separate timestamps, coverage, approved data and operational decisions |

A [route score](#road-color-and-severity-interpretation) is a modeled caution index. A value of 40 does **not** mean a 40% chance of a crash. The app cannot certify that a road is safe or authorize a flight.

## Account and privacy {#account-credits-and-privacy-basics}

Your saved reports, garage profiles, vehicle illustrations and active selection belong to your account. Use [Settings](/settings/user) to manage your profile, keys and sessions.

### What is saved?

| Data | Where to find it | How it is handled |
| --- | --- | --- |
| Unsaved route and scene drafts | The planner tab | Leaving or reloading the planner clears these drafts and their attachments. |
| Completed reports | [History](/dashboard#reports) | Encrypted at rest. History covers the last 90 days. Raw route images stay out of saved reports. |
| Vehicle profiles | [Garage](/settings/user#garage) | Encrypted at rest. Choose which vehicle to use for a journey. |
| Vehicle illustrations | The vehicle card | Private, encrypted images expire after 90 days. Viewing one requires authentication. |

### Choose what to share

A scene request shares the supplied location, destination and observations with the selected model. A route analysis uses map views, endpoint evidence and any context you provide. Providers have their own processing and retention policies. Send only what you need for the task.

Describe a vehicle’s appearance in ordinary terms, such as “olive panels with a black seat.” Leave out VINs, license plates, account credentials and registration documents. Check uploaded site plans for private details before attaching them.

[Voice features](#voice-guidance) have separate data flows. Spoken prompts can work without a microphone. Live conversation shares microphone audio, guidance context and an area forecast while active.

### Keep access separate

Browser sessions use secure, HTTP-only cookies. Tools that run on your server use [API keys](#authentication-permissions-and-key-lifecycle) limited to their permissions and your account. Never put a secret key inside a download link or a public app.

Use [security keys](#browser-sessions-csrf-and-security-keys) to protect browser sign-in. If a developer credential is exposed, revoke it in Settings. Changing the browser password alone does not replace your API keys.

## Set up a vehicle {#garage-profiles-and-vehicle-types}

Save a profile when a vehicle’s size, fuel assumptions or operating mode matters. A generic profile is enough for a first road route. You can keep up to 20 vehicles in your [garage](/settings/user#garage).

### Add and select a vehicle

1. Open **Settings → Your garage → Add vehicle**. Choose a recognizable name and the correct **Vehicle type**.
2. Enter the details you know. Use the units printed beside the fields and verify values against your manual or operator records.
3. Choose **Save vehicle**, then **Use profile** on its card.
4. For driving, open [Route](/dashboard) → **Vehicle & notes** and confirm the selected vehicle. For an aircraft, open [Aircraft briefing](/aircraft).

> **Check the type before saving.** A make or model does not override the selected type. A motorcycle saved as a car can show the wrong marker and load the wrong set of specifications.

### Which details matter?

| Type | Useful inputs | What to review |
| --- | --- | --- |
| Car | Loaded mass, dimensions, US MPG, trailer status and length | Access, parking, clearance and fuel assumptions |
| [Motorcycle](#motorcycle-guidance) | Displacement, loaded mass, US MPG and ABS | Exposure, surfaces and visibility |
| [Truck](#trucks-18-wheelers-and-commercial-loads) | Configuration, loaded dimensions, axle count, mass and trailer geometry | Turn space and independently verified restrictions |
| [Train](#train-and-rail-advisory) | Length, mass, gauge and traction | Advisory checklist and operator rules |
| [Aircraft](#helicopter-and-fixed-wing-profiles) | Category, true airspeed, burn, capacity, units and reserve | Evidence sources and scenario assumptions |

A field can be in range but still wrong. Leave unknown optional values empty. Use manufacturer or operator information for decisions that depend on the real configuration.

### Update or delete a profile

Use **Edit** on a card to correct its details. If another tab changed the profile first, reload it and reconcile your changes. The API returns `409 vehicle_changed` for a stale version.

Appearance changes clear outdated artwork. Updating performance assumptions or the display name does not require regenerating it. Deleting a profile clears its active selection and schedules its private image for cleanup.

For server integrations, see [create and update vehicles](#garage-api) or the [aircraft API example](#aircraft-api-end-to-end-example).

## Vehicle images and map markers {#vehicle-illustrations-phf-and-holiday-themes}

The small icon on the map and the full garage picture serve different purposes. You can use a profile and its map marker without generating any artwork.

### Map markers

The marker is a transparent top-down vector icon based on the selected vehicle type and color. The small **A** identifies a chosen start. Only [GPS tracking](#transparent-map-markers-and-gps-position) shows a device position. The icon’s orientation depends on whether a heading is available.

If a motorcycle shows as a car, choose **Edit**, fix the type, check the specifications and select **Use profile** again. Entering a model such as Z125 alone does not change the type.

### Generate a private illustration

Choose a theme and describe the appearance, then save the profile. Available themes include Original, Winter, Halloween, Autumn, Festive lights and Lunar New Year. Select **Generate image** and verify your identity when prompted. Select the finished picture for a larger view.

> **One existing paid credit** is used once generation begins. Saving, selecting a theme, opening an existing image or using the map marker costs no credit. Free route and scene attempts do not fund image generation.

Generated artwork uses GPT Image 2 and expires after 90 days. It cannot verify mechanical configuration, dimensions or safe installation of decorations.

### When a picture is unavailable

Probabilistic Harm Filtering (PHF) checks the description before generation and the output before delivery. A failed pre-generation check releases the paid reservation. Generation failure, a rejected output or a stale vehicle update after generation starts can still use the credit.

If the description is rejected, revise it to focus on the vehicle. If the service is unavailable, check your [usage](#rate-limits-quotas-and-cost-controls) before trying again. For a private download, use [the authenticated image endpoint](#get-garage-vehicles-vehicle-id-image).

## GPS & voice guidance {#transparent-map-markers-and-gps-position}

Start with a matched route in the [planner](/dashboard) or [History](/dashboard#reports). **Guidance** opens a full-screen preview. Location tracking begins only when you select **Start guidance**.

> **Before you travel** — review the proposed turns and final entrance while stationary. Follow posted signs and actual conditions. Stop somewhere safe before adjusting controls or planning a different route.

### Preview the turns

1. Open **Browse** in the route review. Find a street, a turn or a caution level. Select a section on the strip to inspect its line.
2. Select **Guidance**. Use the arrows to step through turns or select the section number to jump directly to one.
3. Choose **Play** to move the blue arrow or drag the slider to explore. **Follow** zooms in. **Overview** pauses playback and fits the route.

Preview uses no scans or GPS. The percentage measures distance along the route. Playback gives each section a few seconds regardless of travel time. The marker labeled **A** always identifies your selected start.

### Start GPS and read the map

Select **Start guidance** and allow location access. Keep the planner visible in full screen. The device marker shows the latest position and its ring shows reported uncertainty. The icon can rotate if your device reports a heading.

| Display | How to read it |
| --- | --- |
| Maneuver | Distance to the upcoming instruction and the current road. A numbered marker may show the next section. |
| **Then** | Distance **from the next turn** to the one after it. Compact view may hide this line. |
| Journey | Progress along the proposal, remaining distance and the current section’s [caution index](#road-color-and-severity-interpretation). Select the score to read its basis. |
| Arrival estimate | Remaining distance at your current pace. It excludes traffic and future stops. It disappears if speed is unavailable or below 1.5 m/s. |

Dragging the map, inspecting a section or choosing **Overview** pauses automatic centering. Choose **Recenter** to follow your position again. **Stop** ends tracking. **Return to preview** lets you explore without GPS.

### Set up spoken directions {#voice-guidance}

Open **Guidance settings** beside GPS status. Speech is optional. You can hear directions without granting microphone access.

1. Under **Voice settings**, choose **Device voice** for browser speech or **GPT natural voice** for AI-generated audio. Select **Preview voice**.
2. Choose a delivery style. **Advanced** describes the current road, previews closely spaced turns and gives earlier reminders at speed. **Atlas** and **Clear** give shorter cues.
3. Enable **Spoken directions** for automatic prompts. Select **Repeat next step** to hear the latest distance or **Trip status** for remaining distance and time at your current pace.
4. Use **Mute** to silence directions and end an active conversation.

Prompts follow changes in distance and maneuver. Late cloud audio is discarded. When GPT speech fails, supported devices fall back to local speech. To retry GPT, preview the voice or change a voice setting. GPT speech uses separate service limits and consumes no scan credits.

### Ask a question by voice

**Listen only** is the default. To speak, choose **Enable microphone** and then start one of these modes on a supported browser. A saved preference never starts recording on its own.

- **Voice command** listens once per tap. Try “repeat”, “trip status”, “overview”, “risk score”, “weather” or “mute”. Your browser may process audio online.
- **Start live conversation** allows follow-up questions during guidance on a saved route, when available. Audio, proposed steps and progress go to OpenAI. The area forecast uses coordinates rounded to 0.05 degrees with MET Norway. Live mode shares this forecast with the assistant.

Choose **End live conversation** to disconnect or **Disable microphone** to return to listening only. A call also ends after five minutes, when the position becomes unreliable or when you hide or exit the planner. Automatic announcements take priority.

**Section risk** reads the score saved with your route. **Local weather** checks the area forecast. A new forecast does not recalculate that score.

### Display and battery settings

**Guidance settings** also controls miles or kilometers, compact view and **Keep awake**. A device can deny a wake lock to save battery. **Float** opens a separate directions window where supported. Keep the main planner visible. Installing the web app does not enable background GPS.

### When guidance pauses {#gps-troubleshooting}

| Symptom | What to do when stopped |
| --- | --- |
| Location unavailable | Check device location services and the browser’s location permission for this site. You can still use preview on a computer without GPS. |
| Stale GPS or low accuracy | Wait for a fresh, accurate position. After 15 seconds without a usable update, cues pause and estimates clear. |
| Map stopped following | Choose **Recenter**. Dragging the map pauses centering even while GPS is active. |
| Screen locked or app switched | Return to full screen and tap **Resume GPS**. Use **Start guidance** if full screen closed. |
| Off route | Cues pause. Check the actual road and signs. The planner does not invent a new route. |
| No voice | Check **Spoken directions**, device volume and **Preview voice**. Try **Device voice** if cloud audio is unavailable. |

With a recent, accurate fix, **Start a new draft here** stops tracking and uses that point as A. It keeps your destination and travel preferences, leaving out earlier notes and images. Review both pins before choosing **Plan route**. Preparing the draft is free.

### Voice service details

The signed-in browser uses `GET /api/route/voice` for availability and `POST /api/route/voice` for preview or saved-route speech. This browser service requires a session and CSRF protection for writes. It does not accept a developer Bearer key.

GPT speech is limited to 12 requests per minute and 120 per hour per account, with additional service-wide caps. The server accepts fixed previews or text from your own saved route. Audio is delivered as `audio/mpeg` with `Cache-Control: no-store` and stays out of saved reports.

## Plan a route {#car-route-workflow}

A route connects two confirmed pins along mapped roads. Start with the [planner](/dashboard) to check the approach to a destination, compare options or review individual turns. For an assessment of conditions at one point, use the [scene scanner](#scene-scanner).

### Set the start and destination

Choose **Route**. Set **A** for your start and **B** for your destination. Use **Swap** to reverse them.

- **Search** — type an address and choose the best matching result. A street match can be far from the building. Check the marker before continuing.
- **Coordinates** — enter latitude first, then longitude, separated by a comma. For example, `40.7534788, -73.9808768`.
- **Map** — select the pin button next to A or B and tap the map once. Drag a pin to refine it. For precision, move the map under the center target and choose **Set A here** or **Set B here**.
- **Keyboard** — with placement active, use the arrow keys to move the map. Press **Enter** to confirm or **Escape** to cancel.
- **Device location** — **Use my location** sets A after you grant permission. You can place either point manually without GPS.

### Choose a preference and vehicle

Set **Travel mode** to **Driving** or **Walking**. Start with **Balanced**, or choose a preference for estimated time, fewer turns, caution or fuel. In driving mode, open **Vehicle & notes** to choose a [garage profile](#garage-profiles-and-vehicle-types) or use the generic road profile.

Describe a specific constraint, such as “Use the signed east entrance on Market Street.” Check the character counter. The 1,200-character budget includes pin details and image captions.

### Check the entrance {#check-the-entrance}

Use **Layers** to switch between Streets, Night and Satellite. Check that B is on the intended side of the road and close to the entrance. A search result for a building can point to its center. A suite number cannot identify a usable driveway.

<figure class="walkthrough" id="entranceDemo">
  <div class="sample-map">
    <img src="/images/docs-entrance.svg" width="620" height="268" alt="Illustrative station map. The east entrance is beside a road to the right of the building, away from its center." loading="lazy">
    <span class="sample-pin" aria-hidden="true">B</span>
  </div>
  <figcaption>
    <strong>Where would you place B?</strong>
    <div class="demo-choices" role="group" aria-label="Destination on the example map">
      <button type="button" aria-pressed="true">Building center</button>
      <button type="button" aria-pressed="false">East entrance</button>
    </div>
    <div class="demo-notes" aria-live="polite">
      <p>The search result lands on the roof. It tells you which building to look for, but leaves the approach unclear.</p>
      <p>The pin is now beside the east entrance. Confirm that this side is open and accessible to your vehicle before traveling.</p>
    </div>
  </figcaption>
</figure>

Open **Entrances & images** to inspect either pin. **Preview map atlas** shows the automatic views without spending a scan. If details are missing, attach up to two map captures or PNG/JPEG files of up to 10 MB each. A labeled site plan can clarify which gate you mean.

| Control | When to use it |
| --- | --- |
| Thumbnail | Zoom in or remove a view. **Undo removal** restores the last removal until another attachment change. |
| **Show on map** | Return to a captured map view while keeping the current pins. |
| **Check pins** | A pin moved after capture. Check each view and replace any outdated image. |

> **Check access independently.** Satellite imagery may be old. A mapped line cannot verify a turn restriction, private gate, clearance, closure or right of way.

### Review and compare

Select **Review** to check for unresolved addresses, overlapping pins, missing details and notes over the limit. Select a row to edit it. Review runs locally without a scan or a location request.

- **Plan route** requests one proposal using your selected preference.
- **Compare routes** requests up to four proposals for time, turns, modeled caution and fuel. Different preferences can return the same path. Each admitted attempt counts toward your [allowance](#free-access-and-usage-limits).

The planner combines street and satellite views, corridor images and available weather with mapped road shapes. A solid line indicates a supported connection in the imported map. The final street sequence can differ from an initial model suggestion.

### Read the proposed turns

Select a colored section or use **Browse** to find a direction. Check the instruction and supporting evidence alongside the [modeled caution score](#road-color-and-severity-interpretation). Clicks near the line select sections. To move a pin, start pin placement explicitly.

On a matched proposal, choose [Guidance → Play](#transparent-map-markers-and-gps-position) to preview the route without tracking your position. Your new route also appears in [History](/dashboard#reports) once saved.

### If more context is needed {#route-needs-context}

A `needs_context` result means the planner could not support a connected proposal. It saves no completed route report. Read the explanation and the usage message beside the planning controls.

| Problem | Next step |
| --- | --- |
| Endpoint too far from a mapped road | Check the public approach. A point over 150 m from a supported endpoint can prevent alignment. |
| No directed connection, detour or road mismatch | Review one-way roads, barriers and any named road in your notes. Move a pin only if that reflects your intended journey. |
| Area too large or more than 60 sections | Try a shorter journey. Verify each part separately. |
| Map service unavailable or timed out | Wait for coverage to recover. A tile download may retry once automatically without an extra scan. |

An admitted free attempt still counts. Paid work uses a credit once billable processing has started. Keep the operation ID and any `alignment_failure.code` for support. A **new** request spends another attempt.

## Reading route scores {#road-color-and-severity-interpretation}

Each colored section has a modeled caution index from **0 to 100**. Higher values indicate more reason to review that section. A score is neither a crash probability nor a guarantee of safe passage.

### Try a sample route {#sample-route}

Select a section to see how distance and missing data affect the summary. These values are fictional. This example stays on your device and uses no scans.

<div class="score-demo" id="scoreDemo">
  <div class="score-title"><strong>Example journey</strong><span>1 km · 4 sections</span></div>
  <div class="score-strip" role="group" aria-label="Inspect a section">
    <button type="button" data-score="20" data-distance="400" aria-pressed="true" aria-label="Section 1, 400 meters, lower caution, 20"><span>20</span><small>400 m</small></button>
    <button type="button" data-score="60" data-distance="200" aria-pressed="false" aria-label="Section 2, 200 meters, moderate caution, 60"><span>60</span><small>200 m</small></button>
    <button type="button" data-score="80" data-distance="200" aria-pressed="false" aria-label="Section 3, 200 meters, elevated caution, 80"><span>80</span><small>200 m</small></button>
    <button type="button" data-score="" data-distance="200" aria-pressed="false" aria-label="Section 4, 200 meters, score unknown"><span>—</span><small>200 m</small></button>
  </div>
  <div class="score-detail" aria-live="polite" aria-atomic="true">
    <p><strong>1 · Lower (0–39)</strong> A straight approach with few mapped bends. This stretch contributes half of the scored distance.</p>
    <p><strong>2 · Moderate (40–74)</strong> A bend near a crossing. Review visibility and the proposed maneuver.</p>
    <p><strong>3 · Elevated (75–100)</strong> A sharp turn with limited context. This is the highest score along this journey.</p>
    <p><strong>4 · Unknown (gray)</strong> This section has no valid score. Its length counts toward the journey but is excluded from the average.</p>
  </div>
  <div class="score-summary"><span>Average <strong>45</strong></span><span>Peak <strong>80</strong></span><span>Coverage <strong>80%</strong></span></div>
</div>

The average weights each score by its distance. Here, `(20 × 400 + 60 × 200 + 80 × 200) ÷ 800 = 45`. Only 800 of 1,000 meters have scores. Replacing the missing value with zero would misleadingly lower the average to 36.

### Check the source of a score

Select a section to read its rationale and `score_basis`. A number can appear even when an observation is missing.

| Basis | Evidence used |
| --- | --- |
| `weather_estimate` | An area forecast for the relevant time. Actual lane grip can differ. |
| `map_context` | Mapped features, the maneuver and available vehicle information. |
| `illustrative_baseline` | A model estimate when observations are sparse. Check the stated gaps. |

New approved sections carry an index. Older or unsupported sections can have an unknown score. In the [API summary](#what-the-response-provides), show `scored_distance_fraction` alongside `distance_weighted_score`. The field `illustrative_baseline_distance_fraction` describes how much of the route uses illustrative estimates.

### How the section index is calculated

In `section-components-v2` the model assigns five component values. QRoadScan rounds their weighted sum to produce `risk_score`. These weights describe a modeling choice. They have no calibration against accident rates.

| Component | Weight | What the model considers |
| --- | --- | --- |
| Geometry | 25% | Bends and bending per kilometer |
| Maneuver | 25% | Heading change and connection complexity |
| Weather | 20% | Forecasts or an explicitly illustrative assumption |
| Vehicle | 20% | Demands on the selected vehicle given available specifications |
| Uncertainty | 10% | Missing or ambiguous evidence |

### Labels and older reports

Road shape and street labels come from separate map features. A nearby aligned label can supply a name marked `DERIVED_FROM_MAPPED_LABEL`. Where the name is ambiguous, you may see a road class instead. Saved reports keep their original labels and scoring version.

The optional simulation layer changes the appearance of the ribbon. Turning it on or off leaves the route, weather and caution values unchanged. A simulation receipt describes its visual state and provides no evidence of road conditions.

## Motorcycle guidance

Save the vehicle as **Motorcycle** in [Your garage](/settings/user#garage). The route review can then consider exposure to wind, precipitation, temperature and surface uncertainty.

### Check the profile

Use the loaded mass and engine displacement you can verify. Set **ABS fitted** to Yes or No only if known. Leaving the selector blank omits `specs.abs` from the profile. Selecting No saves `false`.

If a Kawasaki Z125 appears under the wrong vehicle type, the garage may offer a correction. Confirm the appropriate type and review the specifications before saving.

### Read a proposal

Inspect the proposed turns and entrances in the [route planner](#car-route-workflow). Read the [score basis](#check-the-source-of-a-score) to distinguish forecast data from an illustrative assumption. Consider whether small obstacles, sight lines or surface changes could be absent from the imagery.

A forecast for the area cannot establish grip in a particular bend. ABS status and model details do not establish braking distance. QRoadScan does not recommend speed, lean angle or braking inputs.

## Trucks and commercial loads {#trucks-18-wheelers-and-commercial-loads}

Choose **Truck / 18-wheeler** for heavy road vehicles. The [truck dispatch demo](/demo/truck) shows how to review a turn and identify missing restriction data without running a live analysis.

### Set the configuration

Select **rigid** for a rigid truck or **articulated** for a tractor and trailer. “18-wheeler” is a label. The garage cannot infer a vehicle’s actual dimensions or axle count from it.

- **Size** — use the overall loaded height and width. `length_m` covers the full combination. Enter trailer length separately.
- **Weight** — use loaded gross mass and total combination axles. A tractor’s empty mass will understate a loaded combination.
- **Turn geometry** — enter verified wheelbase, kingpin-to-axle distance, fifth-wheel offset and turning scenario radius when known. See [turn review](#articulated-truck-turn-review).
- **Hazardous materials** — set the flag when known. It cannot encode a full manifest, regulated class, tunnel category or permit.

For a car towing a trailer, use the **Car** profile with towing and trailer length instead.

### Review the proposed approach

Inspect turns, access points and unknowns in the result. Check bridge and overhead clearances, axle limits, seasonal restrictions, hazmat rules and site access independently. Shadows and perspective in satellite views can obscure obstacles. A connected road line cannot establish a swept path or certify clearance.

### Example vehicle profile

This [garage request](#post-garage-vehicles) illustrates the fields of a fictional combination. Use your operator’s verified values for an actual vehicle.

```json
{
  "name": "Example combination",
  "kind": "truck",
  "specs": {
    "configuration": "articulated",
    "height_m": 4.0,
    "width_m": 2.5,
    "length_m": 22,
    "trailer_length_m": 16,
    "mass_kg": 35000,
    "axles": 5,
    "hazmat": false
  }
}
```

[Vehicle guidance](#post-garage-vehicles-vehicle-id-guidance) returns a `navigation_profile` with the profile label, supplied specifications, missing fields and vehicle-specific checks.

## Rail advisory {#train-and-rail-advisory}

Select **Train** in the [garage](/settings/user#garage) to organize a rail vehicle or consist. Enter length, mass, rail gauge and traction type if known. Open the mode-specific checklist to review the information you supplied.

Compare the assumptions with operator records for loading gauge, axle load, track compatibility, electrical supply and overhead clearance. Diesel, electric, steam and hybrid traction each have their own operating requirements.

> **Rail mode is advisory.** It supplies no movement authority, route setting, braking curve or turn-by-turn road guidance. Use authorized dispatch instructions, signals and railway procedures.

## Prepare an aircraft briefing {#aircraft-briefing-workflow}

Use [Aircraft briefing](/aircraft) to compare weather, reported traffic and fuel assumptions for a scenario. Explore the [aircraft demo](/demo/aircraft) for a fictional example, including missing data.

> **For planning review only.** QRoadScan provides no ATC clearance, certified navigation, traffic separation, collision avoidance or flight authorization. Use approved sources, procedures and qualified judgment for operational decisions.

### Set up the corridor

1. [Save an aircraft](#helicopter-and-fixed-wing-profiles) and select it under **Garage aircraft**.
2. Enter departure and arrival ICAO station codes. Enter the start and destination coordinates separately. Confirm both pairs manually. The app checks code syntax without verifying the station against your coordinates.
3. Enter **Scenario altitude (ft)** and **Usable fuel** in the unit saved with the aircraft. The line between the two points represents a direct corridor for comparison.
4. Choose **Refresh weather & traffic**. Check the time and availability of each source before reading the summary.

### Read each panel independently

| Panel | Check first |
| --- | --- |
| [METAR & TAF](#airport-weather-metar-and-taf) | Station identity, observation time, issue time and forecast validity |
| [Winds aloft](#winds-aloft-jet-stream-context-and-units) | Pressure level, forecast time and coverage at start, midpoint and destination |
| [Reported traffic](#opensky-traffic-coverage-and-failures) | Limited area around the start point and age of each position |
| [Fuel & wind scenario](#fuel-and-wind-scenario-arithmetic) | Declared units, missing inputs and excluded phases of flight |

For example, a recent METAR can appear beside an unavailable traffic feed. Keep both statuses visible. Missing traffic says nothing about whether the airspace is clear.

### Refresh or request a review

**Start 2-min monitor** repeats the refresh at two-minute intervals. It stops when you change the inputs, hide the page or choose **Stop**. Each refresh counts toward the [evidence budget](#rate-limits-quotas-and-cost-controls).

**AI briefing review** refreshes the evidence and summarizes assumptions, gaps and questions to verify. It has a separate daily limit. To build a server integration, use the [aircraft API example](#aircraft-api-end-to-end-example).

## Helicopter and fixed-wing profiles

Both remain `kind: aircraft` in the API. Choose `specs.airframe` as `fixed_wing` or `helicopter`; existing aircraft without this field remain unspecified. The garage uses “Airplane / helicopter” as the vehicle-type label and shows the category selector with aircraft specifications. A helicopter profile uses a distinct transparent rotorcraft map icon. Changing the aircraft category invalidates an existing generated portrait so a previous airplane illustration is not reused as the new helicopter illustration.

```json
{
  "name": "Example helicopter",
  "kind": "aircraft",
  "specs": {
    "airframe": "helicopter",
    "rotor_diameter_m": 10,
    "true_airspeed_kt": 100,
    "fuel_burn_per_hour": 15,
    "fuel_capacity": 60,
    "fuel_unit": "gal",
    "reserve_minutes": 30
  }
}
```

This is an illustrative scenario, not a real aircraft's performance data. Helicopter briefing prompts focus on rotor/wire/obstacle evidence, landing-site permission and dimensions, density altitude, IGE/OGE hover performance, gusts and terrain winds. Rotor diameter alone cannot establish landing-site suitability. Satellite imagery cannot authorize a landing or show every wire. The existing fuel calculation remains a direct-corridor cruise scenario: it excludes hovering, rotor start, ground running, reconnaissance and landing maneuvers, and the interface reports that limitation explicitly.

Fixed-wing prompts instead focus on runway/performance, crosswind and alternate questions. In either category, use appropriate nearby weather-station codes separately from the actual endpoint coordinates, and confirm their relevance. Traffic remains a limited-area OpenSky snapshot. This update does not add ATC commands, hover navigation, aircraft control or certified aviation routing.

## Read METAR and TAF {#airport-weather-metar-and-taf}

The [aircraft briefing](/aircraft) requests reports from the NOAA Aviation Weather Center. Each product has its own timestamp. Read the product name, station and time together.

| Product | What it describes | Time to check |
| --- | --- | --- |
| METAR | An observation at an airport or reporting station | Observation time |
| TAF | A terminal forecast for the station | Issue time and validity interval |

### Check the station and time

1. Match each station identifier to the intended departure or arrival. A nearby station may be some distance from your actual coordinates.
2. Read the raw report and the time shown by the app. A present but stale report cannot establish current conditions.
3. Keep missing products explicit. An arrival TAF cannot fill the gap left by a missing departure METAR.

Weather at the station can differ from conditions along the corridor. The briefing does not replace an official weather package, NOTAMs, approved charts, terrain and airspace checks, or icing, turbulence and convective weather analysis.

## Winds aloft and units {#winds-aloft-jet-stream-context-and-units}

QRoadScan requests Open-Meteo forecast winds at the start, midpoint and destination. The app selects a pressure level near the scenario altitude and shows the forecast time.

### Read the levels

Pressure levels represent a modeled slice of the atmosphere. Their height varies with conditions and elevation. A sample near your scenario altitude cannot verify the wind at an exact height above terrain.

The separate **250 hPa** sample gives upper-air context. It cannot identify the full jet axis, forecast turbulence at a particular location or select an operating altitude. The three corridor samples do not describe every point in between.

### Keep units consistent

| Quantity | Unit or convention |
| --- | --- |
| Scenario altitude | Feet |
| True airspeed (TAS), wind and modeled groundspeed | Knots |
| Wind direction | Direction the wind comes **from** |
| Geographic distance | Nautical miles |
| Time | Hours or minutes as labeled |

A direction of 270° describes wind **from** the west. Wind components are calculated relative to each leg of the [fuel and wind scenario](#fuel-and-wind-scenario-arithmetic).

## Fuel and wind scenarios {#fuel-and-wind-scenario-arithmetic}

The briefing estimates a constant-speed cruise scenario from your saved assumptions. The calculation is independent of any AI commentary. A favorable result cannot determine whether a flight is feasible.

### How the calculation works

The direct corridor has two legs split at the midpoint. For each leg the app uses the neighboring wind samples and true airspeed to estimate groundspeed. It divides distance by groundspeed and adds the two leg times.

| Result | Calculation |
| --- | --- |
| Trip fuel | Cruise burn per hour × modeled hours |
| Remaining fuel | Usable fuel entered for this scenario − trip fuel |
| Scenario reserve | Cruise burn per hour × reserve minutes ÷ 60 |
| Reserve margin | Remaining fuel − scenario reserve |

For a fictional example with 2 modeled hours, 10 units per hour, 35 usable units and a 30-minute reserve, trip fuel is 20, remaining fuel is 15 and the scenario reserve is 5. The resulting margin is 10 units. These numbers demonstrate the arithmetic only.

### Why fields can be blank

Check your [aircraft profile](#helicopter-and-fixed-wing-profiles) for TAS, burn, capacity, fuel unit and reserve. Usable fuel must be within capacity. Use one unit throughout, either gallons (`gal`), liters (`l`) or kilograms (`kg`). Changing the label cannot convert a volume to mass.

Missing wind samples, an unsuitable wind calculation or a corridor shorter than one nautical mile can prevent a time estimate. Time may be present even if fuel inputs are incomplete. For an API client, check `fuel_complete` before displaying a fuel margin.

### What the scenario leaves out

The calculation excludes taxi, takeoff, climb, descent, approach, alternates, holding, terrain and airspace detours, performance changes and other operational allowances. Helicopter scenarios also exclude hover, rotor start, ground running, site reconnaissance and landing maneuvers. The entered reserve is a scenario assumption and carries no regulatory approval.

## OpenSky traffic coverage {#opensky-traffic-coverage-and-failures}

**An empty map does not mean clear airspace.** The OpenSky Network supplies crowdsourced reports for a limited area around the start point. The feed can miss aircraft or be delayed, even when it is available.

### Check the coverage

The query uses a rounded start position and a box extending up to 1° in latitude and 1.5° in longitude on each side. It can show up to 100 filtered positions. Check whether the area you care about is inside the reported bounds.

The table can include a callsign, ICAO24 identifier, position age, groundspeed, track and altitude. A marker matching a stored identifier is insufficient to confirm your physical position. Barometric and geometric altitude use different references.

### Read the provider status

- **Available, with reports** — check the source snapshot time and individual position ages. Old and invalid positions are filtered.
- **Available, no reports** — no supported positions appeared in this response. Receiver coverage and upstream filters still apply.
- **Unavailable** — the source may be stale, unreachable or at its quota. Weather may still load independently. Refresh within the [service limits](#rate-limits-quotas-and-cost-controls).

When building an [aircraft integration](#aircraft-api-end-to-end-example), display `status`, the source timestamp, coverage text and failure reason. Remove stale positions. Never substitute invented traffic during an outage.

## Weather radar and maps {#rainviewer-controls-and-basemap-troubleshooting}

Open **Layers** in the [planner](/dashboard) to switch between Streets, Night and Satellite. RainViewer adds recent precipitation imagery over the map. On phones and with browser data saving, radar starts off.

### Review recent precipitation

1. Enable **RainViewer radar** and wait for the frame time.
2. Choose **Play** to cycle through recent frames. **Stop** holds the current one. Moving the frame slider also stops playback.
3. Try **Regional view** to see a wider area. Return to the route and check the selected frame time again.

A transparent tile can mean no detected precipitation or missing coverage. The imagery cannot establish grip on a lane, aviation icing, turbulence or safe travel conditions. Changing a radar frame leaves your [saved route score](#road-color-and-severity-interpretation) unchanged.

### When the map is blank

| What you see | What to check |
| --- | --- |
| Streets loaded but no radar | Enable radar, check its status and frame time, then try a wider view. Coverage can vary by region. |
| Radar loads but streets are missing | Change the basemap. The underlying tiles use a separate provider. |
| A tile says “403 Access blocked” | Save any inputs you need before refreshing. A provider or network may be blocking tiles. If it persists, report which layer and region failed. |
| Aircraft traffic is missing | Check [OpenSky coverage](#opensky-traffic-coverage-and-failures). RainViewer and aircraft positions come from different services. |

For map integrations, retain provider attribution and follow each tile service’s usage policy. OpenStreetMap requires an appropriate application referrer.

## API keys and permissions {#authentication-permissions-and-key-lifecycle}

Use a different QRoadScan key for each integration and environment. If you only use the browser planner, you do not need an API key. Browser [security keys](#browser-sessions-csrf-and-security-keys) are for signing in.

### Choose the right preset

Open [Settings → API access](/settings/user#apiAccess). Name the key, set its lifetime and choose a preset. Select **Create API key** and verify your identity if prompted. Copy the secret once into your server’s secret store.

| Preset | Useful for |
| --- | --- |
| Read-only | Account and report reads, garage and image reads, aircraft evidence and operation status |
| Road planner | The read permissions for account, scans, garage, aircraft evidence and operations, plus scene scans and route work |
| Full user API | All user-level permissions below, including garage changes, illustrations and aircraft AI review |

No preset grants administrative rights, browser password changes or security-key management.

### Check the required scope

Send the key as a Bearer token on every request. A valid key can always read [its own metadata](#get-key) and [capabilities](#get-capabilities). Compare `scopes` with the permission beside the endpoint.

| Scope | Allows |
| --- | --- |
| `account:read` | [Read the balance](#get-account), plan and status |
| `scans:read` | [List reports](#get-reports) and read saved scenes or routes |
| `scans:write` | [Submit a scene scan](#post-scans) |
| `routes:write` | Find addresses, preview map imagery and [create routes](#post-routes) |
| `garage:read` | Read profiles, download map markers and request vehicle guidance |
| `garage:write` | [Create](#post-garage-vehicles), replace, delete or activate a vehicle |
| `images:read` | [Download a private illustration](#get-garage-vehicles-vehicle-id-image) |
| `images:write` | Request [image generation](#post-garage-vehicles-vehicle-id-image) |
| `aviation:read` | Read aviation configuration and [request snapshots](#post-aviation-snapshot) |
| `aviation:review` | Request an [AI briefing review](#post-aviation-briefing) |
| `operations:read` | [Inspect operation status](#get-operations-operation-id) and resource links |

### Rotate or revoke a key

For a planned rotation, finish or record pending operations first. Create the replacement, test [GET /api/v1/key](#get-key) from your server and update the integration. Revoke the old key in **API access**. A password change does not revoke all developer credentials.

If you suspect exposure, revoke the affected key immediately. Issue a new one and remove the exposed value from logs or bundles. Check the [recovery guide](#operation-status-and-idempotent-recovery) before resending any metered work with a different key.

### Why authentication fails

- **401** — check for a missing, malformed, expired or revoked token. A browser cookie cannot authenticate a versioned request.
- **403 insufficient_scope** — the server recognized the credential but needs another permission. Check `required_scope`. Existing keys can have different permissions from today’s presets.

## Response formats {#endpoint-reference-and-response-shapes}

Read the HTTP status and `Content-Type` before parsing a body. The [API reference](#endpoint-reference) lists each operation’s permission, inputs and documented response codes. A key can only retrieve resources belonging to its own account.

### Single resources

[Key metadata](#get-key), [account balance](#get-account) and [one vehicle](#get-garage-vehicles-vehicle-id) return JSON objects directly. Read the fields at the top level. For example, this abbreviated key response shows a client with permission to read account information.

```json
{
  "id": "example-key-id",
  "scopes": ["account:read"],
  "expires_at": null
}
```

### Lists and cursors

[Garage vehicles](#get-garage-vehicles) returns `vehicles` and `active_vehicle_id`. The [reports collection](#get-reports) uses `data`, `pagination` and `meta`. Here is an illustrative last page.

```json
{
  "data": [
    {"report_id": 42, "operation_kind": "route", "created_at": 1767225600, "url": "/api/v1/reports/42"}
  ],
  "pagination": {"limit": 20, "has_more": false, "next_cursor": null},
  "meta": {"request_id": "6d964d72-fb8f-4aec-b518-d7fb10804032"}
}
```

When `has_more` is true, send the returned `next_cursor` unchanged. See [pagination examples](#reports-and-signed-pagination).

### Successful requests with incomplete results

- [Route creation](#post-routes) can return `needs_context`. Check `status` before rendering `route_geojson` or showing directions.
- An [aircraft snapshot](#post-aviation-snapshot) can include current weather and an unavailable traffic source. Display the timestamp and status of each source separately.
- A [pending operation](#get-operations-operation-id) can have `resource: null`. Wait for the suggested interval and check its state.

### Images and errors

[Map markers](#get-garage-vehicles-vehicle-id-marker) return SVG. [Illustrations](#get-garage-vehicles-vehicle-id-image) return private PNGs. Check success before writing bytes to disk. If the request fails, read the [problem response](#errors-request-ids-and-retries) and retain the request ID for support.

## Create and update vehicles through the API

Use [garage profiles](#garage-profiles-and-vehicle-types) for reusable specifications. The [garage API](#api-vehicles-and-images) lets you list, add, activate, edit and remove your own profiles.

### Create a profile {#garage-api}

Use a Full user API key or another key with `garage:write` for the write examples in this section. A Read-only key is intentionally denied. The following request creates an illustrative car profile. Replace the example values with your own verified information. `name` and `kind` are required; optional text fields can be omitted. Unsupported specification fields for the chosen kind are rejected instead of silently stored.

```bash
cat > vehicle.json <<'JSON'
{
  "name": "City car",
  "kind": "car",
  "make": "Example",
  "model": "Compact",
  "year": 2025,
  "color": "blue",
  "theme": "none",
  "appearance_notes": "Plain body panels and black wheels",
  "specs": {"mass_kg": 1300}
}
JSON

curl --fail-with-body --silent --show-error \
  "$QRS_BASE/api/v1/garage/vehicles" \
  -X POST \
  -H "Authorization: Bearer $QRS_API_KEY" \
  -H 'Content-Type: application/json' \
  --data-binary @vehicle.json
```

Save the returned `id` and `version` in your own application. The UUID is not a secret credential, but it still identifies a private resource. An integration must not infer authorization from knowing that ID; it should always use the correct account’s key.

For a motorcycle, use `kind: motorcycle` and the motorcycle fields. Do not label a motorcycle as a car merely because a car was the first option in an older form.

```json
{
  "name": "Small motorcycle",
  "kind": "motorcycle",
  "make": "Kawasaki",
  "model": "Z125 Pro",
  "year": 2025,
  "color": "olive camouflage",
  "theme": "none",
  "specs": {"engine_cc": 125}
}
```

For a truck or rail vehicle, keep operating quantities explicit. The following snippets are examples of request shape, not validated operating data:

```json
{
  "name": "Illustrative articulated truck",
  "kind": "truck",
  "specs": {
    "height_m": 4.0,
    "width_m": 2.6,
    "length_m": 22,
    "mass_kg": 36000,
    "axles": 5,
    "hazmat": false
  }
}
```

```json
{
  "name": "Illustrative rail consist",
  "kind": "train",
  "specs": {
    "length_m": 500,
    "mass_kg": 200000,
    "rail_gauge_mm": 1435,
    "traction": "diesel"
  }
}
```

To update a vehicle, fetch the latest object, construct a replacement containing supported profile fields, and include the current `version`. Do not send server-generated fields such as `id`, `image_url`, or timestamps back as if they were editable profile properties. The server rejects unknown fields.

```bash
export VEHICLE_ID='YOUR_VEHICLE_UUID'

curl --fail-with-body --silent --show-error \
  "$QRS_BASE/api/v1/garage/vehicles/$VEHICLE_ID" \
  -H "Authorization: Bearer $QRS_API_KEY"

# Put the editable fields and current version in vehicle-update.json.
curl --fail-with-body --silent --show-error \
  "$QRS_BASE/api/v1/garage/vehicles/$VEHICLE_ID" \
  -X PUT \
  -H "Authorization: Bearer $QRS_API_KEY" \
  -H 'Content-Type: application/json' \
  --data-binary @vehicle-update.json
```

A holiday change is an ordinary versioned profile replacement. It does not automatically spend an image credit. The current PNG endpoint refers to the profile’s current illustration, not an immutable historical art archive. Deleting a vehicle or changing its appearance can make a previously observed image link unavailable.

## Activate a vehicle, retrieve a marker, and request advice

Active selection helps the browser choose a profile when opening the road workspace. It does not teleport a GPS position, start monitoring, generate an image, or authorize a route. A profile must belong to the same account as the key.

```bash
curl --fail-with-body --silent --show-error \
  "$QRS_BASE/api/v1/garage/active" \
  -X PUT \
  -H "Authorization: Bearer $QRS_API_KEY" \
  -H 'Content-Type: application/json' \
  --data "{\"vehicle_id\":\"$VEHICLE_ID\"}"
```

Send `{"vehicle_id":null}` to clear the active selection. A deleted profile cannot be activated by retaining its UUID. The server checks current ownership and deletion state before changing the preference.

The marker endpoint returns a small, transparent vector illustration without a model call or image credit. Store or serve it only according to your own authenticated account policy; the production endpoint remains private.

```bash
curl --fail-with-body --silent --show-error \
  "$QRS_BASE/api/v1/garage/vehicles/$VEHICLE_ID/marker" \
  -H "Authorization: Bearer $QRS_API_KEY" \
  --output vehicle-marker.svg
```

For a mode-specific advisory checklist, submit an empty JSON object or a supported optional location. The location is used for a coarse area-weather estimate when available. A train advisory does not become movement authority because a weather estimate was returned.

```bash
curl --fail-with-body --silent --show-error \
  "$QRS_BASE/api/v1/garage/vehicles/$VEHICLE_ID/guidance" \
  -X POST \
  -H "Authorization: Bearer $QRS_API_KEY" \
  -H 'Content-Type: application/json' \
  --data '{"location":{"latitude":34.85,"longitude":-82.60}}'
```

## Generate and retrieve a private vehicle illustration

Image generation requires `images:write`, an owned vehicle, an existing credit, and an idempotency key. The body is the empty object `{}`. The application constructs the image description from the saved profile; a request cannot replace the server’s prompt, choose arbitrary provider URLs, disable PHF, or supply a different provider credential.

```bash
export IMAGE_IDEMPOTENCY_KEY="$(python3 -c 'import uuid; print(uuid.uuid4())')"

curl --fail-with-body --silent --show-error \
  "$QRS_BASE/api/v1/garage/vehicles/$VEHICLE_ID/image" \
  -X POST \
  -H "Authorization: Bearer $QRS_API_KEY" \
  -H 'Content-Type: application/json' \
  -H "Idempotency-Key: $IMAGE_IDEMPOTENCY_KEY" \
  --data '{}'
```

Keep the same key if your client loses the response and needs to retry that same logical generation. A completed replay should not invoke the provider or debit another credit. Generate a new key only for a genuinely new request, such as a new illustration after editing the theme. Do not turn a failed attempt into a retry loop that manufactures fresh keys to evade limits.

A successful JSON response identifies the operation, vehicle, model, PHF results, and credit use. The server-side download endpoint requires `images:read`:

```bash
curl --fail-with-body --silent --show-error \
  "$QRS_BASE/api/v1/garage/vehicles/$VEHICLE_ID/image" \
  -H "Authorization: Bearer $QRS_API_KEY" \
  --output vehicle.png
```

Check `Content-Type: image/png` if your client handles multiple response types. A JSON error must not be saved as if it were a PNG and subsequently treated as a corrupted image. A missing or expired illustration returns a resource error; it should not cause your UI to show another user’s cached picture as a fallback.

A browser user performs the same generation through the signed-in settings flow with recent identity verification and CSRF. API keys authenticate explicitly instead; they do not submit the browser’s password or a CSRF cookie with every call. Protect an image-generation key because its permission can spend the owning account’s available image credits within the published limits.

## Submit a scene scan

A scene scan accepts observations, coordinates, model selection, and language. It is not the visual map-atlas workflow. The application supports the configured OpenAI scene model and local Llama service when available. Unsupported provider/model selections are rejected before charging. English is the supported scan language for this deployment.

```bash
cat > scene.json <<'JSON'
{
  "latitude": 40.758,
  "longitude": -73.9855,
  "vehicle_type": "car",
  "destination": "Selected public destination",
  "model": "openai",
  "language": "en",
  "weather": "Light rain reported by the user",
  "traffic": "Slow traffic reported by the user",
  "road_type": "Urban street",
  "obstacles": "None reported; not independently verified",
  "sensor_notes": "Illustrative input, not a live sensor feed"
}
JSON

export SCAN_IDEMPOTENCY_KEY="$(python3 -c 'import uuid; print(uuid.uuid4())')"
curl --fail-with-body --silent --show-error \
  "$QRS_BASE/api/v1/scans" \
  -X POST \
  -H "Authorization: Bearer $QRS_API_KEY" \
  -H 'Content-Type: application/json' \
  -H "Idempotency-Key: $SCAN_IDEMPOTENCY_KEY" \
  --data-binary @scene.json
```

The response includes the modeled classification, observations, provider provenance, report identifier, and operation identifier for a newly completed operation. Preserve the observations and limitations beside the result in your own interface. A `High` classification should not be relabeled as a measured chance of a crash, and a `Low` classification should not be presented as clearance to drive.

Local Llama container inference is disabled in this deployment to prevent container compute charges. New scene scans default to OpenAI; explicit `llama_local` requests return unavailable before charging. Other deployments must explicitly enable local inference before advertising it. Provider availability and latency vary. A pre-inference rejection can refund, while a failure after inference starts consumes the reservation. A client timeout can still leave work running. Use operation status when you have an operation ID, or retry the same logical request with the same idempotency key rather than creating duplicate paid work.

## Visual road-route API

The visual-route endpoints are intended for clients that can provide an actual, correctly georeferenced map capture. They are not a text-only shortcut around missing map evidence. Use `routes:write`, supply owned vehicle IDs when needed, and preserve the map bounds and image dimensions associated with the pixels you captured.

### Find an endpoint

```bash
curl --fail-with-body --silent --show-error \
  "$QRS_BASE/api/v1/route/geocode" \
  -X POST \
  -H "Authorization: Bearer $QRS_API_KEY" \
  -H 'Content-Type: application/json' \
  --data '{"query":"Easley City Hall, Easley SC"}'
```

The result is a list of candidates with coordinates, labels, source, precision, and an accuracy description. A street-only match is not a resolved house entrance. A Census match can be interpolated. Unit removal means an apartment or suite suffix was removed for address lookup, not that the unit was found inside a complex. Your client should show the precision label and ask the user to confirm the actual endpoint.

### Preview the automatic atlas

```bash
cat > atlas.json <<'JSON'
{
  "start": {"latitude":34.8298,"longitude":-82.6015},
  "destination": {"latitude":34.8526,"longitude":-82.3940},
  "mode": "driving"
}
JSON

curl --fail-with-body --silent --show-error \
  "$QRS_BASE/api/v1/route/atlas" \
  -X POST \
  -H "Authorization: Bearer $QRS_API_KEY" \
  -H 'Content-Type: application/json' \
  --data-binary @atlas.json
```

The atlas response contains role/bounds/dimension metadata and warnings, not a completed route and not the raw image bytes. It does not charge a route-model scan credit, but it is still quota-limited and uses upstream mapping services. Do not call it in a tight loop to harvest imagery or bypass a provider’s use restrictions.

### Submit an analysis with a real capture

The request below illustrates the shape. Replace the placeholder with a real PNG or JPEG data URI and use bounds/dimensions that match that exact capture. The server validates media signatures and dimensions, requires both endpoints inside the capture, bounds image sizes and context-image count, and rejects unsupported fields. Do not use a garage illustration as a map capture.

```json
{
  "start": {"latitude":34.8298,"longitude":-82.6015},
  "destination": {"latitude":34.8526,"longitude":-82.3940},
  "mode": "driving",
  "vehicle_id": "YOUR_OWNED_ROAD_VEHICLE_UUID",
  "notes": "Review the visible main-road corridor; verify legal turns separately.",
  "map": {
    "image": "data:image/jpeg;base64,REPLACE_WITH_REAL_IMAGE_BYTES",
    "width": 1000,
    "height": 750,
    "bounds": {"north":35.0,"south":34.7,"east":-82.2,"west":-82.8}
  },
  "context_images": []
}
```

```bash
export ROUTE_IDEMPOTENCY_KEY="$(python3 -c 'import uuid; print(uuid.uuid4())')"
curl --fail-with-body --silent --show-error \
  "$QRS_BASE/api/v1/route/analyze" \
  -X POST \
  -H "Authorization: Bearer $QRS_API_KEY" \
  -H 'Content-Type: application/json' \
  -H "Idempotency-Key: $ROUTE_IDEMPOTENCY_KEY" \
  --data-binary @route-with-real-capture.json
```

A completed proposal includes sections, imported/modeled provenance, geometry alignment metadata, image-manifest metadata, weather samples, limitations, and a stored report identifier. A `needs_context` response can be HTTP 200 while indicating that no supported proposal was completed; because provider work ran, the admitted paid credit or free attempt remains consumed. Inspect the semantic `status`; HTTP success alone does not establish a usable route.

Road analysis currently accepts driving and walking contexts. Aircraft and train profiles are rejected by this road handler. Do not describe an aircraft as a car to force a road ribbon into an aviation UI. For long or unsupported corridors, refine the region or provide better evidence; do not invent a continuous line and label it a verified road trace.

## Comparing route proposals

### Four-objective route comparison

Use **Compare 4 objectives** in the road workspace to request fastest estimate, simplest maneuvers, lowest modeled caution, and fuel economy proposals for the same captured overview and endpoints. The comparison runs at most two requests at once. Four available scan credits are required to start; each admitted free attempt counts toward the free limits, while successful paid proposals consume one credit. Completed proposals are saved as separate reports. Context-only responses and failures return paid credits but do not restore free attempts. **Finish current requests & stop** prevents queued objectives from starting; it does not cancel the two potentially active requests. Review saved reports before retrying after a network interruption.

The existing one-credit planning button remains available. Its **Single-proposal objective** selector requests only one of the objectives, or a balanced proposal. The API accepts optional `objective: balanced | fastest | simplest | caution | fuel` on the existing route-analysis request. To compare through an API client, make up to four ordinary requests with distinct idempotency keys; each has its own operation, credit reservation and saved report. Existing owner scopes, CSRF rules for browser calls, quotas and report encryption still apply.

The model receives the objective as a preference; explicit user via/avoid requirements take priority. Map alignment uses objective-dependent road-class weights for time, continuity and fuel preferences. Objectives do not change the caution scoring rubric. The application compares the **actual returned** distance, substantive entry-heading maneuvers, length-weighted caution and fuel scenario. An objective request does not guarantee that its candidate wins that metric. The same mapped path can be returned for multiple objectives; those paths are merged into one card and labeled with their shared objectives. Alternatives are drawn as muted dashed lines; selecting a card activates that report’s directions, score ribbon, truck review, GPS route and voice source. The comparison tray is hidden during fullscreen guidance. Comparison groups are session UI state; the individual proposals remain in saved reports.

`route_metrics` records distance, estimated seconds, maneuver count, weighted caution, caution-coverage fraction, fuel proxy, optional fuel gallons/effective MPG, and the modeling assumptions. Time uses assumed km/h by class: motorway 90, trunk 70, primary 55, secondary 45, tertiary 35, minor 25, service 12. Each substantive heading change adds a 12-second scenario delay. These are not posted speeds, live traffic, recommended speeds or calibrated ETAs. The lowest-caution label requires at least 95% scored-distance coverage; missing scores cannot silently win by being omitted.

Add **Baseline fuel economy (US MPG)** to a road vehicle in Garage to obtain scenario gallons and effective scenario MPG. Without it, the comparison shows only a relative fuel proxy and asks for MPG. Fuel proxy uses distance multiplied by transparent class factors (motorway 1.12, trunk 1, primary 0.95, secondary 1, tertiary 1.1, minor 1.25, service 1.5), plus 0.05 proxy kilometers per substantive maneuver. Scenario gallons equal proxy kilometers divided by 1.609344 and the supplied MPG. This is an explicit comparative heuristic, not measured fuel use; traffic, acceleration, grades, load, wind, idling and actual vehicle efficiency are not resolved by it. Walking proposals have no fuel ranking.

### Articulated-truck turn review

Truck reports include `truck_turn_review` with one entry for every mapped section, entry heading change, attention flags, missing profile fields and verification checks. Large heading changes, small-road turns and substantial turns by a supplied combination at least 18 meters long receive additional attention. A flag is a request to inspect geometry, not a measured swept-path failure. The UI includes per-section truck details in the directions and map popups. Lane width, curb radius and restriction status remain explicitly unknown, and `clearance_verified` stays false for every turn.

For a vehicle-specific constant-circle axle-path scenario, supply wheelbase, front-axle-center scenario radius, and—on an articulated combination—kingpin-to-trailer-axle-group distance and signed fifth-wheel offset from the tractor rear axle. Enter actual vehicle specifications; do not use overall combination length as wheelbase or a manufacturer’s outer-body curb-to-curb radius as front-axle-center radius. Loaded dimensions, mass, axles and hazmat status remain separate profile inputs.

The steady, low-speed, no-slip model uses `rear_radius² = front_radius² − wheelbase²`; for an articulated combination, `trailer_axle_radius² = rear_radius² + fifth_wheel_offset² − kingpin_to_axle²`. The reported axle tracking difference is front-axle radius minus the resulting inner axle radius. The user-supplied circular scenario is shown once at route level; it is **not a simulation of any actual mapped junction**. Non-positive squared radii produce an outside-model result rather than a fabricated answer or a claim that the route is impossible.

This is not a full swept-envelope model: front and rear overhang, transient articulation, tire envelopes, lane boundaries, trailer rear swing and road camber are not resolved. Current official truck restrictions and measured turn layouts are still needed to approve access. No turn is labeled safe, legal, wide enough, or cleared from this review alone.

## Reports and signed pagination

Use `scans:read` to list the owning account’s completed, unexpired scene and visual-route reports. Generated garage images are deliberately excluded from scan history, so selecting a saved scan does not lead to a nonexistent image-as-report resource.

```bash
curl --fail-with-body --silent --show-error \
  "$QRS_BASE/api/v1/reports?limit=20" \
  -H "Authorization: Bearer $QRS_API_KEY"
```

The reports collection returns `data`, `pagination`, and `meta`. `data` contains report metadata and per-report URLs, not decrypted contents for every report at once. `pagination.next_cursor` is either a signed opaque cursor or null. Keep it exactly as returned; do not parse it to implement authorization or build your own cursor from another account’s values.

Cursors are bound to the owning account and report collection, and expire. They order reports by creation time and report ID, which avoids ordinary page-offset drift when newer reports arrive. They are not permanent bookmarks. If a cursor expires, restart the listing from the first page and deduplicate reports by their identifiers in your own application.

```bash
# Save the actual next_cursor from the prior response; do not invent one.
export REPORT_CURSOR='CURSOR_FROM_RESPONSE'
curl --fail-with-body --silent --show-error --get \
  "$QRS_BASE/api/v1/reports" \
  -H "Authorization: Bearer $QRS_API_KEY" \
  --data-urlencode 'limit=20' \
  --data-urlencode "cursor=$REPORT_CURSOR"
```

Retrieve one report through its owned resource URL:

```bash
export REPORT_ID='REPORT_ID_FROM_RESPONSE'
curl --fail-with-body --silent --show-error \
  "$QRS_BASE/api/v1/reports/$REPORT_ID" \
  -H "Authorization: Bearer $QRS_API_KEY"
```

Report access checks ownership, completion state, and retention. A guessed identifier does not grant access. Reports older than the supported retention period can become unavailable. Preserve the distinction between your own cached copy and a fresh server retrieval, and apply your own privacy and retention policy if you store copies externally.

## Recover an interrupted request {#operation-status-and-idempotent-recovery}

A timeout tells you the client stopped waiting. The server may still finish the work. Start by checking what you know about the original request.

### Keep the identifiers separate

| Identifier | Set by | Use |
| --- | --- | --- |
| `Idempotency-Key` | Your client, before sending | Identify one metered job across retries with the same API key |
| `operation_id` | QRoadScan | Check the job and its credit settlement |
| `report_id` | QRoadScan | Read a completed scene or route report |
| `X-Request-ID` | QRoadScan, per HTTP exchange | Reference a specific exchange when asking for support |

A UUID works for all metered endpoints. Route and scene keys accept 16–128 characters, starting with a letter or digit and continuing with letters, digits, `.`, `_`, `:` or `-`. Image generation accepts 16–100 letters, digits, underscores or hyphens.

### If you have the operation ID

Use [GET /api/v1/operations/{operation_id}](#get-operations-operation-id) with `operations:read`. Set `OPERATION_ID` to the returned UUID. Checking status uses no scan.

```bash
curl --fail-with-body --silent --show-error \
  "https://ride.qroadscan.com/api/v1/operations/$OPERATION_ID" \
  -H "Authorization: Bearer $QRS_API_KEY"
```

| Status | What happened | What to do |
| --- | --- | --- |
| `reserved` | Work has a reservation and is still unsettled | Wait at least `poll_after_seconds` before checking again. |
| `completed` | Work settled successfully | Follow `resource.url` with the required read permission. |
| `refunded` | Work stopped before the billable stage | Check the latest balance. Admitted free attempts can still count. |
| `failed` | Work failed after billable processing began | Review the reason and usage. No completed resource is available. |

A status read only covers operations you own. Reading the result needs `scans:read` for reports or `images:read` for private PNGs.

### If the whole response was lost

1. Look for the result in [recent reports](#reports-and-signed-pagination) or your garage.
2. If the outcome is still unknown, retry the **same endpoint, API key, body and idempotency key** after a short delay. An operation that never reached the server can start on this attempt.
3. A completed scan or route replay returns `Idempotent-Replay: true` without another debit. A `409` can indicate work in progress, a failed operation or a conflicting key. Wait or investigate before doing anything else.

Do not rotate the API key as a recovery step. A different credential can create a separate operation. Never reuse the old idempotency key for edited pins or a different objective.

### If the route needs more context

For `200` with `status: needs_context`, stop retrying. The planner returned no completed report. Show the supplied explanation and any alignment code. A request after adjusting the pins or evidence is **new work** and needs a new key and attempt.

Use the [complete route clients](#complete-route-integration-examples) to see how to persist the key and request body together.

## Aircraft API end-to-end example

First create an aircraft profile with `garage:write`. These numbers demonstrate field shape only. They are not recommended values for a real aircraft, a legal fuel reserve, or a substitute for the appropriate performance manual.

```bash
cat > aircraft.json <<'JSON'
{
  "name": "Illustrative trainer",
  "kind": "aircraft",
  "make": "Example",
  "model": "Trainer",
  "theme": "none",
  "specs": {
    "type_designator": "C172",
    "true_airspeed_kt": 110,
    "fuel_burn_per_hour": 9,
    "fuel_capacity": 45,
    "fuel_unit": "gal",
    "reserve_minutes": 45
  }
}
JSON

curl --fail-with-body --silent --show-error \
  "$QRS_BASE/api/v1/garage/vehicles" \
  -X POST \
  -H "Authorization: Bearer $QRS_API_KEY" \
  -H 'Content-Type: application/json' \
  --data-binary @aircraft.json
```

Next use the actual returned vehicle UUID in a snapshot request. This example uses public airport coordinates. You must verify that the airport codes and coordinates match your own intended locations before relying on a scenario.

```bash
cat > briefing.json <<'JSON'
{
  "vehicle_id": "YOUR_AIRCRAFT_UUID",
  "start": {"latitude":34.8956,"longitude":-82.2189},
  "destination": {"latitude":35.4362,"longitude":-82.5418},
  "departure_airport": "KGSP",
  "arrival_airport": "KAVL",
  "altitude_ft": 5000,
  "usable_fuel": 35
}
JSON

curl --fail-with-body --silent --show-error \
  "$QRS_BASE/api/v1/aviation/snapshot" \
  -X POST \
  -H "Authorization: Bearer $QRS_API_KEY" \
  -H 'Content-Type: application/json' \
  --data-binary @briefing.json
```

Inspect `quality`, individual source statuses, raw airport records, wind timestamps, and `fuel_scenario`. Preserve missing, partial, stale, and unavailable distinctions. A fuel scenario can be incomplete even if a weather response exists. A valid airport forecast does not validate the aircraft’s entered burn or capacity.

Requesting an AI review requires `aviation:review`, uses the same request shape, and refreshes the evidence before asking the configured route model to review it. It is separately quota-limited and currently does not charge a scan credit.

```bash
curl --fail-with-body --silent --show-error \
  "$QRS_BASE/api/v1/aviation/briefing" \
  -X POST \
  -H "Authorization: Bearer $QRS_API_KEY" \
  -H 'Content-Type: application/json' \
  --data-binary @briefing.json
```

The result contains `snapshot` and `briefing`. The briefing separates weather review, traffic review, fuel review, and items to verify before flight. Do not transform those advisory text arrays into a stream of automated cockpit commands. Keep the snapshot time and the limitations beside the commentary, especially when a provider is unavailable.

## Python with httpx

Use this synchronous client in a trusted Python service or command-line program. It reuses connections, reads the key from the environment, rejects redirects, and attaches idempotency keys only when you supply one. A local timeout does not prove that the server canceled a metered operation. Keep the original body and operation identity if you need to retry.

```bash
python -m pip install httpx
# Save the following as qrs_httpx.py, then run:
python qrs_httpx.py
```

```python
import os
import httpx


class QRSClient:
    def __init__(self):
        self.http = httpx.Client(
            base_url=os.environ.get('QRS_BASE', 'https://ride.qroadscan.com').rstrip('/'),
            headers={'Authorization': 'Bearer ' + os.environ['QRS_API_KEY']},
            timeout=httpx.Timeout(360.0, connect=10.0),
            follow_redirects=False,
        )

    def close(self):
        self.http.close()

    def request(self, method, path, *, body=None, idempotency_key=None, params=None):
        headers = {}
        if idempotency_key:
            headers['Idempotency-Key'] = idempotency_key
        options = {'headers': headers, 'params': params}
        if body is not None:
            options['json'] = body
        response = self.http.request(method, path, **options)
        if not 200 <= response.status_code < 300:
            try:
                problem = response.json()
            except ValueError:
                problem = {}
            raise RuntimeError({
                'status': response.status_code,
                'code': problem.get('code', problem.get('error', 'http_error')),
                'request_id': response.headers.get('X-Request-ID'),
                'retry_after': response.headers.get('Retry-After'),
            })
        return response.json()


if __name__ == '__main__':
    client = QRSClient()
    try:
        account = client.request('GET', '/api/v1/account')
        print('Credits:', account['api_credits'])
        page = client.request('GET', '/api/v1/reports', params={'limit': 5})
        for report in page['data']:
            print('Report:', report['report_id'], report['operation_kind'])
    finally:
        client.close()
```

A Read-only key with the appropriate account/report scopes is enough for the default calls above. With `garage:write`, the same client can explicitly create a vehicle. This is a profile write, not an image-generation request:

```python
client = QRSClient()
try:
    vehicle = client.request('POST', '/api/v1/garage/vehicles', body={
        'name': 'Example motorcycle',
        'kind': 'motorcycle',
        'make': 'Example',
        'model': 'Tourer',
        'color': 'blue',
        'specs': {'engine_cc': 650},
    })
    print('Saved vehicle ID:', vehicle['id'])
finally:
    client.close()
```

For a metered request, supply a stable key such as `str(uuid.uuid4())` once per logical job. Save it before sending. Do not put a `uuid4()` call inside an automatic retry loop, because each iteration would create a new job rather than recover the original one.

## Python with async httpx

Use `httpx.AsyncClient` when your Python server already uses an event loop. Share a client for a batch of work instead of constructing one for every report. The semaphore below bounds concurrent reads, and the example fetches only five report details. This does not remove server quotas: high concurrency still consumes requests and can reach a rate limit quickly.

```python
import asyncio
import os
import httpx


async def main():
    limit = asyncio.Semaphore(3)
    async with httpx.AsyncClient(
        base_url=os.environ.get('QRS_BASE', 'https://ride.qroadscan.com').rstrip('/'),
        headers={'Authorization': 'Bearer ' + os.environ['QRS_API_KEY']},
        timeout=httpx.Timeout(360.0, connect=10.0),
        follow_redirects=False,
    ) as client:
        async def get_json(path, **kwargs):
            async with limit:
                response = await client.get(path, **kwargs)
                if not 200 <= response.status_code < 300:
                    try:
                        problem = response.json()
                    except ValueError:
                        problem = {}
                    raise RuntimeError({
                        'status': response.status_code,
                        'code': problem.get('code', problem.get('error', 'http_error')),
                        'request_id': response.headers.get('X-Request-ID'),
                    })
                return response.json()

        page = await get_json('/api/v1/reports', params={'limit': 5})
        reports = await asyncio.gather(*(
            get_json(item['url']) for item in page['data']
        ))
        for report in reports:
            # Avoid logging the private report text or observations.
            print('Retrieved report:', report['report_id'])


if __name__ == '__main__':
    asyncio.run(main())
```

If your task is canceled while waiting for a paid model operation, the remote job may continue. Keep its idempotency identity and use the operation resource when available. Do not use task cancellation as a billing or provider-cancellation guarantee. The default async example above performs read-only report requests.

## Python with requests

Use a `requests.Session` for connection reuse. Set timeouts explicitly: Requests does not choose a useful production timeout for you. Disable redirects for credentialed API calls, inspect non-2xx responses, and log only the safe problem fields rather than an entire request object with its Authorization header.

```bash
python -m pip install requests
# Save the following as qrs_requests.py, then run:
python qrs_requests.py
```

```python
import os
import requests


class QRSClient:
    def __init__(self):
        self.base = os.environ.get('QRS_BASE', 'https://ride.qroadscan.com').rstrip('/')
        self.session = requests.Session()
        self.session.headers.update({
            'Authorization': 'Bearer ' + os.environ['QRS_API_KEY'],
            'Accept': 'application/json',
        })

    def close(self):
        self.session.close()

    def request(self, method, path, *, body=None, params=None, idempotency_key=None):
        options = {
            'params': params,
            'timeout': (10, 360),
            'allow_redirects': False,
            'headers': {},
        }
        if body is not None:
            options['json'] = body
        if idempotency_key:
            options['headers']['Idempotency-Key'] = idempotency_key
        response = self.session.request(method, self.base + path, **options)
        if not 200 <= response.status_code < 300:
            try:
                problem = response.json()
            except ValueError:
                problem = {}
            raise RuntimeError({
                'status': response.status_code,
                'code': problem.get('code', problem.get('error', 'http_error')),
                'request_id': response.headers.get('X-Request-ID'),
                'retry_after': response.headers.get('Retry-After'),
            })
        return response.json()


if __name__ == '__main__':
    client = QRSClient()
    try:
        print('Credits:', client.request('GET', '/api/v1/account')['api_credits'])
        cursor = None
        while True:
            params = {'limit': 20}
            if cursor:
                params['cursor'] = cursor
            page = client.request('GET', '/api/v1/reports', params=params)
            for report in page['data']:
                print('Report ID:', report['report_id'])
            cursor = page['pagination']['next_cursor']
            if not cursor:
                break
    finally:
        client.close()
```

For binary downloads, validate the response before writing the destination file. This example uses the transparent SVG marker endpoint. A JSON problem response should never be saved as though it were a valid image.

```python
import os
from pathlib import Path
import requests

base = os.environ.get('QRS_BASE', 'https://ride.qroadscan.com').rstrip('/')
vehicle_id = os.environ['QRS_VEHICLE_ID']
with requests.Session() as session:
    response = session.get(
        f'{base}/api/v1/garage/vehicles/{vehicle_id}/marker',
        headers={'Authorization': 'Bearer ' + os.environ['QRS_API_KEY']},
        timeout=(10, 60),
        allow_redirects=False,
    )
    if response.status_code != 200:
        raise RuntimeError(f'Marker download failed: HTTP {response.status_code}')
    if 'image/svg+xml' not in response.headers.get('Content-Type', ''):
        raise RuntimeError('Expected SVG, received another content type')
    Path('vehicle-marker.svg').write_bytes(response.content)
```

The same principle applies to a private generated PNG, with `images:read` and the image endpoint. Use `image/png` as the expected media type. Never make an illustration public merely to avoid sending proper authentication from your server.

## JavaScript with Axios

This example is for Node.js on your backend, not a public browser bundle. Install Axios in your own project and keep its lockfile. The client disables redirects, sets a timeout, and deliberately avoids logging Axios request configuration because that configuration contains the secret header.

```bash
npm install axios
# Save the following as qrs-axios.mjs, then run:
node qrs-axios.mjs
```

```javascript
import axios from 'axios';

const key = process.env.QRS_API_KEY;
if (!key) throw new Error('QRS_API_KEY is required');
const client = axios.create({
  baseURL: (process.env.QRS_BASE || 'https://ride.qroadscan.com').replace(/\/$/, ''),
  headers: {Authorization: `Bearer ${key}`},
  timeout: 360_000,
  maxRedirects: 0,
  validateStatus: () => true,
});

async function qrs(method, path, {body, idempotencyKey, params} = {}) {
  const response = await client.request({
    method,
    url: path,
    data: body,
    params,
    headers: idempotencyKey ? {'Idempotency-Key': idempotencyKey} : {},
  });
  if (response.status < 200 || response.status >= 300) {
    const problem = typeof response.data === 'object' ? response.data : {};
    const error = new Error(problem.code || problem.error || `HTTP ${response.status}`);
    error.status = response.status;
    error.requestId = response.headers['x-request-id'];
    error.retryAfter = response.headers['retry-after'];
    throw error;
  }
  return response.data;
}

try {
  const account = await qrs('GET', '/api/v1/account');
  console.log('Credits:', account.api_credits);
} catch (error) {
  console.error({message: error.message, status: error.status, requestId: error.requestId});
  process.exitCode = 1;
}
```

The existing [JavaScript fetch example](#javascript-server-client-example) is an alternative with no HTTP-library dependency. Both clients follow the same server contract. Neither one should automatically generate a new idempotency key when retrying the same paid request.

## TypeScript with fetch

TypeScript helps describe expected response shapes, but an interface is not runtime validation. For larger integrations, generate types from the OpenAPI artifact and validate untrusted data at your service boundary. The example below retains a typed result, safe problem details, and request correlation without exposing the secret in a browser bundle.

Save this as `qrs-client.mts` in a Node.js TypeScript project. Install TypeScript and Node type definitions in that project if needed. A typical build uses `npx tsc qrs-client.mts --module nodenext --target es2022 --outDir dist`, followed by `node dist/qrs-client.mjs`.

```typescript
interface Account {
  plan: string;
  status: string;
  api_credits: number;
}

interface Problem {
  code?: string;
  error?: string;
  required_scope?: string;
  request_id?: string;
}

const key = process.env.QRS_API_KEY;
if (!key) throw new Error('QRS_API_KEY is required');
const base = (process.env.QRS_BASE || 'https://ride.qroadscan.com').replace(/\/$/, '');

async function qrs<T>(
  path: string,
  options: {method?: string; body?: unknown; idempotencyKey?: string} = {},
): Promise<{data: T; requestId: string | null}> {
  const response = await fetch(base + path, {
    method: options.method || 'GET',
    headers: {
      Authorization: `Bearer ${key}`,
      ...(options.body !== undefined ? {'Content-Type': 'application/json'} : {}),
      ...(options.idempotencyKey ? {'Idempotency-Key': options.idempotencyKey} : {}),
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    redirect: 'error',
    signal: AbortSignal.timeout(360_000),
  });
  const data: unknown = await response.json();
  if (!response.ok) {
    const problem = data as Problem;
    throw new Error(JSON.stringify({
      status: response.status,
      code: problem.code || problem.error || 'http_error',
      requestId: response.headers.get('X-Request-ID'),
    }));
  }
  return {data: data as T, requestId: response.headers.get('X-Request-ID')};
}

const result = await qrs<Account>('/api/v1/account');
console.log('Credits:', result.data.api_credits);
```

## Go client example

This standard-library example uses an HTTP client with an explicit timeout and a redirect policy. It reads only account metadata when run. JSON writes can use the same request pattern with a marshaled body, `Content-Type: application/json`, and a persisted idempotency key for metered operations.

Save the example as `main.go` and run it with `go run main.go` from your own project. Keep the key in your server environment. Do not print an entire request or its headers when handling an error.

```go
package main

import (
    "encoding/json"
    "errors"
    "fmt"
    "net/http"
    "os"
    "strings"
    "time"
)

type Account struct {
    Plan    string `json:"plan"`
    Status  string `json:"status"`
    Credits int    `json:"api_credits"`
}

type Problem struct {
    Code  string `json:"code"`
    Error string `json:"error"`
}

func run() error {
    key := os.Getenv("QRS_API_KEY")
    if key == "" {
        return errors.New("QRS_API_KEY is required")
    }
    base := strings.TrimRight(os.Getenv("QRS_BASE"), "/")
    if base == "" {
        base = "https://ride.qroadscan.com"
    }
    client := &http.Client{
        Timeout: 360 * time.Second,
        CheckRedirect: func(req *http.Request, via []*http.Request) error {
            return http.ErrUseLastResponse
        },
    }
    req, err := http.NewRequest(http.MethodGet, base+"/api/v1/account", nil)
    if err != nil {
        return err
    }
    req.Header.Set("Authorization", "Bearer "+key)
    req.Header.Set("Accept", "application/json")
    response, err := client.Do(req)
    if err != nil {
        return errors.New("QRoadScan transport failed; check connectivity")
    }
    defer response.Body.Close()
    if response.StatusCode < 200 || response.StatusCode >= 300 {
        var problem Problem
        _ = json.NewDecoder(response.Body).Decode(&problem)
        return fmt.Errorf("HTTP %d code=%s request_id=%s",
            response.StatusCode, problem.Code, response.Header.Get("X-Request-ID"))
    }
    var account Account
    if err := json.NewDecoder(response.Body).Decode(&account); err != nil {
        return errors.New("could not decode account response")
    }
    fmt.Println("Credits:", account.Credits)
    return nil
}

func main() {
    if err := run(); err != nil {
        fmt.Fprintln(os.Stderr, err.Error())
        os.Exit(1)
    }
}
```

For report pagination in Go, use `url.Values` for `limit` and `cursor`, decode the `data` and `pagination.next_cursor` fields, and reuse the returned opaque cursor unchanged. Do not concatenate an unescaped cursor into a URL. Stop when the cursor is null, and preserve ownership boundaries in any downstream service that displays the reports.

## C sharp client example

This example targets modern .NET with top-level statements. It uses `HttpClient`, JSON deserialization, a fixed timeout, and disabled automatic redirects. Reuse an appropriate `HttpClient` in a long-running service instead of creating a new connection pool for every request. An `IHttpClientFactory` configuration is useful in ASP.NET applications.

Create a console project with `dotnet new console`, place the following in `Program.cs`, and run it with `dotnet run`. The program performs one account read. Provider credentials and the QRoadScan key belong in your service’s secret configuration, not in the source file.

```csharp
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json.Serialization;

var key = Environment.GetEnvironmentVariable("QRS_API_KEY")
    ?? throw new InvalidOperationException("QRS_API_KEY is required");
var origin = Environment.GetEnvironmentVariable("QRS_BASE")
    ?? "https://ride.qroadscan.com";

using var handler = new HttpClientHandler { AllowAutoRedirect = false };
using var client = new HttpClient(handler) {
    BaseAddress = new Uri(origin.TrimEnd('/') + "/"),
    Timeout = TimeSpan.FromSeconds(360)
};
client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", key);
using var response = await client.GetAsync("api/v1/account");
var requestId = response.Headers.TryGetValues("X-Request-ID", out var values)
    ? values.FirstOrDefault() : null;
if (!response.IsSuccessStatusCode) {
    // Keep raw request headers and credentials out of logs.
    throw new HttpRequestException($"QRoadScan HTTP {(int)response.StatusCode}; request_id={requestId}");
}
var account = await response.Content.ReadFromJsonAsync<Account>()
    ?? throw new InvalidOperationException("Missing account response");
Console.WriteLine($"Credits: {account.Credits}");

public sealed record Account(
    [property: JsonPropertyName("plan")] string Plan,
    [property: JsonPropertyName("status")] string Status,
    [property: JsonPropertyName("api_credits")] int Credits
);
```

For writes, build a request message, use `JsonContent.Create(body)`, and add a stable `Idempotency-Key` header before sending metered work. Inspect a problem response before retrying. The .NET example does not log a failed response’s entire content, which may contain details that are unsuitable for a general application log.

## PHP cURL client example

This example uses PHP 8 with the cURL extension. The helper performs JSON requests, preserves the response’s request ID, disables redirects, and rejects non-2xx status codes. TLS verification remains enabled by the normal cURL defaults. Do not disable certificate checks to solve a deployment problem.

```php
<?php
function qrs(string $method, string $path, ?array $body = null): array {
    $key = getenv('QRS_API_KEY');
    if (!$key) {
        throw new RuntimeException('QRS_API_KEY is required');
    }
    $base = rtrim(getenv('QRS_BASE') ?: 'https://ride.qroadscan.com', '/');
    $requestId = null;
    $headers = ['Authorization: Bearer ' . $key, 'Accept: application/json'];
    if ($body !== null) {
        $headers[] = 'Content-Type: application/json';
    }
    $ch = curl_init($base . $path);
    $options = [
        CURLOPT_CUSTOMREQUEST => $method,
        CURLOPT_HTTPHEADER => $headers,
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_FOLLOWLOCATION => false,
        CURLOPT_CONNECTTIMEOUT => 10,
        CURLOPT_TIMEOUT => 360,
        CURLOPT_HEADERFUNCTION => function ($curl, string $line) use (&$requestId): int {
            if (stripos($line, 'X-Request-ID:') === 0) {
                $requestId = trim(substr($line, strlen('X-Request-ID:')));
            }
            return strlen($line);
        },
    ];
    if ($body !== null) {
        $options[CURLOPT_POSTFIELDS] = json_encode($body, JSON_THROW_ON_ERROR);
    }
    curl_setopt_array($ch, $options);
    $raw = curl_exec($ch);
    $status = curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);
    if ($raw === false) {
        throw new RuntimeException('QRoadScan transport failed');
    }
    $data = json_decode($raw, true, 512, JSON_THROW_ON_ERROR);
    if ($status < 200 || $status >= 300) {
        $code = $data['code'] ?? $data['error'] ?? 'http_error';
        throw new RuntimeException("HTTP $status code=$code request_id=$requestId");
    }
    return $data;
}

$account = qrs('GET', '/api/v1/account');
echo 'Credits: ' . $account['api_credits'] . PHP_EOL;
```

The helper intentionally does not enable automatic retries. If you add a metered POST, extend its arguments to accept a stored idempotency key and send that same key for recovery of the same request. Do not generate a new UUID on every retry or execute a model operation whenever a PHP page is simply reloaded.


## JavaScript server client example

The following example is intended for Node.js on your trusted server. It reads the API key from an environment variable. Do not paste the key into a browser script or publish it in a static frontend build. The helper checks content type, preserves the server request ID, and distinguishes a JSON problem response from a successful payload.

```javascript
const origin = process.env.QRS_BASE || 'https://ride.qroadscan.com';
const key = process.env.QRS_API_KEY;
if (!key) throw new Error('QRS_API_KEY is required on the server');

async function qrs(path, {method = 'GET', body, idempotencyKey} = {}) {
  const response = await fetch(origin + path, {
    method,
    headers: {
      Authorization: `Bearer ${key}`,
      ...(body !== undefined ? {'Content-Type': 'application/json'} : {}),
      ...(idempotencyKey ? {'Idempotency-Key': idempotencyKey} : {})
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: 'error',
    signal: AbortSignal.timeout(360_000)
  });
  const requestId = response.headers.get('x-request-id');
  const contentType = response.headers.get('content-type') || '';
  const value = contentType.includes('json') ? await response.json() : null;
  if (!response.ok) {
    const error = new Error(value?.detail || `HTTP ${response.status}`);
    error.status = response.status;
    error.code = value?.code || value?.error;
    error.requestId = requestId;
    error.retryAfter = response.headers.get('retry-after');
    throw error;
  }
  return {value, requestId, headers: response.headers};
}

const capabilities = await qrs('/api/v1/capabilities');
console.log(capabilities.value.api_version);

let cursor = null;
const seen = new Set();
do {
  const query = new URLSearchParams({limit: '20'});
  if (cursor) query.set('cursor', cursor);
  const page = await qrs('/api/v1/reports?' + query);
  for (const report of page.value.data) {
    if (!seen.has(report.report_id)) {
      seen.add(report.report_id);
      // Process authorized metadata; fetch contents only when needed.
      console.log(report.report_id, report.operation_kind);
    }
  }
  cursor = page.value.pagination.next_cursor;
} while (cursor);
```

A timeout in this helper is a local timeout, not a guarantee that a metered operation was canceled. Persist the idempotency key and original body outside a transient function scope when you submit paid work. Avoid printing complete request bodies, images, credentials, or sensitive route details into application logs. Log request IDs and safe error codes instead.

## Python server client example

This example uses Python’s standard library. It illustrates authentication, JSON requests, and problem handling without requiring a particular HTTP SDK. A production service may use its own connection pooling, secret store, structured logging, and retry framework, but it should preserve the same authorization and idempotency rules.

```python
import json
import os
import urllib.error
import urllib.request

BASE = os.environ.get('QRS_BASE', 'https://ride.qroadscan.com')
KEY = os.environ['QRS_API_KEY']


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, request, fp, code, msg, headers, newurl):
        return None


OPENER = urllib.request.build_opener(NoRedirect())


def qrs(path, method='GET', body=None, idempotency_key=None):
    headers = {'Authorization': 'Bearer ' + KEY}
    payload = None
    if body is not None:
        headers['Content-Type'] = 'application/json'
        payload = json.dumps(body).encode('utf-8')
    if idempotency_key:
        headers['Idempotency-Key'] = idempotency_key
    request = urllib.request.Request(
        BASE + path, data=payload, headers=headers, method=method
    )
    try:
        with OPENER.open(request, timeout=360) as response:
            return json.load(response), response.headers.get('X-Request-ID')
    except urllib.error.HTTPError as error:
        try:
            problem = json.load(error)
        except (ValueError, TypeError):
            problem = {'error': 'non_json_error'}
        # Do not log KEY or an entire private request body.
        raise RuntimeError({
            'status': error.code,
            'code': problem.get('code', problem.get('error')),
            'request_id': error.headers.get('X-Request-ID'),
            'retry_after': error.headers.get('Retry-After')
        }) from None


account, request_id = qrs('/api/v1/account')
print('Available credits:', account['api_credits'])
```

Binary endpoints need a separate download path in your client. Check the HTTP status and `Content-Type`, then write authorized bytes to your chosen private storage. Do not run a JSON parser over a PNG or SVG. Conversely, do not write an error problem document into a `.png` file and later diagnose it as an image-generation defect.

## API errors and retries {#errors-request-ids-and-retries}

Start with the HTTP status, then read `code` and `request_id` from the problem response. If a request timed out, [check its operation](#operation-status-and-idempotent-recovery) before trying again.

### Read a problem response

Versioned errors use `application/problem+json`. The `error` field repeats the code for compatibility. This example shows a valid key that lacks permission to change a vehicle.

```json
{
  "type": "about:blank",
  "title": "insufficient scope",
  "status": 403,
  "code": "insufficient_scope",
  "error": "insufficient_scope",
  "detail": "insufficient_scope",
  "request_id": "6d964d72-fb8f-4aec-b518-d7fb10804032",
  "required_scope": "garage:write"
}
```

The same diagnostic ID appears in `X-Request-ID`. Save it with the time, endpoint and error code for [support](#what-should-i-include-in-a-useful-bug-report). Redact credentials, private imagery and personal data.

### Find the HTTP status {#http-errors}

| Status | Meaning | How to respond |
| --- | --- | --- |
| `400` | Invalid JSON, field, coordinate, cursor or specification | Check the [request schema](#endpoint-reference) and correct the input. |
| `401` | Authentication failed | Check the Bearer token, expiry and revocation in [API access](/settings/user#apiAccess). |
| `402` | No eligible attempt or credit | Check [current allowances](#free-access-and-usage-limits). Browser attempts cannot fund API work. |
| `403` | Permission denied | Check `required_scope` and [the key’s scopes](#get-key). Read the code for account or feature restrictions. |
| `404` | Resource missing, deleted, expired or owned by a different account | Check the resource ID and retention period. |
| `409` | Conflict | For a stale profile, reload its version. For an operation, follow [recovery](#operation-status-and-idempotent-recovery). |
| `413` | Request too large | Reduce the payload or capture size within the documented limits. |
| `415` | Unsupported content type | Use `Content-Type: application/json` for a JSON request body. |
| `422` | Image input or output rejected | Read the [filtering guidance](#vehicle-illustrations-phf-and-holiday-themes) and review the description. |
| `429` | Request or feature limit reached | Wait for [Retry-After](#rate-limit-headers) before another attempt. |
| `503` | Work paused, feature disabled or provider unavailable | Inspect the error and credit settlement. Check status before starting a new job. |

### Decide whether to retry

A validation failure, missing permission, depleted allowance or stale version needs a change before another request makes sense. For a transient network error, retry a limited number of times with increasing delays and jitter. Reuse the **original credential, body and idempotency key** for the same metered operation.

Check the response itself even after HTTP success. A route can return [`needs_context`](#if-the-route-needs-more-context), and an aircraft snapshot can contain a provider marked unavailable. Surface the missing evidence in your own application.

## Rate limits and quotas {#rate-limits-quotas-and-cost-controls}

A request must fit the API key’s budget, the feature’s budget and any applicable [scan allowance](#free-access-and-usage-limits). Keys on the same account share account limits. Check [capabilities](#get-capabilities) for the configured quotas before scheduling work.

### Read the response headers {#rate-limit-headers}

| Header | How to use it |
| --- | --- |
| `RateLimit-Limit` | Size of the reported budget |
| `RateLimit-Remaining` | Requests remaining in that budget |
| `RateLimit-Reset` | Reset time as Unix seconds since the epoch |
| `Retry-After` | Seconds to wait before retrying a rate-limited request |

For example, `Retry-After: 37` means wait at least 37 seconds. A feature-specific rejection can report that feature’s window even when your baseline budget still has room.

### Service limits

These are upper bounds. Runtime settings, shared capacity and upstream providers can reduce availability. Daily windows use UTC.

| Feature | Account or key | Shared limits and notes |
| --- | --- | --- |
| API baseline | 120 requests per key per minute | Includes discovery and report reads |
| Scene scans | 20 requests per key per minute and 20 new scans per account per minute | New scans in the browser count toward the same account budget |
| Route analysis | Up to 6 per account per hour | Up to 60 per hour across the service |
| Atlas preview | Up to 6 per account per hour | 30 per hour across the service. Uses no model scan. |
| Address search | 15 per account per minute | Geocoder availability also applies |
| Vehicle artwork | 2 attempts per account per UTC day | Up to 10 per day across the service. Paid balance required. |
| Aircraft evidence | 40 per account per hour | Monitoring and manual refresh share this budget |
| Aircraft AI review | Up to 4 per account per UTC day | 20 per day across the service. No scan credit. |

### Keep costs predictable

Reuse existing reports for display. Avoid starting analysis on every page render. A completed replay still uses ordinary API request capacity. Separate [free admission rules](#free-access-and-usage-limits) apply to new work. Limit simultaneous jobs and stop polling once an operation has settled.

## Sign-in and security keys {#browser-sessions-csrf-and-security-keys}

Use a passkey or FIDO2 security key as a second factor in the browser. Once you enroll a key, signing in requires **both your account password and an enrolled key**. A developer API key cannot replace either.

> **Plan for a lost device.** Keep a spare enrolled key you can access independently. A key-protected account has no email or password-only recovery bypass.

### Add a second factor

1. Open [Settings → Security keys](/settings/user#securityKeys) on a supported browser.
2. Choose a recognizable name and select **Add security key**. Confirm your identity and follow your device’s prompts.
3. Sign in again with your password and the new key. Adding or removing a key signs out every session.
4. Enroll a spare and verify it works before depending on a single device.

Removing the last key returns the account to password-only sign-in. Manage [developer credentials](#authentication-permissions-and-key-lifecycle) separately.

### If verification times out

Complete the key prompt in the same browser where you entered the password. The password step expires after five minutes and a security-key challenge after two minutes. If either expires, start the sign-in flow again. Do not share a challenge or cookie with another person.

Sensitive changes, including API-key creation or revocation, can prompt for recent verification even while you are signed in. Check **Your sessions** in Settings and use **Sign out other sessions** to keep only this device signed in.

### Browser sessions and CSRF

The browser app uses signed, secure cookies and checks the request origin and a CSRF token on protected changes. The token from `GET /api/home/csrf` is tied to its browser cookie and cannot grant account access by itself. The homepage preview cookie is limited to that preview.

Use a [scoped Bearer key](#authentication-permissions-and-key-lifecycle) for server integrations. Browser cookies and CSRF tokens are unnecessary for versioned API requests. The site uses a content security policy and integrity hashes on scripts, styles and module preloads.

## Administrator console and support operations

The administrator console is a separate browser surface available only to operator-provisioned administrator accounts. A signup email, API-key permission, garage type, or client-provided role field cannot grant that role. Server-side role checks apply to each administrator route. API Bearer keys do not act as administrator sessions.

The console can show bounded account search, service configuration status, security posture, and an audit trail. Sensitive user operations require recent verification. Support-credit grants are positive, bounded, idempotent ledger entries with a reason. Session and API-key revocations are audited. Provider status is reported as configuration metadata rather than revealing secret values.

An administrator should identify the correct account before applying an action. A support reason should be meaningful without including a password or provider key. Replaying the same support reference should not duplicate a grant. A revocation action is different from deleting private reports or modifying an aircraft’s entered operating assumptions.

The console does not provide a general tool for reading other users’ decrypted garage profiles, images, or private reports. Cloud infrastructure operators and application administrator sessions are different trust boundaries. Review deployment documentation and your own operational policy before changing secret bindings, database roles, or encryption keys.

## Before you deploy an integration {#integration-architecture-and-operational-checklist}

Keep the QRoadScan credential on your backend. Let your app request a specific action from your server, then verify the user is allowed to perform that action and return only the data they need.

### Prepare the integration

- Use a separate [key and permission preset](#authentication-permissions-and-key-lifecycle) for each deployment. Limit access to the service that calls QRoadScan.
- Check allowed values, required fields and units against the [OpenAPI file](/openapi.yaml). Validate your responses at runtime.
- Persist the idempotency key, operation type, exact payload reference and submission time before a metered request. Add the operation ID, outcome and resource ID when available.
- Keep addresses, credentials and imagery out of ordinary application logs. Apply a retention policy to any private copies you store.
- Handle redirects explicitly. Set timeouts and [limit retries](#errors-request-ids-and-retries). Start paid work only in response to a deliberate action.

### Test the outcomes users will encounter

| Test | Expected behavior |
| --- | --- |
| Expired key or missing permission | Stop the job, retain the request ID and identify the required change. |
| Bad input or outdated vehicle version | Keep the draft available for correction and avoid overwriting newer data. |
| Disconnected client | Recover the original operation before offering another paid attempt. |
| `needs_context` | Show why a route is missing. Draw no fallback line. |
| Missing weather, traffic or score | Display the gap, timestamp and source. Keep unknown values distinct from zero. |
| Rate limit or provider outage | Respect the suggested delay and avoid repeating work on every render. |

Use the [interactive demos](#delivery-driver-demo) to review the user experience and [complete route examples](#complete-route-integration-examples) for working server clients.

## Troubleshooting {#troubleshooting-and-frequently-asked-questions}

Start with the action that failed. If you already submitted a scan, check [History](/dashboard#reports) and the usage message before starting another attempt. For an API response, look up the [HTTP status](#http-errors).

### Why can’t I plan a route?

Choose **Review** and select any flagged row. Confirm both addresses on the map, separate overlapping pins and check the notes counter. Verify the selected travel mode. The browser balance can be zero even when API trial attempts remain.

If the analysis asks for more context, [review the entrance and connection](#route-needs-context). Avoid resubmitting the same unsupported route.

### Why is Scan scene unavailable?

Set A to the observation point, enter a destination at B and choose an available model. Add at least one actual observation. Blank fields or the word “unknown” on its own do not count. [Try an example](#observationDemo).

### Why did GPS or spoken directions stop?

Turn cues pause when a position becomes stale, inaccurate or off route. Bring the planner back to full screen when safe. Check location permission and **Spoken directions**. Use the [GPS checklist](#gps-troubleshooting) to distinguish signal, centering and audio issues.

### Can I use the planner offline?

The planner needs a connection for new map tiles, address lookup, scans and saved reports. Do not rely on an installed web app for offline routing or background tracking. If your connection breaks during a scan, keep the tab open. Check History once you reconnect, then use **Check pending scan** if available.

### Why did the balance decrease without a report?

An admitted free attempt still counts if the model fails or needs more context. A paid attempt costs one credit after billable work begins. Read [how usage is counted](#free-access-and-usage-limits). If the connection dropped, [recover the original request](#operation-status-and-idempotent-recovery).

### Why is the garage picture cut off?

Select the image on the vehicle card to see the entire stored illustration. If part of the vehicle is missing there too, check its type and appearance details before deciding whether to generate new artwork. A new image can spend a paid credit.

### Why does my motorcycle show a car icon?

The icon follows the saved vehicle type. Set the type to **Motorcycle**, confirm the specifications and choose **Use profile** again. See [vehicle setup](#garage-profiles-and-vehicle-types).

### Does the tiny icon cost another credit?

No. The transparent [map marker](#vehicle-illustrations-phf-and-holiday-themes) is a free vector rendering of the selected type and color.

### Why do I have a key but still get 403?

Read `required_scope` from the problem response and compare it with [GET /api/v1/key](#get-key). Check the [permission list](#check-the-required-scope) before changing a preset. A valid Read-only key cannot start a scene scan.

### Why did a successful HTTP response return no route?

A `200` with `status: needs_context` means the request was processed but no supported route was found. Keep missing scores unknown and show the explanation instead of drawing a straight line. See [route recovery](#if-the-route-needs-more-context).

### Why is aircraft traffic unavailable while weather works?

The services are independent. Check the [OpenSky status](#opensky-traffic-coverage-and-failures), area bounds and snapshot time. Missing traffic cannot establish clear airspace.

### Why is the fuel number incomplete?

Check TAS, hourly burn, capacity, units, reserve, usable fuel, distance and wind availability. A missing value is different from zero. See [the fuel calculation](#fuel-and-wind-scenario-arithmetic).

### Can I use aircraft mode as ATC or a navigation instrument?

No. The [briefing](#aircraft-briefing-workflow) provides advisory evidence only. It cannot provide clearance, separation, flight control, collision avoidance or a go/no-go decision.

### Why does a private image URL fail on my external site?

The browser URL requires a session. Fetch the [private image](#get-garage-vehicles-vehicle-id-image) from your server with `images:read`, check ownership and the 90-day expiry, and return it only to authorized users.

### What should I include in a useful bug report?

- The page or API method and path, approximate time and time zone.
- Device, browser or client version, and steps to reproduce the issue.
- Expected and actual results, including any visible error code.
- The request or operation ID, if available, and whether you retried.

Remove passwords, API keys, cookies, private addresses and identifying details from screenshots and logs. For map problems, include the selected layer and general area.

## Data sources and limits {#provider-attribution-and-implementation-limits}

QRoadScan combines user inputs, external data and model interpretation. Check the source and timestamp of each result. A fresh request can still return imagery or forecasts with an earlier source time.

| Source | Used for | Main limitation |
| --- | --- | --- |
| OpenStreetMap contributors, OpenFreeMap and OpenMapTiles | Street maps, labels and road geometry | Coverage, turn restrictions and access details can be incomplete |
| Esri | Satellite views and corridor imagery | The date of an image can be unknown |
| RainViewer | [Precipitation frames](#rainviewer-controls-and-basemap-troubleshooting) | A clear tile can also reflect missing coverage |
| MET Norway and Open-Meteo | Area weather and pressure-level forecasts | Forecasts differ from direct surface or aircraft observations |
| NOAA Aviation Weather Center | [METAR observations and TAF forecasts](#airport-weather-metar-and-taf) | Reports apply to specific stations and times |
| OpenSky Network | [Reported aircraft positions](#opensky-traffic-coverage-and-failures) | Limited area, incomplete reception and delays |
| OpenAI and xAI | Configured model services, including simulated scenes | Generated conclusions can be wrong and require independent review |

### For application developers

Keep source attribution, availability, collection times, coverage and assumptions visible beside each result. Check each provider’s current licensing, privacy and access terms before scaling a service. Retain any required attributions when displaying maps or derived content.

Review the [integration checklist](#integration-architecture-and-operational-checklist) and [public API contract](/openapi.yaml) before deploying. Synthetic test data and visual simulations cannot establish road safety or flight suitability.

## Billing and existing credits {#stripe-sandbox-billing}

**Purchases and automatic overages are disabled on ride.qroadscan.com.** You can use your free allowance and any existing paid credits. The public deployment does not offer card checkout, subscriptions or a sandbox purchase flow.

### Check how a scan was counted

1. Open [Settings](/settings/user) to see paid credits and available [free attempts](#free-access-and-usage-limits).
2. Look in [History](/dashboard#reports) for a completed scene or route. A failed attempt can use an allowance without producing a report.
3. For API work, inspect [operation status](#operation-status-and-idempotent-recovery) with the returned operation ID.

An admitted free attempt counts even if work later fails. A paid reservation can be returned before billable processing starts. After that point, provider failure or a request for more context can still use the credit. Vehicle illustrations require a paid credit and have [separate filtering rules](#vehicle-illustrations-phf-and-holiday-themes).

### If the balance looks wrong

Check the UTC reset time and shared limits. Allow for other tabs, keys or pending requests. If the discrepancy remains, collect the [details for a support report](#what-should-i-include-in-a-useful-bug-report). Leave out credentials and financial information.

## Admin blog publishing

Sign in using an administrator account, then open [Blog](/blog). The **Write a
post** and **Manage blog** links appear after your admin session is recognized.
They lead to [Admin console → Blog editor](/admin#blog). You can also open that
address directly. An ordinary account or API key cannot use the editor.

Choose **Verify admin access** and enter your current password when requested.
The existing five-minute verification window protects publishing, draft access,
configuration changes and support actions. If it expires while you write, saving
asks you to verify again; keep the editor open so your unsaved text stays there.

Create a post with **New post**, add its title, URL slug, description and body,
then choose **Save draft**. Drafts are private to verified administrators and
never appear in public listings. The body supports a deliberately limited
Markdown format: headings, bold, emphasis, lists, quotes, inline code, fenced code
blocks and HTTP(S) links. The toolbar inserts common patterns. **Preview** uses
the same formatter as the public page. Raw HTML and scripts remain text; image
embeds and arbitrary HTML attributes are not supported.

**Publish now** makes the post available at `/blog/your-slug`. **Save published
changes** updates a post that is already live. **Unpublish** returns it to a
private draft. **Archive** removes it from the public blog while keeping its
contents; **Restore draft** makes an archived post editable as a private draft
again. Changing a published slug changes its URL, so avoid changing slugs that
have already been shared. The editor does not create redirects for old slugs.

Concurrent edits use a version check. If someone else saves first, your stale
save is rejected rather than overwriting their changes. Copy your unsaved text
somewhere safe, reload that post, and reconcile the edits. Publishing and status
changes are recorded in the audit trail without copying full post bodies there.
Public pages return no-store responses so an unpublished post is not served from
an application/CDN cache; previously downloaded or third-party copies cannot be
recalled.

## Administrator runtime settings

[Admin console → Configuration](/admin#configuration) provides 21 persisted
settings. Verify your admin access, edit the controls, provide a short operational
reason and choose **Save configuration**. Settings take effect on subsequent
requests without redeploying the Worker. **Fill default values** only fills the
form; saving with a reason is still required. **Reload settings** reads the saved
version again.

- **General:** public site/blog name, public announcement and HTTPS support URL.
  Announcements appear in app pages; support links appear in the account navigation.
- **Access:** registration and a pause for new AI analyses/generation. Pausing new
  work preserves login, settings and saved-report access.
- **Features:** homepage AI previews, routes/imagery previews, navigation voice,
  garage illustrations and aircraft AI reviews can be enabled or disabled separately.
- **Publishing:** public blog availability. The admin editor remains available
  when the public blog is disabled, so an admin can restore it.
- **Models:** optional model identifier overrides for OpenAI routes/aircraft,
  OpenAI homepage, Grok homepage and OpenAI scene assessments. Blank values use
  Cloudflare's operator configuration. Existing provider selection and secrets
  remain operator-managed. A model must be supported by the configured provider;
  these controls do not grant provider access or bypass quotas and credit checks.
- **Limits:** reduce per-account or global budgets for routes, imagery previews,
  navigation voice, generated images and aircraft AI reviews. Controls cannot
  increase the existing operator safety ceilings. Capabilities report the active
  account limits.

Registration additionally requires Cloudflare's operator registration switch to
be on. Runtime controls cannot enable Stripe, reveal or replace provider keys,
change provider URLs, grant administrator roles or access private user reports.
Stripe remains controlled by the separately configured operator switch and
sandbox/live safeguards. Configuration writes are versioned and audited with the
admin's reason; a stale browser cannot silently overwrite a newer configuration.

## Complete route clients {#complete-route-integration-examples}

Choose **one** client to create a mapped route, inspect the steps and modeled scores, write GeoJSON and retrieve a saved report. For a single request without files, use the [short example](#complete-route-quick-start).

> **A new route uses one attempt.** Each client saves `qrs-operation.json` before submitting. Keep that file and the same API key if the request times out. Rerunning with a new operation key can spend another attempt.

### Prepare your environment

1. [Set `QRS_API_KEY`](#create-a-key) on a trusted server. The **Road planner** preset includes `account:read`, `routes:write` and `scans:read`.
2. Create a private working directory. Choose a client below, use **Download**, then follow the setup instructions at the top of that file.
3. Review the example coordinates and any optional vehicle ID **before the first run**. The local files can contain addresses, precise coordinates and private reports. Keep them out of version control.
4. On success, open `route.geojson` in your map viewer. If the result needs more context, [review the operation](#if-the-route-needs-more-context) before starting a different request.

| Client | Requirements |
| --- | --- |
| [cURL](#curl-full-route-client) | Bash, cURL, jq and Python 3 |
| [Python · httpx](#httpx-full-route-client) | Python 3 with `httpx` |
| [Python · requests](#requests-full-route-client) | Python 3 with `requests` |
| [JavaScript](#javascript-full-route-client) | Node.js 22 or later |
| [Go](#go-full-route-client) | Go 1.22 or later |
| [C#](#csharp-full-route-client) | .NET 8 or later |
| [PHP](#php-full-route-client) | PHP 8.1 or later with cURL |

<!-- FULL_ROUTE_EXAMPLES -->
