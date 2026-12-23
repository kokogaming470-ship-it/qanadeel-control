const L = require('./_lib');

// Usage tracking per device, aggregated (no per-pulse rows).
// POST { d, open:true, v }      -> counts an app open
// POST { d, sec: 120, v }       -> adds active seconds
// GET                           -> admin: every device with engagement fields
module.exports = async (req, res) => {
  if (req.method === 'OPTIONS') return L.send(res, 200, { ok: true });
  try {
    if (req.method === 'GET') {
      if (!L.requireAdmin(req, res)) return;
      const rows = ((await L.rest('devices?select=*&order=last_open_at.desc.nullslast&limit=500')) || [])
        .filter((d) => Number(d.version || 0) > 0);
      const now = Date.now();
      const devices = rows.map((d) => {
        const lastOpen = d.last_open_at || d.last_seen || null;
        const activeSeconds = Number(d.active_seconds || 0);
        const openCount = Number(d.open_count || 0);
        const days = lastOpen ? (now - Date.parse(lastOpen)) / 86400000 : Infinity;
        return {
          id: d.id,
          name: d.name || null,
          versionCode: d.version || 0,
          firstSeenAt: d.first_seen || null,
          lastSeenAt: d.last_seen || null,
          lastOpenAt: lastOpen,
          totalOpenCount: openCount,
          totalActiveSeconds: activeSeconds,
          engaged: days <= 7 && activeSeconds >= 300,
        };
      });
      return L.send(res, 200, {
        ok: true,
        count: devices.length,
        engaged: devices.filter((d) => d.engaged).length,
        devices,
      });
    }
    if (req.method !== 'POST') return L.send(res, 405, { ok: false, error: 'method' });
    const b = await L.readBody(req);
    const id = String(b.d || '').slice(0, 64);
    if (!id) return L.send(res, 400, { ok: false, error: 'no_device' });

    const now = new Date().toISOString();
    const rows = (await L.rest(`devices?id=eq.${encodeURIComponent(id)}&select=id,open_count,active_seconds`)) || [];
    if (!rows.length) {
      await L.rest('devices', {
        method: 'POST', headers: { Prefer: 'return=minimal' },
        body: JSON.stringify([{
          id,
          version: Number(b.v) || 0,
          first_seen: now,
          last_seen: now,
          last_open_at: b.open ? now : null,
          open_count: b.open ? 1 : 0,
          active_seconds: Math.max(0, Math.min(86400, Number(b.sec) || 0)),
        }]),
      });
      return L.send(res, 200, { ok: true, openCount: b.open ? 1 : 0, activeSeconds: Number(b.sec) || 0 });
    }
    const cur = rows[0];
    const patch = { last_seen: now };
    if (Number(b.v)) patch.version = Number(b.v);
    if (b.open) {
      patch.open_count = Number(cur.open_count || 0) + 1;
      patch.last_open_at = now;
    }
    const addSec = Math.max(0, Math.min(86400, Number(b.sec) || 0));
    if (addSec) patch.active_seconds = Number(cur.active_seconds || 0) + addSec;
    await L.rest(`devices?id=eq.${encodeURIComponent(id)}`, {
      method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify(patch),
    });
    return L.send(res, 200, {
      ok: true,
      openCount: patch.open_count !== undefined ? patch.open_count : Number(cur.open_count || 0),
      activeSeconds: patch.active_seconds !== undefined ? patch.active_seconds : Number(cur.active_seconds || 0),
    });
  } catch (e) {
    L.send(res, 500, { ok: false, error: String(e.message || e).slice(0, 200) });
  }
};
