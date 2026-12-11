/// <reference path="../pb_data/types.d.ts" />

// Read-only access for AI agents over MCP (see pb_hooks/lib/mcp.js).
// - agent_keys: one per agent a person connects. Only a SHA-256 hash of the key is kept, so the
//   key itself is shown once when it's made and can't be read back, even from the database.
// - agent_log: what each agent looked at and when, kept 90 days.
// Neither collection has API rules: only the hooks read or write them.
migrate((app) => {
  const users = app.findCollectionByNameOrId("users");

  const keys = new Collection({
    type: "base",
    name: "agent_keys",
    listRule: null, viewRule: null, createRule: null, updateRule: null, deleteRule: null,
    fields: [
      { type: "relation", name: "user", collectionId: users.id, maxSelect: 1, required: true, cascadeDelete: true },
      { type: "text", name: "label", required: true, max: 60 },
      { type: "text", name: "hash", required: true, max: 64, hidden: true },
      { type: "text", name: "hint", max: 20 },
      { type: "date", name: "expires" },
      { type: "date", name: "last_used" },
      { type: "number", name: "uses", min: 0, onlyInt: true },
      { type: "autodate", name: "created", onCreate: true },
      { type: "autodate", name: "updated", onCreate: true, onUpdate: true },
    ],
    indexes: ["CREATE UNIQUE INDEX idx_agent_keys_hash ON agent_keys (hash)", "CREATE INDEX idx_agent_keys_user ON agent_keys (user)"],
  });
  app.save(keys);

  app.save(new Collection({
    type: "base",
    name: "agent_log",
    listRule: null, viewRule: null, createRule: null, updateRule: null, deleteRule: null,
    fields: [
      { type: "relation", name: "user", collectionId: users.id, maxSelect: 1, required: true, cascadeDelete: true },
      { type: "text", name: "key_id", max: 20 },
      { type: "text", name: "label", max: 60 },
      { type: "text", name: "tool", max: 60 },
      { type: "text", name: "args", max: 300 },
      { type: "bool", name: "ok" },
      { type: "text", name: "ip", max: 60 },
      { type: "autodate", name: "created", onCreate: true },
    ],
    indexes: ["CREATE INDEX idx_agent_log_user ON agent_log (user, created)"],
  }));
}, (app) => {
  for (const n of ["agent_log", "agent_keys"]) { try { app.delete(app.findCollectionByNameOrId(n)); } catch (_) {} }
});
