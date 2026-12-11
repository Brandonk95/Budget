// OAuth 2.1 authorization server for Keel's MCP endpoint, following the MCP authorization spec:
// protected resource metadata (RFC 9728), server metadata (RFC 8414), dynamic client registration
// (RFC 7591), authorization code + PKCE S256 only, rotating refresh tokens, revocation (RFC 7009).
//
// The flow: an app (e.g. claude.ai) registers, sends the person to /oauth/authorize, Keel checks
// the request and hands off to the web app (#/authorize/<id>), where the signed-in person sees who
// is asking and where they'll be sent back to, and approves or declines. Approval makes a one-time
// code (5 minutes) the app trades for a 1-hour access token and a 60-day refresh token.
// The grant is a row in agent_keys (kind "oauth"), so it's listed, logged and revocable in Settings
// like a key. Only hashes of codes and tokens are stored.

const util = require(`${__hooks}/lib/util.js`);

const SCOPE = "budget:read";
const ACCESS_SECS = 3600;
const REFRESH_DAYS = 60;
const CODE_SECS = 300;
const REQUEST_SECS = 900;
const MAX_GRANTS = 10;
// apps Keel can vouch for by where they send you back to
const KNOWN_HOSTS = { "claude.ai": "Claude", "claude.com": "Claude" };
const AZ = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";

const rand = (n) => $security.randomStringWithAlphabet(n, AZ);
const hashOf = (s) => $security.sha256(String(s));
const stamp = (ms) => new Date(ms).toISOString().replace("T", " ");
const msOf = (s) => (s ? new Date(String(s).replace(" ", "T")).getTime() : 0);
const base = (app) => (app.settings().meta.appURL || "").replace(/\/$/, "");
const resourceOf = (app) => base(app) + "/mcp";

class OAuthError extends Error {
  constructor(code, description, status) { super(description); this.code = code; this.status = status || 400; }
}

// hex sha256 -> base64url, for PKCE S256
function hexToB64url(hex) {
  const B = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  const bytes = [];
  for (let i = 0; i < hex.length; i += 2) bytes.push(parseInt(hex.substr(i, 2), 16));
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] || 0) << 8) | (bytes[i + 2] || 0);
    out += B[(n >> 18) & 63] + B[(n >> 12) & 63];
    if (i + 1 < bytes.length) out += B[(n >> 6) & 63];
    if (i + 2 < bytes.length) out += B[n & 63];
  }
  return out;
}

