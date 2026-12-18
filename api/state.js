const L = require('./_lib');
module.exports = async (req, res) => {
  if (req.method === 'OPTIONS') return L.send(res, 200, { ok: true });
  if (!L.requireAdmin(req, res)) return;
  try {
    const [music, ann, versions, devices, cfg, maintenance] = await Promise.all([
      L.getMusic(), L.getAnnouncement(), L.getVersions(),
      L.rest('devices?select=*&order=last_seen.desc&limit=200'), L.getAi(),
      L.getState('maintenance', { on: false, until: null, message: '' }),
    ]);
    const now = Date.now();
    const active = (h) => (devices || []).filter((d) => now - Date.parse(d.last_seen) < h * 3600 * 1000).length;
    L.send(res, 200, {
      ok: true, music, announcement: ann, versions: versions || [],
      maintenance: { on: !!(maintenance && maintenance.on), until: (maintenance && maintenance.until) || null, message: (maintenance && maintenance.message) || '' },
      devices: (devices || []).map((d) => ({ id: d.id, version: d.version, name: d.name, first_seen: d.first_seen, last_seen: d.last_seen })),
      counts: { total: (devices || []).length, active24h: active(24), active7d: active(24 * 7) },
      ai: cfg
        ? {
            configured: !!cfg.key, provider: cfg.provider, model: cfg.model,
            masked: cfg.key ? `${String(cfg.key).slice(0, 4)}...${String(cfg.key).slice(-4)}` : '',
            dailyCap: cfg.dailyCap || 300, todayUsage: await L.usageToday(),
          }
        : { configured: false, dailyCap: 300, todayUsage: 0 },
    });
  } catch (e) { L.send(res, 500, { ok: false, error: String(e.message || e).slice(0, 200) }); }
};
