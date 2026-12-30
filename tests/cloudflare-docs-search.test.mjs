import assert from 'node:assert/strict';
import test from 'node:test';
import {excerpt, normalize, record, search} from '../cloudflare/public/pages/docs-search.mjs';

const docs = [
  record('scene-scanner', 'Scene scanner', 'Using QRoadScan', 'Describe conditions at one location.'),
  record('gps-troubleshooting', 'When guidance pauses', 'GPS & voice', 'Check your location signal.'),
  record('route-needs-context', 'If more context is needed', 'Route planning', 'A needs_context result has no completed report.'),
  record('post-routes', 'POST /api/v1/routes', 'API reference', 'Route from endpoints. Bearer key · routes:write.', 'POST'),
  record('get-reports', 'GET /api/v1/reports', 'API reference', 'Retrieve past results. Bearer key · scans:read.', 'GET'),
  record('http-errors', 'Find the HTTP status', 'Errors and retries', '429 Too many requests.'),
  record('c-sharp-client-example', 'C# client example', 'Code examples', 'Read an account in .NET.'),
  record('garage-profiles-and-vehicle-types', 'Set up a vehicle', 'Vehicle garage', 'Choose an appropriate profile.')
];

test('docs search matches paths, scopes, error codes and statuses with punctuation', () => {
  for (const [query, slug] of [
    ['POST /api/v1/routes', 'post-routes'], ['api/v1/reports', 'get-reports'],
    ['scans:read', 'get-reports'], ['routes:write', 'post-routes'], ['error 429', 'http-errors'],
    ['needs_context', 'route-needs-context'], ['C#', 'c-sharp-client-example'],
    ['C sharp', 'c-sharp-client-example']
  ]) assert.equal(search(docs, query)[0].id, slug, query);
});

test('docs search understands common questions and keeps matching local and literal', () => {
  assert.equal(search(docs, 'Why is GPS paused?')[0].id, 'gps-troubleshooting');
  assert.equal(search(docs, 'How do I change the vehicle?')[0].id, 'garage-profiles-and-vehicle-types');
  assert.equal(search(docs, 'scene scanner')[0].id, 'scene-scanner');
  assert.equal(search(docs, '  ')[0].id, 'scene-scanner');
  assert.equal(search(docs, 'api', 1).length, 1);
  assert.deepEqual(search(docs, '[.*()+?]'), []);
  assert.deepEqual(search(docs, '<img src=x onerror=alert(1)>'), []);
  assert.deepEqual(search(docs, 'not-in-the-documentation'), []);
  assert.equal(normalize('  RÉSUMÉ / ÉTAPE  '), 'resume etape');
});

test('long excerpts show the relevant passage without altering the source', () => {
  const passage = 'Beginning. ' + 'text '.repeat(80) + 'idempotency key ' + 'text '.repeat(80);
  const result = excerpt(passage, 'idempotency');
  assert.match(result, /^….*idempotency key.*…$/);
  assert.ok(result.length <= 147);
  assert.equal(excerpt('short', 'x'), 'short');
  assert.equal(docs[3].title, 'POST /api/v1/routes');
});