function hostOf(uri) { const m = /^[a-z]+:\/\/([^/:?#]+)/i.exec(uri || ""); return m ? m[1].toLowerCase() : ""; }
const LOOPBACK = /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/[^#]*)?$/i;
function validRedirect(u) {
  if (typeof u !== "string" || u.length > 1000 || u.indexOf("#") >= 0) return false;
  return /^https:\/\/[^/\s?#]+(\/[^\s#]*)?$/i.test(u) || LOOPBACK.test(u);
}
// exact match, except a loopback address may use any port (RFC 8252)
function redirectMatches(registered, given) {
  if (registered.indexOf(given) >= 0) return true;
  if (!LOOPBACK.test(given)) return false;
  const strip = (u) => u.replace(/^(http:\/\/[^/:]+)(:\d+)?/i, "$1");
  return registered.some((r) => LOOPBACK.test(r) && strip(r) === strip(given));
}
function withParams(uri, params) {
  const q = Object.keys(params).filter((k) => params[k] != null && params[k] !== "").map((k) => encodeURIComponent(k) + "=" + encodeURIComponent(params[k])).join("&");
  return uri + (uri.indexOf("?") >= 0 ? "&" : "?") + q;
}
function verifiedName(host) {
  for (const h in KNOWN_HOSTS) if (host === h || host.endsWith("." + h)) return KNOWN_HOSTS[h];
  return "";
}

// ---------------------------------------------------------------- metadata

function resourceMetadata(app) {
  return {
    resource: resourceOf(app),
    authorization_servers: [base(app)],
    scopes_supported: [SCOPE],
    bearer_methods_supported: ["header"],
    resource_name: (app.settings().meta.appName || "Keel") + " (read-only)",
  };
}

function serverMetadata(app) {
  const b = base(app);
  return {
    issuer: b,
    authorization_endpoint: b + "/oauth/authorize",
    token_endpoint: b + "/oauth/token",
    registration_endpoint: b + "/oauth/register",
    revocation_endpoint: b + "/oauth/revoke",
    scopes_supported: [SCOPE],
    response_types_supported: ["code"],
    response_modes_supported: ["query"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none", "client_secret_post", "client_secret_basic"],
    revocation_endpoint_auth_methods_supported: ["none", "client_secret_post", "client_secret_basic"],
    authorization_response_iss_parameter_supported: true,
  };
}

// ---------------------------------------------------------------- registration

function register(app, body, ip) {
  // anyone can register, so keep it from being a way to fill the database
  const store = app.store();
  const slot = "oauth_reg:" + ip;
  const hour = Math.floor(Date.now() / 3600000);
  const cur = store.get(slot);
  const n = cur && cur.h === hour ? cur.n + 1 : 1;
  store.set(slot, { h: hour, n });
  if (n > 20) throw new OAuthError("invalid_client_metadata", "Too many registrations from this address. Try again later.", 429);

  const uris = Array.isArray(body.redirect_uris) ? body.redirect_uris : [];
  if (!uris.length || uris.length > 10) throw new OAuthError("invalid_redirect_uri", "Send 1 to 10 redirect_uris.");
  for (const u of uris) if (!validRedirect(u)) throw new OAuthError("invalid_redirect_uri", "Redirect URIs must be https, or http on localhost.");
  const gt = body.grant_types || ["authorization_code"];
  if (!Array.isArray(gt) || gt.some((g) => g !== "authorization_code" && g !== "refresh_token")) throw new OAuthError("invalid_client_metadata", "Only authorization_code and refresh_token are supported.");
  const method = body.token_endpoint_auth_method || "none";
  if (["none", "client_secret_post", "client_secret_basic"].indexOf(method) < 0) throw new OAuthError("invalid_client_metadata", "Unsupported token_endpoint_auth_method.");

  const clientId = "kc_" + rand(24);
  const secret = method === "none" ? "" : rand(48);
  const rec = new Record(app.findCollectionByNameOrId("oauth_clients"));
  rec.set("client_id", clientId);
  rec.set("name", String(body.client_name || "").replace(/[\u0000-\u001f]/g, "").trim().slice(0, 100));
  rec.set("redirect_uris", uris);
  rec.set("auth_method", method);
  if (secret) rec.set("secret_hash", hashOf(secret));
  rec.set("ip", String(ip || "").slice(0, 60));
  app.save(rec);
  if (Math.random() < 0.05) prune(app);

  const out = {
    client_id: clientId, client_id_issued_at: Math.floor(Date.now() / 1000),
    client_name: rec.getString("name") || undefined, redirect_uris: uris,
    grant_types: ["authorization_code", "refresh_token"], response_types: ["code"],
    token_endpoint_auth_method: method, scope: SCOPE,
  };
  if (secret) { out.client_secret = secret; out.client_secret_expires_at = 0; }
  return out;
}

// clients nobody approved within a week, and finished sign-in attempts
function prune(app) {
  const week = stamp(Date.now() - 7 * 86400000);
  app.db().newQuery("DELETE FROM oauth_clients WHERE created < {:w} AND client_id NOT IN (SELECT client_id FROM agent_keys WHERE client_id != '')").bind({ w: week }).execute();
  app.db().newQuery("DELETE FROM oauth_requests WHERE created < {:d}").bind({ d: stamp(Date.now() - 86400000) }).execute();
}

function findClient(app, clientId) {
  if (!clientId || String(clientId).length > 64) return null;
  try { return app.findFirstRecordByFilter("oauth_clients", "client_id = {:c}", { c: String(clientId) }); } catch (_) { return null; }
}
const urisOf = (client) => { try { return JSON.parse(client.getString("redirect_uris") || "[]"); } catch (_) { return []; } };

// ---------------------------------------------------------------- authorize

// -> { redirect } or { page: { title, text } } (bad client or redirect: never redirect to an unchecked URL)
function authorize(app, q) {
  const client = findClient(app, q.client_id);
  if (!client) return { page: { title: "Unknown app", text: "This sign-in link is for an app Keel doesn't know. Start connecting again from the app." } };
  const uris = urisOf(client);
  const redirect = q.redirect_uri || (uris.length === 1 ? uris[0] : "");
  if (!redirect || !redirectMatches(uris, redirect)) return { page: { title: "This link doesn't check out", text: "The app asked to send you somewhere it didn't register. Nothing was shared. Start connecting again from the app." } };
  const back = (code, desc) => ({ redirect: withParams(redirect, { error: code, error_description: desc, state: q.state, iss: base(app) }) });

  if (q.response_type !== "code") return back("unsupported_response_type", "Only response_type=code is supported.");
  if (!q.code_challenge || q.code_challenge_method !== "S256" || !/^[A-Za-z0-9_-]{43,128}$/.test(q.code_challenge)) return back("invalid_request", "PKCE with code_challenge_method=S256 is required.");
  if (q.resource) {
    const r = String(q.resource).replace(/\/$/, "");
    if (r !== resourceOf(app) && r !== base(app)) return back("invalid_target", "Unknown resource.");
  }
  if (q.scope && String(q.scope).split(/\s+/).some((s) => s && s !== SCOPE)) return back("invalid_scope", "The only scope is " + SCOPE + ".");

  const rec = new Record(app.findCollectionByNameOrId("oauth_requests"));
  const rid = rand(40);
  rec.set("rid", rid);
  rec.set("client_id", client.getString("client_id"));
  rec.set("redirect_uri", redirect);
  rec.set("challenge", q.code_challenge);
  rec.set("state", String(q.state || "").slice(0, 1000));
  rec.set("scope", SCOPE);
  rec.set("resource", String(q.resource || "").slice(0, 500));
  rec.set("expires", stamp(Date.now() + REQUEST_SECS * 1000));
  app.save(rec);
  return { redirect: base(app) + "/#/authorize/" + rid };
}

function pending(app, rid) {
  let req;
  try { req = app.findFirstRecordByFilter("oauth_requests", "rid = {:r}", { r: String(rid || "") }); } catch (_) { throw new OAuthError("invalid_request", "This sign-in link has expired. Start connecting again from the app."); }
  if (req.getBool("used") || req.getString("code_hash") || msOf(req.getString("expires")) < Date.now()) throw new OAuthError("invalid_request", "This sign-in link has expired or was already used. Start connecting again from the app.");
  const client = findClient(app, req.getString("client_id"));
  if (!client) throw new OAuthError("invalid_request", "The app that asked isn't registered anymore.");
  return { req, client };
}

// what the approve screen shows
function describe(app, rid) {
  const { req, client } = pending(app, rid);
  const host = hostOf(req.getString("redirect_uri"));
  const verified = verifiedName(host);
  return {
    app_name: client.getString("name") || verified || host,
    redirect_host: host,
    verified: !!verified,
    local: LOOPBACK.test(req.getString("redirect_uri")),
    scope: SCOPE,
  };
}

function decide(app, userId, rid, approve) {
  const { req } = pending(app, rid);
  const redirect = req.getString("redirect_uri");
  const extra = { state: req.getString("state"), iss: base(app) };
  if (!approve) {
    req.set("used", true);
    app.save(req);
    return { redirect: withParams(redirect, Object.assign({ error: "access_denied", error_description: "The person declined." }, extra)) };
  }
  const code = rand(48);
  req.set("user", userId);
  req.set("code_hash", hashOf(code));
  req.set("expires", stamp(Date.now() + CODE_SECS * 1000));
  app.save(req);
  return { redirect: withParams(redirect, Object.assign({ code }, extra)) };
}

// ---------------------------------------------------------------- token

function clientAuth(app, body, header) {
  let id = body.client_id, secret = body.client_secret;
  const m = /^Basic\s+(\S+)$/i.exec(String(header || ""));
  if (m) {
    const dec = util.b64decode(m[1]);
    const i = dec.indexOf(":");
    if (i > 0) { id = decodeURIComponent(dec.slice(0, i)); secret = decodeURIComponent(dec.slice(i + 1)); }
  }
  const client = findClient(app, id);
  if (!client) throw new OAuthError("invalid_client", "Unknown client.", 401);
  const method = client.getString("auth_method");
  if (method !== "none") {
    // either secret method is accepted: the secret is what matters
    if (!secret || !$security.equal(hashOf(secret), client.getString("secret_hash"))) throw new OAuthError("invalid_client", "Client authentication failed.", 401);
  }
  return client;
}

function issue(app, grant) {
  const access = "keel_" + rand(40);
  const refresh = "keelr_" + rand(48);
  grant.set("hash", hashOf(access));
  grant.set("hint", "OAuth");
  grant.set("refresh_hash", hashOf(refresh));
  grant.set("expires", stamp(Date.now() + ACCESS_SECS * 1000));
  grant.set("refresh_expires", stamp(Date.now() + REFRESH_DAYS * 86400000));
  app.save(grant);
  return { access_token: access, token_type: "Bearer", expires_in: ACCESS_SECS, refresh_token: refresh, scope: SCOPE };
}

function token(app, body, authHeader) {
  const client = clientAuth(app, body, authHeader);
  const clientId = client.getString("client_id");

  if (body.grant_type === "authorization_code") {
    const code = String(body.code || "");
    let req;
    try { req = app.findFirstRecordByFilter("oauth_requests", "code_hash = {:h}", { h: hashOf(code) }); } catch (_) { throw new OAuthError("invalid_grant", "Unknown or expired code."); }
    if (req.getBool("used")) {
      // a code used twice may have been stolen: end what it started
      const gid = req.getString("grant_id");
      if (gid) { try { app.delete(app.findRecordById("agent_keys", gid)); } catch (_) {} }
      throw new OAuthError("invalid_grant", "This code was already used.");
    }
    if (req.getString("client_id") !== clientId) throw new OAuthError("invalid_grant", "This code belongs to another client.");
    if (msOf(req.getString("expires")) < Date.now()) throw new OAuthError("invalid_grant", "This code has expired.");
    if (body.redirect_uri && body.redirect_uri !== req.getString("redirect_uri")) throw new OAuthError("invalid_grant", "redirect_uri doesn't match.");
    const verifier = String(body.code_verifier || "");
    if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier) || hexToB64url(hashOf(verifier)) !== req.getString("challenge")) throw new OAuthError("invalid_grant", "PKCE verification failed.");
    req.set("used", true);
    app.save(req);

    const userId = req.getString("user");
    const grant = new Record(app.findCollectionByNameOrId("agent_keys"));
    const host = hostOf(req.getString("redirect_uri"));
    grant.set("user", userId);
    grant.set("kind", "oauth");
    grant.set("client_id", clientId);
    grant.set("label", (client.getString("name") || verifiedName(host) || host || "Connected app").slice(0, 60));
    grant.set("redirect_host", host);
    grant.set("uses", 0);
    const out = issue(app, grant);
    req.set("grant_id", grant.id);
    app.save(req);
    // keep the newest few connections per person
    const all = app.findRecordsByFilter("agent_keys", "user = {:u} && kind = 'oauth'", "-created", 0, 0, { u: userId });
    for (const old of all.slice(MAX_GRANTS)) app.delete(old);
    return out;
  }

  if (body.grant_type === "refresh_token") {
    const rt = String(body.refresh_token || "");
    let grant;
    try { grant = app.findFirstRecordByFilter("agent_keys", "refresh_hash = {:h} && kind = 'oauth'", { h: hashOf(rt) }); } catch (_) { throw new OAuthError("invalid_grant", "Unknown, used or revoked refresh token."); }
    if (grant.getString("client_id") !== clientId) throw new OAuthError("invalid_grant", "This token belongs to another client.");
    if (msOf(grant.getString("refresh_expires")) < Date.now()) throw new OAuthError("invalid_grant", "This refresh token has expired. Connect again.");
    return issue(app, grant);
  }

  throw new OAuthError("unsupported_grant_type", "Use authorization_code or refresh_token.");
}

// RFC 7009: always "ok", whether or not the token existed
function revoke(app, body, authHeader) {
  const client = clientAuth(app, body, authHeader);
  const h = hashOf(String(body.token || ""));
  try {
    const g = app.findFirstRecordByFilter("agent_keys", "kind = 'oauth' && client_id = {:c} && (hash = {:h} || refresh_hash = {:h})", { c: client.getString("client_id"), h });
    app.delete(g);
  } catch (_) {}
  return {};
}

module.exports = { OAuthError, resourceMetadata, serverMetadata, register, authorize, describe, decide, token, revoke, resourceOf, hexToB64url, SCOPE };
