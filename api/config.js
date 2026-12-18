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
    const [music, ann, latest, maintenance, settings] = await Promise.all([
      L.getMusic(),
      L.getAnnouncement(),
      L.latestPublished(),
      L.getState('maintenance', { on: false, until: null, message: '' }),
      L.getState('settings', DEFAULT_SETTINGS),
    ]);
    const update = latest && Number(latest.version_code) > v
      ? {
          versionCode: latest.version_code,
          versionName: latest.version_name,
          size: latest.size,
          sha256: latest.sha256,
          url: latest.url,
          changelog: { new: latest.changelog_new || '', fixed: latest.changelog_fixed || '' },
        }
      : null;
    L.send(res, 200, {
      ok: true,
      music,
      announcement: ann,
      maintenance: {
        on: !!(maintenance && maintenance.on),
        until: (maintenance && maintenance.until) || null,
        message: (maintenance && maintenance.message) || '',
      },
      settings: settings || DEFAULT_SETTINGS,
      update,
      serverTime: new Date().toISOString(),
    });
  } catch (e) { L.send(res, 500, { ok: false, error: String(e.message || e).slice(0, 200) }); }
};
