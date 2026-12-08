# `fixed-sleep-with-service-containers`

Flags jobs with service containers that wait with a fixed `sleep` instead of a readiness check.

## What it flags

A job that declares `services:` and has a step running a fixed `sleep` of at least 5 seconds, unless the sleep is inside a `while`, `until` or `for` retry loop.

- 30 seconds or more: warning
- 5 to 29 seconds: suggestion

## Why it matters

GitHub Actions starts service containers before the job's steps and waits for them to be ready, including image health checks. A fixed sleep adds unconditional wall time on every run and still does not prove that the application inside the container is accepting connections. It is either wasted time (the service was ready) or a flake (the service was not).

## Suggested action

Wait on the service instead of the clock:

```yaml
services:
  postgres:
    image: postgres:17
    options: >-
      --health-cmd "pg_isready -U postgres"
      --health-interval 5s
      --health-timeout 5s
      --health-retries 10
```

Or poll the port or client with bounded retries:

```sh
for i in $(seq 1 30); do pg_isready -h localhost -p 5432 && break; sleep 1; done
```

## Verification

Compare job duration and failure rate before and after. Confirm the readiness check covers the port the tests actually use, and that the job still fails when the service never becomes ready.

## Limits

The rule sees a fixed sleep in a job with services; it cannot prove the sleep was meant for service readiness. Sleeps inside retry loops are excluded heuristically, and sleeps in scripts invoked indirectly are not visible.
