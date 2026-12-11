/// <reference path="../pb_data/types.d.ts" />

// OAuth 2.1 sign-in for MCP apps that can't send a key (like claude.ai custom connectors).
// - oauth_clients: apps that registered themselves (dynamic client registration, RFC 7591)
// - oauth_requests: one sign-in attempt, from the authorize link until its one-time code is used
// - agent_keys gains kind/client_id/refresh fields: an approved app is a row there like a key, so it
//   shows in Settings > AI agents and revoking it ends its access and its refresh token.
// No API rules: only the hooks read or write these.
migrate((app) => {
  const users = app.findCollectionByNameOrId("users");

  app.save(new Collection({
    type: "base",
    name: "oauth_clients",
    listRule: null, viewRule: null, createRule: null, updateRule: null, deleteRule: null,
    fields: [
      { type: "text", name: "client_id", required: true, max: 64 },
      { type: "text", name: "name", max: 100 },
      { type: "json", name: "redirect_uris", maxSize: 8000 },
      { type: "text", name: "auth_method", max: 30 },
      { type: "text", name: "secret_hash", max: 64, hidden: true },
      { type: "text", name: "ip", max: 60 },
      { type: "autodate", name: "created", onCreate: true },
    ],
    indexes: ["CREATE UNIQUE INDEX idx_oauth_clients_id ON oauth_clients (client_id)"],
  }));

  app.save(new Collection({
    type: "base",
    name: "oauth_requests",
    listRule: null, viewRule: null, createRule: null, updateRule: null, deleteRule: null,
    fields: [
      { type: "text", name: "rid", required: true, max: 64 },
      { type: "text", name: "client_id", required: true, max: 64 },
      { type: "text", name: "redirect_uri", required: true, max: 1000 },
      { type: "text", name: "challenge", required: true, max: 128 },
      { type: "text", name: "state", max: 1000 },
      { type: "text", name: "scope", max: 200 },
      { type: "text", name: "resource", max: 500 },
      { type: "relation", name: "user", collectionId: users.id, maxSelect: 1, cascadeDelete: true },
      { type: "text", name: "code_hash", max: 64, hidden: true },
      { type: "text", name: "grant_id", max: 20 },
      { type: "date", name: "expires" },
      { type: "bool", name: "used" },
      { type: "autodate", name: "created", onCreate: true },
    ],
    indexes: ["CREATE UNIQUE INDEX idx_oauth_req_rid ON oauth_requests (rid)", "CREATE INDEX idx_oauth_req_code ON oauth_requests (code_hash)"],
  }));

  const keys = app.findCollectionByNameOrId("agent_keys");
  keys.fields.add(new TextField({ name: "kind", max: 10 }));
  keys.fields.add(new TextField({ name: "client_id", max: 64 }));
  keys.fields.add(new TextField({ name: "refresh_hash", max: 64, hidden: true }));
  keys.fields.add(new DateField({ name: "refresh_expires" }));
  keys.fields.add(new TextField({ name: "redirect_host", max: 200 }));
  keys.addIndex("idx_agent_keys_refresh", false, "refresh_hash", "");
  app.save(keys);
}, (app) => {
  for (const n of ["oauth_requests", "oauth_clients"]) { try { app.delete(app.findCollectionByNameOrId(n)); } catch (_) {} }
  const keys = app.findCollectionByNameOrId("agent_keys");
  for (const f of ["kind", "client_id", "refresh_hash", "refresh_expires", "redirect_host"]) keys.fields.removeByName(f);
  app.save(keys);
});
