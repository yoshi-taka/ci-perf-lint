# go-test-repeats-vet-after-go-vet

Go execution evidence uses shared shell extraction. Printed commands/comments are not evidence, and `-vet=off` applies only to its own test invocation. Unknown test flags are conservatively unresolved.

Detects Go CI jobs that run both `go vet` and `go test` without `-vet=off`, in either order.

This rule looks for:

- a `go vet` invocation, direct or in an invoked Makefile target
- a `go test` invocation, direct or in an invoked Makefile target
- without `-vet=off` on the test invocation

Order does not matter: the dedicated vet work is duplicated whichever runs first.

Why it matters:

- `go test` runs a vet subset by default.
- When CI already has a dedicated `go vet` step, later test compilation can spend CPU repeating vet work.
- On larger Go repositories this can add avoidable user CPU time.

What to do:

- Keep the dedicated `go vet` if it is the intended vet coverage.
- Add `-vet=off` to the `go test` commands in that job (in the workflow step or the invoked Makefile target).
- Compare Go test CPU time and wall-clock time before and after the change.
