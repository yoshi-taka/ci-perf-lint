# go-test-install-flag-removed

`go test -i` uses a flag removed from current Go versions, so the invocation pays process startup without installing anything and may not process the intended packages.

Reported as a warning in strict mode.

## What it flags

- a direct `go test -i ...` command in a workflow step
- a `go test -i ...` recipe in a Makefile target invoked from a workflow step (including via make variables such as `$(TEST)`)

## Why it matters

- `-i` no longer exists as a `go test` flag on current Go versions; it installs nothing.
- Package patterns after `-i` are not processed as test targets, so only the default package can run while the intended packages are silently skipped.
- The wasted invocation still costs runner startup time on every CI run.

Verified on Go 1.25: `go test -i ./...` in a module whose root package has no test files reports only the root package instead of the `./...` packages.

## Suggested action

- Remove `-i` from the `go test` invocation, in the workflow step or the Makefile recipe.
- Keep the package patterns unchanged.

## Verification

- Run the command with and without `-i` and compare which packages are reported.
