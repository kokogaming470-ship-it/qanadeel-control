const L = require('./_lib');

const DEFAULT_SETTINGS = {
  adhkar: { defaultTarget: 33, morningCount: 1, eveningCount: 1 },
  tasbeeh: { target: 33, vibrate: true, sound: false },
  home: { sections: ['adhkar', 'tasbeeh', 'qibla', 'quran', 'alerts'] },
  custom: {},
};

module.exports = async (req, res) => {
  if (req.method === 'OPTIONS') return L.send(res, 200, { ok: true });
  if (req.method !== 'GET') return L.send(res, 405, { ok: false, error: 'method' });
  try {
    const v = Number((req.query && req.query.v) || 0);
    const [ann, latest, maintenanceRaw, settings] = await Promise.all([
      L.getAnnouncement(),
      L.latestPublished(),
      L.getState('maintenance', { on: false, until: null, message: '' }),
      L.getState('settings', DEFAULT_SETTINGS),
    ]);
    // Music is retired: it is always off, and the panel cannot turn it on.
    const music = false;
    // Maintenance must never hold after its end time: an expired window reads as off.
    const raw = maintenanceRaw || { on: false, until: null, message: '' };
    const expired = !!(raw.on && raw.until && Date.parse(raw.until) <= Date.now());
    if (expired) { try { await L.setState('maintenance', { on: false, until: null, message: '' }); } catch {} }
    const maintenance = expired
      ? { on: false, until: null, message: '' }
      : { on: !!raw.on, until: raw.until || null, message: raw.message || '' };
    const update = latest && Number(latest.version_code) > v
      ? {
          versionCode: latest.version_code,
          versionName: latest.version_name,
          size: latest.size,
          sha256: latest.sha256,
          url: latest.url,
          changelog: { new: latest.changelog_new || '', fixed: latest.changelog_fixed || '' },
          chunkSize: latest.chunk_size || null,
          chunks: Array.isArray(latest.chunks) ? latest.chunks : null,
        }
      : null;
    L.send(res, 200, {
      ok: true,
      music,
      announcement: ann,
      maintenance,
      settings: settings || DEFAULT_SETTINGS,
      update,
      serverTime: new Date().toISOString(),
    });
  } catch (e) { L.send(res, 500, { ok: false, error: String(e.message || e).slice(0, 200) }); }
};
