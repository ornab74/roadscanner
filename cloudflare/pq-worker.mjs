import {DurableObject} from 'cloudflare:workers';
import {exercise, WINDOW} from './pq-timed.mjs';

// SQLite uniqueness serializes competing claims. Only offer digests and expiry
// times are retained. Cloudflare's output gate waits for durable commit.
export class Claims extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS used (id TEXT PRIMARY KEY, expires INTEGER NOT NULL)');
  }
  claim(id, start, expires) {
    const now = Date.now();
    if (!/^[a-f0-9]{64}$/.test(id) || !Number.isSafeInteger(start) ||
        !Number.isSafeInteger(expires) || now < start || now >= expires ||
        expires-start > WINDOW) return false;
    this.sql.exec('DELETE FROM used WHERE expires <= ?', now-WINDOW);
    return this.sql.exec('INSERT OR IGNORE INTO used VALUES (?,?) RETURNING id', id, expires).toArray().length === 1;
  }
}

export default {
  async fetch(request, env) {
    if (request.method !== 'POST' || new URL(request.url).pathname !== '/self-test' ||
        Number(request.headers.get('content-length')) !== 0 || request.headers.has('transfer-encoding'))
      return new Response(null, {status:404});
    const headers = {'Cache-Control':'no-store'};
    try {
      const ledger = env.CLAIMS.getByName('synthetic-v2');
      return Response.json(await exercise(ledger), {headers});
    } catch {
      return Response.json({ok:false}, {status:500, headers});
    }
  },
};
