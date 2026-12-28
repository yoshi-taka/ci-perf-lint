This is a Blood package (`package.blood` + `.blood` files).
Run `blood guide` for syntax/laws, `blood guide std` for typed stdlib signatures, and `blood guide list` for all topics.
Run `blood check` and `blood test` after edits (both auto-sync disk).
Root lefthook runs `blood check --all-errors` and `blood lint` before commit when `blood/` files are staged (`scripts/check-blood.sh all`); advice findings fail the lint gate.
