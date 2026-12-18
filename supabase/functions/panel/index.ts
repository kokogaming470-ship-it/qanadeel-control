// Qanadeel control panel API — one Supabase edge function, no external imports.
// Public routes: config, heartbeat, update, ai. Admin routes: login, state, action.
const SB_URL = Deno.env.get("SUPABASE_URL")!;
const SRK = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ADMIN_PASSWORD = Deno.env.get("ADMIN_PASSWORD") || "";
const SECRET = Deno.env.get("SESSION_SECRET") || "change-me";

const CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type, authorization",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Cache-Control": "no-store",
};
const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { ...CORS, "content-type": "application/json; charset=utf-8" },
  });

const enc = new TextEncoder();
const b64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

async function hmac(data: string, key: string): Promise<string> {
  const k = await crypto.subtle.importKey("raw", enc.encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64url(new Uint8Array(await crypto.subtle.sign("HMAC", k, enc.encode(data))));
}
async function sha256hex(s: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", enc.encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
function eqConst(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let out = 0;
  for (let i = 0; i < a.length; i++) out |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return out === 0;
}

// ---------- database (PostgREST with the service role key) ----------
async function rest(path: string, init: RequestInit = {}) {
  const r = await fetch(`${SB_URL}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: SRK,
      Authorization: `Bearer ${SRK}`,
      "content-type": "application/json",
      ...((init.headers as Record<string, string>) || {}),
    },
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`db ${r.status} ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : null;
}
async function getState(k: string, fallback: unknown) {
  const rows = await rest(`app_state?k=eq.${encodeURIComponent(k)}&select=v`);
  return rows && rows.length ? rows[0].v : fallback;
}
async function setState(k: string, v: unknown) {
  await rest("app_state?on_conflict=k", {
    method: "POST",
    headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify([{ k, v, updated_at: new Date().toISOString() }]),
  });
}
const getMusic = async () => (await getState("music", { on: true })).on !== false;
const getAnnouncement = () => getState("announcement", null);
const getAi = () => getState("ai", null);
const getVersions = () => rest("versions?select=*&order=version_code.desc&limit=50");

async function touchDevice(id: string, version: number, name: string) {
  const now = new Date().toISOString();
  const rows = await rest(`devices?id=eq.${encodeURIComponent(id)}&select=first_seen`);
  if (rows && rows.length) {
    await rest(`devices?id=eq.${encodeURIComponent(id)}`, {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ version: version || 0, name: name || null, last_seen: now }),
    });
  } else {
    await rest("devices", {
      method: "POST",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify([{ id, version: version || 0, name: name || null, first_seen: now, last_seen: now }]),
    });
  }
}

async function bumpUsage(day: string, device: string) {
  const rows = await rest(`ai_usage?day=eq.${day}&device_id=eq.${encodeURIComponent(device)}&select=count`);
  if (rows && rows.length) {
    await rest(`ai_usage?day=eq.${day}&device_id=eq.${encodeURIComponent(device)}`, {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ count: rows[0].count + 1 }),
    });
  } else {
    await rest("ai_usage", {
      method: "POST",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify([{ day, device_id: device, count: 1 }]),
    });
  }
}
async function usageToday(): Promise<number> {
  const day = new Date().toISOString().slice(0, 10);
  const rows = await rest(`ai_usage?day=eq.${day}&select=count`);
  return (rows || []).reduce((a: number, r: { count: number }) => a + r.count, 0);
}

// ---------- tokens ----------
const deviceToken = (id: string) => hmac(`dev|${id}`, SECRET).then((s) => s.slice(0, 32));
async function checkDeviceToken(id: string, tok: string): Promise<boolean> {
  if (!id || !tok) return false;
  return eqConst(tok, await deviceToken(id));
}
async function issueSession(): Promise<string> {
  const payload = b64url(enc.encode(JSON.stringify({ exp: Date.now() + 12 * 3600 * 1000 })));
  return `${payload}.${await hmac(payload, SECRET)}`;
}
async function checkSession(tok: string): Promise<boolean> {
  if (!tok || !tok.includes(".")) return false;
  const [payload, sig] = tok.split(".");
  if (!eqConst(sig, await hmac(payload, SECRET))) return false;
  try {
    const p = JSON.parse(atob(payload.replace(/-/g, "+").replace(/_/g, "/")));
    return p.exp > Date.now();
  } catch {
    return false;
  }
}
function bearer(req: Request): string {
  const h = req.headers.get("authorization") || "";
  return h.startsWith("Bearer ") ? h.slice(7).trim() : "";
}

