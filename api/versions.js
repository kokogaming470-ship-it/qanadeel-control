const L = require('./_lib');

// Version control endpoint for the panel and for other control apps.
// GET  /api/versions            -> every version row, newest first
// POST /api/versions {op, ...}  -> op: add | publish | unpublish | delete
module.exports = async (req, res) => {
  if (req.method === 'OPTIONS') return L.send(res, 200, { ok: true });
  if (!L.requireAdmin(req, res)) return;
  try {
    if (req.method === 'GET') {
      return L.send(res, 200, { ok: true, versions: await L.getVersions(), latest: await L.latestPublished() });
    }
    if (req.method !== 'POST') return L.send(res, 405, { ok: false, error: 'method' });
    const b = await L.readBody(req);
    const op = String(b.op || '');
    const code = Number(b.versionCode);

    if (op === 'add') {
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
          draft: b.draft !== false,
          created_at: new Date().toISOString(),
        }]),
      });
    } else if (op === 'publish' || op === 'unpublish' || op === 'delete') {
      if (!code) return L.send(res, 400, { ok: false, error: 'bad_input' });
      const q = `versions?version_code=eq.${code}`;
      if (op === 'delete') {
        await L.rest(q, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
      } else {
        await L.rest(q, {
          method: 'PATCH', headers: { Prefer: 'return=minimal' },
          body: JSON.stringify({ draft: op === 'unpublish' }),
        });
      }
    } else {
      return L.send(res, 400, { ok: false, error: 'unknown_op' });
    }
    return L.send(res, 200, { ok: true, versions: await L.getVersions(), latest: await L.latestPublished() });
  } catch (e) {
    L.send(res, 500, { ok: false, error: String(e.message || e).slice(0, 200) });
  }
};
