import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Usage, feedSecret } from '../src/usage.js';
import { buildFeed } from '../src/products.js';
import { summarize } from '../src/control.js';
import { digest, ticker } from '../web/activity.js';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const KINDS = [{ id: 'mail', label: 'Mails sent' }, { id: 'target', label: 'Targets added' }];
const TENANTS = [{ id: 'a', name: 'Acme' }, { id: 'b', name: 'Globex' }, { id: 'c', name: 'Initech' }];
const NOW = new Date(2026, 10, 24, 15, 0, 0).getTime();
const at = (h, m = 0, back = 0) => new Date(2026, 10, 24 - back, h, m, 0).toISOString();

test('digest: today counts by kind, tenant, person and hour; other days stay out', () => {
  const acts = [
    { at: at(9), tenant: 'a', user: 'Ada', kind: 'mail' },
    { at: at(9, 30), tenant: 'a', user: 'Ada', kind: 'target', n: 12, via: 'api' },
    { at: at(14), tenant: 'b', user: 'Ben', kind: 'mail' },
    { at: at(10, 0, 1), tenant: 'c', user: 'Cleo', kind: 'mail' },
    { at: at(11), tenant: 'a', user: 'Ada', kind: 'unknown-kind' },
  ];
  const d = digest(acts, KINDS, TENANTS, 'today', NOW);
  assert.equal(d.sum, 14);
  assert.deepEqual(d.total, { mail: 2, target: 12 });
  assert.deepEqual(d.active.map((t) => [t.name, t.sum, t.people]), [['Acme', 13, 1], ['Globex', 1, 1]]);
  assert.deepEqual(d.quiet, ['Initech']);
  assert.equal(d.persons, 2);
  assert.equal(d.people[0].api, 12);
  assert.equal(d.buckets[9].sum, 13);
  assert.equal(d.buckets[14].n.mail, 1);

  const w = digest(acts, KINDS, TENANTS, 'week', NOW);
  assert.equal(w.sum, 15);
  assert.equal(w.buckets.length, 7);
  assert.equal(w.buckets[5].sum, 1);
  assert.deepEqual(w.quiet, []);
});

test('ticker: newest first, repeats of one person within two minutes become one line', () => {
  const acts = [
    { at: at(9, 0), tenant: 'a', user: 'Ada', kind: 'target', label: 'x' },
    { at: at(9, 1), tenant: 'a', user: 'Ada', kind: 'target', label: 'y' },
    { at: at(9, 1), tenant: 'a', user: 'Ada', kind: 'target', label: 'y' },
    { at: at(9, 30), tenant: 'a', user: 'Ada', kind: 'target' },
    { at: at(9, 31), tenant: 'b', user: 'Ben', kind: 'mail' },
  ];
  const rows = ticker(acts);
  assert.deepEqual(rows.map((r) => [r.user, r.kind, r.n]), [['Ben', 'mail', 1], ['Ada', 'target', 1], ['Ada', 'target', 3]]);
  assert.deepEqual(rows[2].labels, ['y', 'x']);
});

test('feed: activity lines end up in the snapshot and go out live', async () => {
  const lines = [
    { t: 'hello', schema: 'activity-live/1', system: 'demo', kinds: KINDS },
    { t: 'tenants', tenants: TENANTS },
    { t: 'act', id: 1, at: at(9), tenant: 'a', user: 'Ada', kind: 'mail', label: 'Launch' },
    { t: 'act', id: 2, at: at(9, 5), tenant: 'a', user: 'Ada', kind: 'target', n: 3 },
    { t: 'act', id: 3, tenant: 'a' },
    { t: 'ready' },
  ];
  const script = `for (const l of ${JSON.stringify(lines.map((l) => JSON.stringify(l)))}) console.log(l); setTimeout(() => console.log(${JSON.stringify(JSON.stringify({ t: 'act', id: 4, at: at(10), tenant: 'b', user: 'Ben', kind: 'mail' }))}), 150); setTimeout(() => {}, 900);`;
  const sent = [];
  const u = new Usage('/nowhere', { send: (e, d) => sent.push([e, d]) });
  u.cfg = { command: [process.execPath, '-e', script] };
  u.start();
  await new Promise((r) => setTimeout(r, 800));
  const snap = u.peek();
  u.close();
  assert.equal(snap.status.state, 'live');
  assert.equal(snap.activity.acts.length, 3);
  assert.deepEqual(snap.activity.tenants, TENANTS);
  assert.equal(snap.activity.acts[1].n, 3);
  assert.deepEqual(sent.filter(([e]) => e === 'usage-act').flatMap(([, d]) => d.map((a) => a.id)), [4]);
  const s = summarize(snap, NOW);
  assert.deepEqual(s.activity, { actions: 5, people: 2, tenants: 2, top: [{ label: 'Targets added', n: 3 }, { label: 'Mails sent', n: 2 }] });
});

test('local-http feed: https origin from the allow list, an adapter by name, the token only from the local file', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'ao-act-'));
  mkdirSync(path.join(dir, 'crm'));
  writeFileSync(path.join(dir, 'crm', 'usage-feed.cjs'), '');
  const ok = buildFeed({ type: 'local-http', url: 'https://crm.example/some/path', script: 'crm' }, {}, ['https://crm.example'], dir);
  assert.deepEqual(ok.command.slice(1), [path.join(dir, 'crm', 'usage-feed.cjs'), 'https://crm.example']);
  assert.equal(ok.secret, 'https://crm.example');
  assert.match(buildFeed({ type: 'local-http', url: 'https://crm.example', script: 'crm' }, {}, [], dir).error, /not allowed/);
  assert.match(buildFeed({ type: 'local-http', url: 'http://crm.example', script: 'crm' }, {}, ['http://crm.example'], dir).error, /https/);
  assert.match(buildFeed({ type: 'local-http', url: 'https://crm.example', script: '../x' }, {}, ['https://crm.example'], dir).error, /adapter name/);
  assert.match(buildFeed({ type: 'local-http', url: 'https://crm.example', script: 'none' }, {}, ['https://crm.example'], dir).error, /no adapter/);

  const file = path.join(dir, 'secrets.json');
  writeFileSync(file, JSON.stringify({ 'https://crm.example': 'abc' }));
  assert.equal(feedSecret('https://crm.example', file), 'abc');
  assert.equal(feedSecret('https://other.example', file), null);
  assert.equal(feedSecret('https://crm.example', path.join(dir, 'missing.json')), null);
});
