/// <reference path="../pb_data/types.d.ts" />

// Agents that may suggest changes.
// - agent_keys.perms: what each agent may do, set per agent in Settings > AI agents. Empty means
//   the defaults: every kind of reading on, every kind of change off. Even a change an agent is
//   allowed to suggest waits until someone approves it in Keel.
// - agent_changes: each suggestion (new category, budget, recategorized transaction, rule), waiting
//   for approve or decline. Pending ones expire after 14 days. No API rules: only the hooks use it.
migrate((app) => {
  const users = app.findCollectionByNameOrId("users");
  const keys = app.findCollectionByNameOrId("agent_keys");
  keys.fields.add(new JSONField({ name: "perms", maxSize: 2000 }));
  app.save(keys);

  app.save(new Collection({
    type: "base",
    name: "agent_changes",
    listRule: null, viewRule: null, createRule: null, updateRule: null, deleteRule: null,
    fields: [
      { type: "relation", name: "user", collectionId: users.id, maxSelect: 1, required: true, cascadeDelete: true },
      { type: "text", name: "key_id", max: 20 },
      { type: "text", name: "label", max: 60 },
      { type: "text", name: "action", required: true, max: 40 },
      { type: "json", name: "args", maxSize: 4000 },
      { type: "text", name: "summary", max: 400 },
      { type: "text", name: "reason", max: 500 },
      { type: "select", name: "status", maxSelect: 1, values: ["pending", "approved", "declined", "failed", "expired"] },
      { type: "text", name: "result", max: 500 },
      { type: "text", name: "decided_by", max: 20 },
      { type: "date", name: "decided_at" },
      { type: "autodate", name: "created", onCreate: true },
    ],
    indexes: ["CREATE INDEX idx_agent_changes_user ON agent_changes (user, status)"],
  }));
}, (app) => {
  try { app.delete(app.findCollectionByNameOrId("agent_changes")); } catch (_) {}
  const keys = app.findCollectionByNameOrId("agent_keys");
  keys.fields.removeByName("perms");
  app.save(keys);
});
