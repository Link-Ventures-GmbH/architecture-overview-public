// Activity view: what people do in a system with tenants, today or over the last seven days.
// Numbers on top, tenants and the course of the day as stacked bars by kind of action, the people
// behind them, and on the right the live list. Data from an activity-live/1 feed (src/usage.js).

const PALETTE = ['#FF6A2B', '#6FE3FF', '#5CF0B4', '#A08CFF', '#FFC24B', '#FF7B93', '#B9C4E2', '#7F8DB3'];
const DAY = 86_400_000;
const MERGE_MS = 120_000; // one person doing the same thing again within two minutes is one line

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtN = (n) => (n >= 1e4 ? `${Math.round(n / 1e3)}k` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : String(Math.round(n || 0)));
const clock = (iso) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const dayKey = (t) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
function ago(iso) {
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  return s < 60 ? 'just now' : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 86400 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} d ago`;
}

/** The numbers behind the view; kept apart from the page so it can be tested. */
export function digest(acts, kinds, tenants, range, now = Date.now()) {
  const today = dayKey(now);
  const days = [];
  for (let i = range === 'week' ? 6 : 0; i >= 0; i--) days.push(dayKey(now - i * DAY));
  const inRange = acts.filter((a) => days.includes(dayKey(a.at)));
  const zero = () => Object.fromEntries(kinds.map((k) => [k.id, 0]));
  const total = zero();
  const byTenant = new Map();
  const byUser = new Map();
  const buckets = range === 'week'
    ? days.map((d) => ({ key: d, label: new Date(`${d}T12:00:00`).toLocaleDateString([], { weekday: 'short' }), n: zero(), sum: 0 }))
    : Array.from({ length: 24 }, (_, h) => ({ key: h, label: String(h).padStart(2, '0'), n: zero(), sum: 0 }));
  for (const a of inRange) {
    const n = a.n || 1;
    if (!(a.kind in total)) continue;
    total[a.kind] += n;
    const b = range === 'week' ? buckets[days.indexOf(dayKey(a.at))] : buckets[new Date(a.at).getHours()];
    b.n[a.kind] += n; b.sum += n;
    if (a.tenant) {
      const t = byTenant.get(a.tenant) || { id: a.tenant, n: zero(), sum: 0, people: new Set(), last: a.at };
      t.n[a.kind] += n; t.sum += n; if (a.user) t.people.add(a.user); if (a.at > t.last) t.last = a.at;
      byTenant.set(a.tenant, t);
    }
    if (a.user) {
      const key = `${a.user}\n${a.tenant || ''}`;
      const u = byUser.get(key) || { name: a.user, tenant: a.tenant, n: zero(), sum: 0, last: a.at, api: 0 };
      u.n[a.kind] += n; u.sum += n; if (a.at > u.last) u.last = a.at; if (a.via === 'api') u.api += n;
      byUser.set(key, u);
    }
  }
  const name = new Map(tenants.map((t) => [t.id, t.name]));
  const active = [...byTenant.values()].map((t) => ({ ...t, name: name.get(t.id) || t.id, people: t.people.size })).sort((a, b) => b.sum - a.sum);
  const quiet = tenants.filter((t) => !byTenant.has(t.id)).map((t) => t.name).sort((a, b) => a.localeCompare(b));
  const people = [...byUser.values()].map((u) => ({ ...u, tenantName: name.get(u.tenant) || u.tenant || '' })).sort((a, b) => b.sum - a.sum);
  return {
    today, total, sum: Object.values(total).reduce((s, n) => s + n, 0), buckets, active, quiet, people,
    persons: new Set(people.map((p) => p.name)).size,
  };
}

/** The live list: newest first, repeats of one person merged into one line with a count. */
export function ticker(acts, limit = 60) {
  const out = [];
  for (let i = acts.length - 1; i >= 0 && out.length < limit; i--) {
    const a = acts[i];
    const last = out[out.length - 1];
    if (last && last.user === a.user && last.kind === a.kind && last.tenant === a.tenant && Date.parse(last.first) - Date.parse(a.at) < MERGE_MS) {
      last.n += a.n || 1; last.first = a.at;
      if (a.label && !last.labels.includes(a.label)) last.labels.push(a.label);
    } else out.push({ at: a.at, first: a.at, user: a.user, tenant: a.tenant, kind: a.kind, via: a.via, n: a.n || 1, labels: a.label ? [a.label] : [] });
  }
  return out;
}

export function createActivityView() {
  const st = { visible: false, status: null, kinds: [], tenants: [], acts: [], timer: null, raf: 0,
    range: (() => { try { return localStorage.getItem('ao-acrange') || 'today'; } catch { return 'today'; } })() };
  const stage = $('ac-stage');
  const color = (id) => { const i = st.kinds.findIndex((k) => k.id === id); return st.kinds[i]?.color || PALETTE[i % PALETTE.length] || PALETTE[7]; };
  const label = (id) => st.kinds.find((k) => k.id === id)?.label || id;
  const tenantName = (id) => st.tenants.find((t) => t.id === id)?.name || id || '';

  function setSnapshot(u) {
    st.status = u?.status || null;
    st.kinds = u?.activity?.kinds || [];
    st.tenants = u?.activity?.tenants || [];
    st.acts = [...(u?.activity?.acts || [])].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
    if (st.visible) render();
  }
  function onStatus(s) { st.status = s; if (st.visible) renderStatus(); }
  function onTenants(t) { st.tenants = t || []; later(); }
  function onActs(list) {
    for (const a of list) st.acts.push(a);
    if (st.acts.length > 10_000) st.acts.splice(0, st.acts.length - 10_000);
    later();
  }
  function later() { if (st.visible && !st.raf) st.raf = requestAnimationFrame(() => { st.raf = 0; render(); }); }

  // one stacked bar: segments by kind, widths as a share of `of`
  const stack = (n, of) => st.kinds.filter((k) => n[k.id]).map((k) => `<i style="width:${(n[k.id] / of) * 100}%;background:${color(k.id)}" title="${esc(label(k.id))}: ${n[k.id]}"></i>`).join('');
  const chips = (n, max = 4) => st.kinds.filter((k) => n[k.id]).sort((a, b) => n[b.id] - n[a.id]).slice(0, max)
    .map((k) => `<span class="ac-chip"><i style="background:${color(k.id)}"></i>${fmtN(n[k.id])} ${esc(label(k.id).toLowerCase())}</span>`).join('');

  function renderStatus() {
    const s = st.status || {};
    const state = s.state || 'off';
    $('ac-status').innerHTML = `<span class="us-state st-${esc(state)}"><i></i>${esc(state)}</span><b>${esc(s.system || 'Feed')}</b>`
      + (s.error && state !== 'live' ? `<small>${esc(String(s.error).slice(0, 140))} · next try within a minute</small>` : s.since ? `<small>since ${esc(clock(s.since))}</small>` : '');
  }

  function render() {
    renderStatus();
    const d = digest(st.acts, st.kinds, st.tenants, st.range);
    const when = st.range === 'week' ? 'in 7 days' : 'today';
    for (const b of stage.querySelectorAll('[data-acrange]')) b.setAttribute('aria-pressed', String(b.dataset.acrange === st.range));

    // numbers: the total, who and where, then the kinds in the feed's order
    const kpi = (n, text, c) => `<div class="ac-kpi"><b${c ? ` style="color:${c}"` : ''}>${fmtN(n)}</b><span>${esc(text)}</span></div>`;
    $('ac-kpis').innerHTML = kpi(d.sum, `actions ${when}`) + kpi(d.persons, 'people active') + kpi(d.active.length, `of ${st.tenants.length || d.active.length} tenants active`)
      + st.kinds.map((k) => kpi(d.total[k.id], k.label, color(k.id))).join('');

    // tenants
    const top = Math.max(1, ...d.active.map((t) => t.sum));
    $('ac-tenants-meta').textContent = d.active.length ? `${d.active.length} active ${when}` : `nothing ${when}`;
    $('ac-tenants').innerHTML = (d.active.map((t) => `<li class="ac-row">
        <div class="ac-row-head"><b>${esc(t.name)}</b><span>${fmtN(t.sum)} · ${t.people} ${t.people === 1 ? 'person' : 'people'} · ${esc(ago(t.last))}</span></div>
        <div class="ac-bar" style="width:${Math.max(4, (t.sum / top) * 100)}%">${stack(t.n, t.sum)}</div>
        <div class="ac-chips">${chips(t.n)}</div></li>`).join('') || `<li class="ac-empty">No tenant has done anything ${when}.</li>`)
      + (d.quiet.length ? `<li class="ac-quiet"><span>Quiet ${when}</span>${esc(d.quiet.join(' · '))}</li>` : '');

    // the course of the day (or of the week)
    let cols = d.buckets;
    if (st.range !== 'week') {
      const used = cols.filter((b) => b.sum).map((b) => b.key);
      const from = Math.min(7, ...used), to = Math.max(19, new Date().getHours(), ...used);
      cols = cols.slice(from, to + 1);
    }
    const peak = Math.max(1, ...cols.map((b) => b.sum));
    const nowKey = st.range === 'week' ? d.today : new Date().getHours();
    $('ac-chart-title').textContent = st.range === 'week' ? 'Through the week' : 'Through the day';
    $('ac-chart-meta').textContent = `busiest ${st.range === 'week' ? 'day' : 'hour'}: ${fmtN(peak === 1 && !d.sum ? 0 : peak)}`;
    $('ac-chart').innerHTML = cols.map((b) => `<div class="ac-col${b.key === nowKey ? ' cur' : ''}" title="${esc(b.label)}${st.range === 'week' ? '' : ':00'} · ${b.sum}">
        <span class="ac-col-n">${b.sum ? fmtN(b.sum) : ''}</span>
        <div class="ac-col-bar" style="height:${(b.sum / peak) * 100}%">${st.kinds.filter((k) => b.n[k.id]).map((k) => `<i style="flex:${b.n[k.id]};background:${color(k.id)}"></i>`).join('')}</div>
        <span class="ac-col-l">${esc(b.label)}</span></div>`).join('');
    $('ac-legend').innerHTML = st.kinds.map((k) => `<span class="ac-chip"><i style="background:${color(k.id)}"></i>${esc(k.label)}</span>`).join('');

    // people
    const best = Math.max(1, ...d.people.map((p) => p.sum));
    $('ac-people-meta').textContent = d.people.length ? `${d.persons} active ${when}` : '';
    $('ac-people').innerHTML = d.people.slice(0, 40).map((p) => `<li class="ac-person${Date.now() - Date.parse(p.last) < MERGE_MS ? ' on' : ''}">
        <div class="ac-row-head"><b>${esc(p.name)}</b><span>${esc(p.tenantName)}</span></div>
        <div class="ac-bar" style="width:${Math.max(4, (p.sum / best) * 100)}%">${stack(p.n, p.sum)}</div>
        <div class="ac-chips">${chips(p.n, 3)}<span class="ac-chip dim">${p.api ? `${fmtN(p.api)} via API · ` : ''}${esc(ago(p.last))}</span></div></li>`).join('')
      || `<li class="ac-empty">Nobody was active ${when}.</li>`;

    // the live list keeps running over midnight: it shows the latest, whatever the range
    $('ac-ticker').innerHTML = ticker(st.acts).map((r) => `<li class="ac-tick">
        <span class="ac-tick-t">${esc(dayKey(r.at) === d.today ? clock(r.at) : new Date(r.at).toLocaleDateString([], { weekday: 'short' }))}</span>
        <i style="background:${color(r.kind)}"></i>
        <div><b>${esc(r.user || 'Someone')}</b> <span>${esc(tenantName(r.tenant))}</span>
          <p>${esc(label(r.kind))}${r.n > 1 ? ` <em>×${fmtN(r.n)}</em>` : ''}${r.via === 'api' ? ' <em>via API</em>' : ''}${r.labels.length ? ` · ${esc(r.labels.slice(0, 2).join(', '))}${r.labels.length > 2 ? ` +${r.labels.length - 2}` : ''}` : ''}</p></div></li>`).join('')
      || '<li class="ac-empty">Nothing yet.</li>';
  }

  for (const b of stage.querySelectorAll('[data-acrange]')) {
    b.addEventListener('click', () => { st.range = b.dataset.acrange; try { localStorage.setItem('ao-acrange', st.range); } catch { /* private window */ } render(); });
  }

  function show() {
    st.visible = true;
    stage.hidden = false;
    document.body.dataset.usage = 'activity';
    render();
    clearInterval(st.timer);
    st.timer = setInterval(render, 30_000); // "x min ago" and the hour marker age without new actions
  }
  function hide() {
    st.visible = false;
    stage.hidden = true;
    delete document.body.dataset.usage;
    clearInterval(st.timer);
  }

  return { setSnapshot, onStatus, onTenants, onActs, show, hide };
}
