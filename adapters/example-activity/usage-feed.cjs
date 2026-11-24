// Example activity feed (schema activity-live/1) with made-up data, to copy for a system with tenants.
// One JSON object per line on stdout: hello with the kinds of action, the tenants, the actions of the
// last days, ready, and from then on every new action as it happens. A real feed asks your system
// read-only; with the feed type "local-http" it gets the origin as its argument and the token in
// AO_FEED_TOKEN. Try this one with a command:  { "command": ["node", "adapters/example-activity/usage-feed.cjs"] }
const out = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);

const KINDS = [
  { id: 'mail', label: 'Mails sent' },
  { id: 'campaign_new', label: 'Campaigns created' },
  { id: 'campaign_edit', label: 'Campaigns changed' },
  { id: 'target', label: 'Targets added' },
  { id: 'login', label: 'Logins' },
];
const TENANTS = [
  { id: 'acme', name: 'Acme Robotics', members: 4 }, { id: 'globex', name: 'Globex', members: 3 },
  { id: 'initech', name: 'Initech', members: 2 }, { id: 'umbrella', name: 'Umbrella Labs', members: 2 },
];
const PEOPLE = [['Ada Example', 'acme'], ['Ben Sample', 'acme'], ['Cleo Demo', 'globex'], ['Dan Placeholder', 'globex'], ['Eve Mock', 'initech']];
const CAMPAIGNS = ['Spring launch', 'Trade fair follow-up', 'Reactivation', 'Partner webinar'];
const WEIGHT = [5, 1, 3, 6, 1];

let id = 0;
let seed = 7;
const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
function act(at) {
  let r = rnd() * WEIGHT.reduce((s, w) => s + w, 0);
  const kind = KINDS[WEIGHT.findIndex((w) => (r -= w) < 0)].id;
  const [user, tenant] = PEOPLE[Math.floor(rnd() * rnd() * PEOPLE.length)];
  out({ t: 'act', id: ++id, at: new Date(at).toISOString(), tenant, user, kind, via: rnd() < 0.2 ? 'api' : 'ui',
    label: kind.startsWith('campaign') || kind === 'mail' ? CAMPAIGNS[Math.floor(rnd() * CAMPAIGNS.length)] : null });
}

out({ t: 'hello', schema: 'activity-live/1', system: 'example', kinds: KINDS });
out({ t: 'tenants', tenants: TENANTS });
const now = Date.now();
for (let t = now - 7 * 86_400_000; t < now; t += 600_000 + rnd() * 2_400_000) {
  const h = new Date(t).getHours();
  if (h >= 8 && h < 19) act(t);
}
out({ t: 'ready' });
setInterval(() => act(Date.now()), 6000);
