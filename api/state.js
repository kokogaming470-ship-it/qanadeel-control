const L = require('./_lib');

const DEFAULT_SETTINGS = {
  adhkar: { defaultTarget: 33, morningCount: 1, eveningCount: 1 },
  tasbeeh: { target: 33, vibrate: true, sound: false },
  home: { sections: ['adhkar', 'tasbeeh', 'qibla', 'quran', 'alerts'] },
  custom: {},
};

module.exports = async (req, res) => {
  if (req.method === 'OPTIONS') return L.send(res, 200, { ok: true });
  if (!L.requireAdmin(req, res)) return;
  try {
    const [ann, versions, devices, cfg, maintenanceRaw, settings] = await Promise.all([
      L.getAnnouncement(), L.getVersions(),
      L.rest('devices?select=*&order=last_seen.desc&limit=200'), L.getAi(),
      L.getState('maintenance', { on: false, until: null, message: '' }),
      L.getState('settings', DEFAULT_SETTINGS),
    ]);
    const music = false;
    const raw = maintenanceRaw || { on: false, until: null, message: '' };
    const expired = !!(raw.on && raw.until && Date.parse(raw.until) <= Date.now());
    if (expired) { try { await L.setState('maintenance', { on: false, until: null, message: '' }); } catch {} }
    const now = Date.now();
    const real = (devices || []).filter(L.isRealDevice);
    const active = (h) => real.filter((d) => now - Date.parse(d.last_seen) < h * 3600 * 1000).length;
    L.send(res, 200, {
      ok: true, music, announcement: ann,
      maintenance: {
        on: !!(raw.on && !expired),
        until: expired ? null : (raw.until || null),
        message: expired ? '' : (raw.message || ''),
        expired,
      },
      settings: settings || DEFAULT_SETTINGS,
      versions: versions || [],
      devices: real.map((d) => ({ id: d.id, version: d.version, name: d.name, first_seen: d.first_seen, last_seen: d.last_seen })),
      counts: { total: real.length, active24h: active(24), active7d: active(24 * 7) },
      keys: await L.listAiKeys(null).then((rows) => rows.map((k) => ({
        provider: k.provider,
        label: k.label,
        masked: String(k.key || '').slice(0, 6) + '...',
        dailyCap: k.daily_limit,
        todayUsage: k.used_today,
        state: k.state,
        lastUsed: k.last_used,
      }))),
      aiAutoNotify: await L.getState('aiAutoNotify', false),
      ai: cfg
        ? {
            configured: !!cfg.key, provider: cfg.provider, model: cfg.model,
            masked: cfg.key ? `${String(cfg.key).slice(0, 6)}...` : '',
            dailyCap: cfg.dailyCap || 300, todayUsage: await L.usageToday(),
          }
        : { configured: false, dailyCap: 300, todayUsage: 0 },
    });
  } catch (e) { L.send(res, 500, { ok: false, error: String(e.message || e).slice(0, 200) }); }
};