// ---------- routes ----------
async function route(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const parts = url.pathname.split("/").filter(Boolean);
  const i = parts.indexOf("panel");
  const sub = i >= 0 ? (parts[i + 1] || "") : "";
  const method = req.method;

  if (method === "OPTIONS") return new Response("ok", { headers: CORS });

  if (sub === "config" && method === "GET") {
    const v = Number(url.searchParams.get("v") || 0);
    const [music, ann, versions] = await Promise.all([getMusic(), getAnnouncement(), getVersions()]);
    const latest = versions && versions.length ? versions[0] : null;
    const update =
      latest && Number(latest.version_code) > v
        ? {
            versionCode: latest.version_code,
            versionName: latest.version_name,
            size: latest.size,
            sha256: latest.sha256,
            url: latest.url,
          }
        : null;
    return json({ ok: true, music, announcement: ann, update, serverTime: new Date().toISOString() });
  }

  if (sub === "update" && method === "GET") {
    const versions = await getVersions();
    const l = versions && versions.length ? versions[0] : null;
    return json(
      l
        ? { versionCode: l.version_code, versionName: l.version_name, size: l.size, sha256: l.sha256, url: l.url }
        : { versionCode: 0, versionName: "", size: 0, sha256: "", url: "" },
    );
  }

  if (sub === "heartbeat" && method === "POST") {
    const b = await req.json().catch(() => ({}));
    const id = String(b.d || "").slice(0, 64);
    if (!id) return json({ ok: false, error: "no_device" }, 400);
    await touchDevice(id, Number(b.v) || 0, String(b.n || "").slice(0, 40));
    return json({ ok: true, token: await deviceToken(id), serverTime: new Date().toISOString() });
  }

  if (sub === "ai" && method === "POST") {
    const b = await req.json().catch(() => ({}));
    const id = String(b.d || "").slice(0, 64);
    if (!(await checkDeviceToken(id, String(b.t || "")))) return json({ ok: false, error: "bad_device" }, 403);
    const prompt = String(b.prompt || "").slice(0, 4000);
    if (!prompt) return json({ ok: false, error: "empty" }, 400);
    const cfg = await getAi();
    if (!cfg || !cfg.key) return json({ ok: false, error: "ai_not_configured" }, 503);
    const day = new Date().toISOString().slice(0, 10);
    const cap = Number(cfg.dailyCap || 300);
    if ((await usageToday()) >= cap) return json({ ok: false, error: "daily_cap" }, 429);
    const text = await callModel(cfg, prompt);
    await bumpUsage(day, id);
    await bumpUsage(day, "");
    return json({ ok: true, text });
  }

  if (sub === "login" && method === "POST") {
    const b = await req.json().catch(() => ({}));
    const pw = String(b.password || "");
    if (!ADMIN_PASSWORD || !eqConst(await sha256hex(pw), await sha256hex(ADMIN_PASSWORD))) {
      await new Promise((r) => setTimeout(r, 600));
      return json({ ok: false, error: "bad_password" }, 401);
    }
    return json({ ok: true, token: await issueSession() });
  }

  // ---- admin ----
  if (!(await checkSession(bearer(req)))) return json({ ok: false, error: "auth" }, 401);

  if (sub === "state" && method === "GET") {
    const [music, ann, versions, devices, cfg] = await Promise.all([
      getMusic(),
      getAnnouncement(),
      getVersions(),
      rest("devices?select=*&order=last_seen.desc&limit=200"),
      getAi(),
    ]);
    const now = Date.now();
    const active = (h: number) => (devices || []).filter((d: any) => now - Date.parse(d.last_seen) < h * 3600 * 1000).length;
    return json({
      ok: true,
      music,
      announcement: ann,
      versions: versions || [],
      devices: (devices || []).map((d: any) => ({
        id: d.id,
        version: d.version,
        name: d.name,
        first_seen: d.first_seen,
        last_seen: d.last_seen,
      })),
      counts: { total: (devices || []).length, active24h: active(24), active7d: active(24 * 7) },
      ai: cfg
        ? {
            configured: !!cfg.key,
            provider: cfg.provider,
            model: cfg.model,
            masked: cfg.key ? `${String(cfg.key).slice(0, 4)}...${String(cfg.key).slice(-4)}` : "",
            dailyCap: cfg.dailyCap || 300,
            todayUsage: await usageToday(),
          }
        : { configured: false, dailyCap: 300, todayUsage: 0 },
    });
  }

  if (sub === "action" && method === "POST") {
    const b = await req.json().catch(() => ({}));
    const type = String(b.type || "");
    if (type === "music") {
      await setState("music", { on: !!b.on });
      return json({ ok: true, music: !!b.on });
    }
    if (type === "announce") {
      const text = String(b.text || "").trim().slice(0, 500);
      if (!text) {
        await rest("app_state?k=eq.announcement", { method: "DELETE", headers: { Prefer: "return=minimal" } });
        return json({ ok: true, announcement: null });
      }
      const ann = { id: crypto.randomUUID(), text, at: new Date().toISOString() };
      await setState("announcement", ann);
      return json({ ok: true, announcement: ann });
    }
    if (type === "version.add") {
      const code = Number(b.versionCode);
      if (!code || !b.url) return json({ ok: false, error: "bad_input" }, 400);
      await rest("versions?on_conflict=version_code", {
        method: "POST",
        headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
        body: JSON.stringify([
          {
            version_code: code,
            version_name: String(b.versionName || code),
            size: Number(b.size) || 0,
            sha256: String(b.sha256 || ""),
            url: String(b.url),
            notes: String(b.notes || "").slice(0, 500),
            created_at: new Date().toISOString(),
          },
        ]),
      });
      return json({ ok: true, versions: await getVersions() });
    }
    if (type === "version.deleteLast") {
      const versions = await getVersions();
      if (!versions || !versions.length) return json({ ok: false, error: "none" }, 400);
      await rest(`versions?version_code=eq.${versions[0].version_code}`, {
        method: "DELETE",
        headers: { Prefer: "return=minimal" },
      });
      return json({ ok: true, versions: await getVersions() });
    }
    if (type === "ai.set") {
      const cfg = {
        provider: String(b.provider || "gemini"),
        model: String(b.model || ""),
        key: String(b.key || ""),
        dailyCap: Number(b.dailyCap) || 300,
      };
      if (!cfg.key) return json({ ok: false, error: "bad_input" }, 400);
      await setState("ai", cfg);
      return json({ ok: true });
    }
    if (type === "ai.clear") {
      await rest("app_state?k=eq.ai", { method: "DELETE", headers: { Prefer: "return=minimal" } });
      return json({ ok: true });
    }
    if (type === "ai.cap") {
      const cfg = (await getAi()) || { provider: "gemini", model: "", key: "" };
      cfg.dailyCap = Number(b.dailyCap) || 300;
      await setState("ai", cfg);
      return json({ ok: true });
    }
    return json({ ok: false, error: "unknown_action" }, 400);
  }

  return json({ ok: false, error: "not_found", sub }, 404);
}

