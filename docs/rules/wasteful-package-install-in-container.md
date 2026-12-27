# wasteful-package-install-in-container

## What It Detects

Jobs that run inside a Docker container (`container:`) but install OS packages
(`apt-get install`, `apk add`, `brew install`, etc.) in workflow steps where the
installed packages are not referenced in later steps.

Installs and later tool usage require executable command evidence. Labels, comments, displayed examples, and search patterns do not establish installation or use. Supported wrappers and executable substitutions still count; literal single-quoted substitutions do not.

Package usage is mapped beyond exact tool names:

- package-provided commands (for example `gcc`, `make`, `pkg-config`, `openssl`, `useradd`, `ps`)
- development libraries via their `pkg-config` module, linker `-l` flags, configure `--with-*` flags, `-include` header arguments, and common Debian/Fedora/Alpine/Homebrew package names
- compiler, autotools, build-system, interpreter, and package-manager commands as build activity

When a later step runs an opaque native build or configure command (`./configure`, `make`, `cmake`, `ninja`, a compiler/linker, or a wrapped equivalent), installed packages are not reported because the build scripts can consume them indirectly. Build-related packages (compilers, dev libraries, build tools, and language toolchains) also abstain when a later build or package-manager script could use them. Ordinary CLI packages (for example `jq`, `curl`, `git`, or `zip`) still require direct executable use, so installs with no visible use remain findings.

Package-to-module and executable mappings are intentionally incomplete; when usage cannot be proven, the rule abstains instead of guessing.

## Why It Matters

If the job already runs in a container, dependencies should be baked into the
Docker image. Installing packages in CI steps:

- Adds unnecessary runtime overhead (30-60s per job)
- Breaks reproducibility of the container image
- Suggests the Dockerfile is incomplete

## Example

```yaml
jobs:
  test:
    container: node:20
    steps:
      - uses: actions/checkout@v4
      - run: apt-get install -y jq
      - run: npm test
```

`jq` is installed but never used in later steps. It should either be added to
the Docker image or removed from the install step.

## Suggested Action

Add the unused packages to the Docker image's Dockerfile instead of installing
at runtime in CI steps.

## Measurement

Compare job wall-clock time before and after moving package installs from CI
steps into the Docker image.

## Compatibility

This rule fires only for jobs with a `container:` field. It checks only later
steps in the same job, using executable commands, arguments, and package-aware
mappings. Same-step usage, Makefile/configure internals, and arbitrary package
mappings can hide usage, so the rule abstains on native build context rather
than reporting a dependency as unused.

Shell line continuations are joined before extracting package names. The continuation marker is not a package, and a following shell operator ends the install's package list.
