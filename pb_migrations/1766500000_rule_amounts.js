/// <reference path="../pb_data/types.d.ts" />

// Rules can match on amount, not just text:
// - amount_min / amount_max: the amount (ignoring sign) must be within; 0 means no limit on that side
// - direction: "out" (spending), "in" (deposits) or "" (either)
// - pattern is now optional, so a rule can be amount-only ("every $15.99 charge → Subscriptions").
//   The rules hooks require at least a pattern or an amount condition.
migrate((app) => {
  const rules = app.findCollectionByNameOrId("rules");
  rules.fields.getByName("pattern").required = false;
  rules.fields.add(new NumberField({ name: "amount_min", min: 0 }));
  rules.fields.add(new NumberField({ name: "amount_max", min: 0 }));
  rules.fields.add(new SelectField({ name: "direction", values: ["in", "out"], maxSelect: 1 }));
  app.save(rules);
}, (app) => {
  const rules = app.findCollectionByNameOrId("rules");
  for (const f of ["amount_min", "amount_max", "direction"]) rules.fields.removeByName(f);
  rules.fields.getByName("pattern").required = true;
  app.save(rules);
});
