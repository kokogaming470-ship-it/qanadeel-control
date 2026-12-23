const L = require('./_lib');
const crypto = require('node:crypto');

module.exports = async (req, res) => {
  if (req.method === 'OPTIONS') return L.send(res, 200, { ok: true });
  if (req.method !== 'POST') return L.send(res, 405, { ok: false, error: 'method' });
  if (!L.requireAdmin(req, res)) return;
  try {
    const b = await L.readBody(req);
    const type = String(b.type || '');

    if (type === 'maintenance') {
      if (b.on === true && b.until && Date.parse(b.until) <= Date.now()) {
        return L.send(res, 400, { ok: false, error: 'until_in_past' });
      }
      const on = !!b.on;
      const until = b.until ? String(b.until) : null;
      const message = String(b.message || '').slice(0, 300);
      if (until && isNaN(Date.parse(until))) return L.send(res, 400, { ok: false, error: 'bad_time' });
      const m = { on, until: on ? until : null, message };
      await L.setState('maintenance', m);
      return L.send(res, 200, { ok: true, maintenance: m });
    }

    if (type === 'announce') {
      const text = String(b.text || '').trim().slice(0, 500);
      if (!text) {
        await L.rest('app_state?k=eq.announcement', { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
        return L.send(res, 200, { ok: true, announcement: null });
      }
      const ann = { id: crypto.randomUUID(), text, at: new Date().toISOString() };
      await L.setState('announcement', ann);
      return L.send(res, 200, { ok: true, announcement: ann });
    }

    if (type === 'settings.set') {
      const cur = (await L.getState('settings', null)) || {};
      const next = Object.assign({}, cur);
      const patch = b.settings || {};
      if (patch.adhkar && typeof patch.adhkar === 'object') next.adhkar = Object.assign({}, cur.adhkar || {}, patch.adhkar);
      if (patch.tasbeeh && typeof patch.tasbeeh === 'object') next.tasbeeh = Object.assign({}, cur.tasbeeh || {}, patch.tasbeeh);
      if (patch.home && Array.isArray(patch.home.sections)) next.home = { sections: patch.home.sections.map(String).slice(0, 20) };
      if (patch.custom && typeof patch.custom === 'object') next.custom = patch.custom;
      await L.setState('settings', next);
      return L.send(res, 200, { ok: true, settings: next });
    }

    if (type === 'version.add') {
      const code = Number(b.versionCode);
      if (!code || !b.url) return L.send(res, 400, { ok: false, error: 'bad_input' });
      await L.rest('versions?on_conflict=version_code', {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify([{
          version_code: code,
          version_name: String(b.versionName || code),
          size: Number(b.size) || 0,
          sha256: String(b.sha256 || ''),
          url: String(b.url),
          changelog_new: String(b.changelogNew || '').slice(0, 1000),
          changelog_fixed: String(b.changelogFixed || '').slice(0, 1000),
          chunk_size: Number(b.chunkSize) || null,
          chunks: Array.isArray(b.chunks) ? b.chunks.map(String).slice(0, 500) : null,
          draft: true,
          created_at: new Date().toISOString(),
        }]),
      });
      return L.send(res, 200, { ok: true, versions: await L.getVersions() });
    }

    if (type === 'version.publish') {
      const code = Number(b.versionCode);
      if (!code) return L.send(res, 400, { ok: false, error: 'bad_input' });
      await L.rest(`versions?version_code=eq.${code}`, {
        method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ draft: false }),
      });
      return L.send(res, 200, { ok: true, versions: await L.getVersions() });
    }

    if (type === 'version.delete') {
      const code = Number(b.versionCode);
      if (!code) return L.send(res, 400, { ok: false, error: 'bad_input' });
      await L.rest(`versions?version_code=eq.${code}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
      return L.send(res, 200, { ok: true, versions: await L.getVersions() });
    }

    if (type === 'version.deleteLast') {
      const versions = await L.getVersions();
      if (!versions || !versions.length) return L.send(res, 400, { ok: false, error: 'none' });
      await L.rest(`versions?version_code=eq.${versions[0].version_code}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
      return L.send(res, 200, { ok: true, versions: await L.getVersions() });
    }

    if (type === 'ai.set') {
      const cur = (await L.getAi()) || null;
      const key = String(b.key || '') || (cur && cur.key) || '';
      if (!key) return L.send(res, 400, { ok: false, error: 'bad_input' });
      const cfg = { provider: String(b.provider || 'gemini'), model: String(b.model || ''), key, dailyCap: Number(b.dailyCap) || 300 };
      await L.setState('ai', cfg);
      return L.send(res, 200, { ok: true, model: cfg.model });
    }
    if (type === 'ai.key.add') {
      const provider = String(b.provider || 'gemini').toLowerCase();
      const key = String(b.key || '').trim();
      if (!key) return L.send(res, 400, { ok: false, error: 'bad_input' });
      await L.rest('ai_keys', {
        method: 'POST', headers: { Prefer: 'return=minimal' },
        body: JSON.stringify([{
          provider,
          label: String(b.label || '').slice(0, 60) || null,
          key,
          daily_limit: Number(b.dailyLimit) || 300,
          used_today: 0,
          used_on: new Date().toISOString().slice(0, 10),
          state: 'active',
        }]),
      });
      const keys = (await L.listAiKeys(provider)).map((k) => ({ ...k, key: undefined, masked: String(k.key).slice(0, 6) + '...' }));
      return L.send(res, 200, { ok: true, keys });
    }
    if (type === 'ai.key.del') {
      const id = String(b.id || '');
      if (!id) return L.send(res, 400, { ok: false, error: 'bad_input' });
      await L.rest(`ai_keys?id=eq.${encodeURIComponent(id)}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
      return L.send(res, 200, { ok: true });
    }
    if (type === 'ai.key.reset') {
      const id = String(b.id || '');
      if (!id) return L.send(res, 400, { ok: false, error: 'bad_input' });
      await L.rest(`ai_keys?id=eq.${encodeURIComponent(id)}`, {
        method: 'PATCH', headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({ state: 'active', used_today: 0, used_on: new Date().toISOString().slice(0, 10) }),
      });
      return L.send(res, 200, { ok: true });
    }
    if (type === 'ai.keys') {
      const rows = await L.listAiKeys(null);
      return L.send(res, 200, {
        ok: true,
        keys: rows.map((k) => ({
          id: k.id, provider: k.provider, label: k.label,
          masked: String(k.key || '').slice(0, 6) + '...',
          daily_limit: k.daily_limit, used_today: k.used_today, used_on: k.used_on,
          pct: Math.round(((k.used_today || 0) / Math.max(1, k.daily_limit || 300)) * 100),
          state: k.state, last_used: k.last_used,
        })),
        events: await L.aiEvents(20),
      });
    }
    if (type === 'ai.events') {
      return L.send(res, 200, { ok: true, events: await L.aiEvents(Number(b.limit) || 50) });
    }
    if (type === 'ai.model') {
      const cur = await L.getAi();
      if (!cur || !cur.key) return L.send(res, 400, { ok: false, error: 'ai_not_configured' });
      cur.model = String(b.model || '').trim();
      await L.setState('ai', cur);
      return L.send(res, 200, { ok: true, model: cur.model });
    }
    if (type === 'ai.clear') {
      await L.rest('app_state?k=eq.ai', { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
      return L.send(res, 200, { ok: true });
    }
    if (type === 'ai.cap') {
      const cfg = (await L.getAi()) || { provider: 'gemini', model: '', key: '' };
      cfg.dailyCap = Number(b.dailyCap) || 300;
      await L.setState('ai', cfg);
      return L.send(res, 200, { ok: true });
    }
    L.send(res, 400, { ok: false, error: 'unknown_action' });
  } catch (e) { L.send(res, 500, { ok: false, error: String(e.message || e).slice(0, 200) }); }
};