async function callModel(cfg: { provider: string; model: string; key: string }, prompt: string): Promise<string> {
  const provider = String(cfg.provider || "gemini").toLowerCase();
  if (provider === "gemini") {
    const model = cfg.model || "gemini-2.5-flash";
    const r = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(cfg.key)}`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { maxOutputTokens: 900 } }),
      },
    );
    const j = await r.json().catch(() => null);
    if (!r.ok) throw new Error(`gemini ${r.status} ${JSON.stringify(j).slice(0, 200)}`);
    const t = j?.candidates?.[0]?.content?.parts?.map((p: any) => p.text).join("") || "";
    return t;
  }
  const bases: Record<string, string> = {
    openrouter: "https://openrouter.ai/api/v1",
    openai: "https://api.openai.com/v1",
    groq: "https://api.groq.com/openai/v1",
    deepseek: "https://api.deepseek.com/v1",
    together: "https://api.together.xyz/v1",
  };
  const base = bases[provider] || bases.openai;
  const r = await fetch(`${base}/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${cfg.key}` },
    body: JSON.stringify({
      model: cfg.model || "gpt-4o-mini",
      messages: [{ role: "user", content: prompt }],
      max_tokens: 900,
    }),
  });
  const j = await r.json().catch(() => null);
  if (!r.ok) throw new Error(`${provider} ${r.status} ${JSON.stringify(j).slice(0, 200)}`);
  return j?.choices?.[0]?.message?.content || "";
}

Deno.serve(async (req) => {
  try {
    return await route(req);
  } catch (e) {
    return json({ ok: false, error: String((e as Error).message || e).slice(0, 300) }, 500);
  }
});
