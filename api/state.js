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
    const [music, ann, versions, devices, cfg, maintenance, settings] = await Promise.all([
      L.getMusic(), L.getAnnouncement(), L.getVersions(),
      L.rest('devices?select=*&order=last_seen.desc&limit=200'), L.getAi(),
      L.getState('maintenance', { on: false, until: null, message: '' }),
      L.getState('settings', DEFAULT_SETTINGS),
    ]);
    const now = Date.now();
    const active = (h) => (devices || []).filter((d) => now - Date.parse(d.last_seen) < h * 3600 * 1000).length;
    L.send(res, 200, {
      ok: true, music, announcement: ann,
      maintenance: {
        on: !!(maintenance && maintenance.on),
        until: (maintenance && maintenance.until) || null,
        message: (maintenance && maintenance.message) || '',
      },
      settings: settings || DEFAULT_SETTINGS,
      versions: versions || [],
      devices: (devices || []).map((d) => ({ id: d.id, version: d.version, name: d.name, first_seen: d.first_seen, last_seen: d.last_seen })),
      counts: { total: (devices || []).length, active24h: active(24), active7d: active(24 * 7) },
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
