// Regenerates blood/src/rule_id.blood from src/rule-engine/rule-id.ts.
// Run from the blood/ directory: bun scripts/gen_rule_ids.ts
const ts = await Bun.file("../src/rule-engine/rule-id.ts").text()
const re = /"([^"]+)": \{ kind: "(workflow|repository)" \}/g
const ids: string[] = []
let match: RegExpExecArray | null
while ((match = re.exec(ts))) {
  ids.push(match[1]!)
}
// Blood-only rules that are intentionally not ported back to TS.
for (const id of ["prefer-reftable-checkout-for-many-refs", "prefer-submodule-filter-propagation", "missing-blood-cache"]) {
  if (!ids.includes(id)) ids.push(id)
}

let out = `namespace actions_performance_lint

// Generated from src/rule-engine/rule-id.ts (RULE_REGISTRY) by
// scripts/gen_rule_ids.ts, plus Blood-only rule ids. Do not edit by hand.

pub fn rule_ids() -> Vec<str> {
    "${ids.join(" ")}".split(" ")
}

pub fn is_registered_rule_id(id: str) -> bool {
    let ids = rule_ids()
    let i = 0
    while i < ids.len() {
        if ids[i] == id {
            return true
        }
        i += 1
    }
    false
}
`
await Bun.write("src/rule_id.blood", out)
console.log(`wrote ${ids.length} rule ids`)
