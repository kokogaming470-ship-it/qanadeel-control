const L = require('./_lib');
module.exports = async (req, res) => {
  if (req.method === 'OPTIONS') return L.send(res, 200, { ok: true });
  try {
    const versions = await L.getVersions();
    const l = versions && versions.length ? versions[0] : null;
    L.send(res, 200, l
      ? { versionCode: l.version_code, versionName: l.version_name, size: l.size, sha256: l.sha256, url: l.url }
      : { versionCode: 0, versionName: '', size: 0, sha256: '', url: '' });
  } catch (e) { L.send(res, 500, { ok: false, error: String(e.message || e).slice(0, 200) }); }
};
