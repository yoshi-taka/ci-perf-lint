type RunnerProviderKind = "runner-provider" | "managed" | "ci-vendor";

type RunnerLabelMatcher =
  | { readonly kind: "exact"; readonly value: string }
  | { readonly kind: "prefix"; readonly value: string }
  | { readonly kind: "pattern"; readonly value: RegExp };

export interface RunnerProviderEntry {
  readonly id: string;
  readonly name: string;
  readonly kind: RunnerProviderKind;
  readonly matchers: readonly RunnerLabelMatcher[];
  /** Action namespaces that establish the vendor before `runs-on` is considered. */
  readonly actionPrefixes?: readonly string[];
  /** Workflow directories owned by the vendor, such as `.depot/workflows/`. */
  readonly workflowPathPatterns?: readonly RegExp[];
  /** Official provider documentation, or the RunnersBench source for the label. */
  readonly docs: readonly string[];
}

const runnersBench = "https://runnersbench.com/";

/**
 * Central runner-provider registry. Patterns are intentionally specific:
 * generic substrings such as "runner" or "large" must never identify a vendor.
 * Labels from RunnersBench vendors are documented at `runnersBench` unless the
 * provider has a known official documentation site.
 */
const runnerProviderEntries: readonly RunnerProviderEntry[] = [
  {
    id: "archil",
    name: "Archil",
    kind: "runner-provider",
    matchers: [{ kind: "prefix", value: "archil-" }],
    docs: [runnersBench],
  },
  {
    id: "avrea",
    name: "Avrea",
    kind: "runner-provider",
    matchers: [{ kind: "pattern", value: /^avrea-(?:ubuntu|windows|macos)-/ }],
    workflowPathPatterns: [/(?:^|\/)\.avrea\/workflows\//],
    docs: ["https://avrea.com/"],
  },
  {
    id: "aws-codebuild",
    name: "AWS CodeBuild",
    kind: "managed",
    matchers: [{ kind: "prefix", value: "codebuild-" }],
    docs: ["https://docs.aws.amazon.com/codebuild/latest/userguide/action-runner.html"],
  },
  {
    id: "beam",
    name: "Beam",
    kind: "runner-provider",
    matchers: [{ kind: "prefix", value: "beam-" }],
    docs: [runnersBench],
  },
  {
    id: "bitrise",
    name: "Bitrise",
    kind: "runner-provider",
    matchers: [{ kind: "prefix", value: "bitrise-" }],
    actionPrefixes: ["bitrise-io/"],
    docs: ["https://docs.bitrise.io/"],
  },
  {
    id: "blacksmith",
    name: "Blacksmith",
    kind: "runner-provider",
    matchers: [{ kind: "pattern", value: /^blacksmith(?:-|$|;)/ }],
    actionPrefixes: ["useblacksmith/"],
    docs: ["https://docs.blacksmith.sh/"],
  },
  {
    id: "boat",
    name: "boat",
    kind: "runner-provider",
    matchers: [{ kind: "pattern", value: /^boat(?:-(?:small|large|xlarge))?(?:\/debug)?$/ }],
    docs: ["https://docs.boat.dev/"],
  },
  {
    id: "buildkite",
    name: "Buildkite",
    kind: "runner-provider",
    matchers: [{ kind: "prefix", value: "buildkite-" }],
    actionPrefixes: ["buildkite/"],
    docs: ["https://buildkite.com/docs/"],
  },
  {
    id: "celesto",
    name: "Celesto",
    kind: "runner-provider",
    matchers: [{ kind: "prefix", value: "celesto-" }],
    docs: [runnersBench],
  },
  {
    id: "checklane",
    name: "Checklane",
    kind: "runner-provider",
    matchers: [{ kind: "prefix", value: "checklane-" }],
    docs: [runnersBench],
  },
  {
    id: "circleci",
    name: "CircleCI",
    kind: "ci-vendor",
    matchers: [{ kind: "prefix", value: "circleci-" }],
    actionPrefixes: ["circleci-public/"],
    docs: ["https://circleci.com/docs/"],
  },
  {
    id: "depot",
    name: "Depot",
    kind: "runner-provider",
    matchers: [{ kind: "pattern", value: /^depot-(?:ubuntu|windows|macos)-/ }],
    actionPrefixes: ["depot/"],
    workflowPathPatterns: [/(?:^|\/)\.depot\/workflows\//],
    docs: ["https://depot.dev/docs"],
  },
  {
    id: "flamewill",
    name: "FlameWill",
    kind: "runner-provider",
    matchers: [{ kind: "prefix", value: "flamewill-" }],
    docs: [runnersBench],
  },
  {
    id: "groundbox",
    name: "Groundbox",
    kind: "runner-provider",
    matchers: [{ kind: "prefix", value: "groundbox-" }],
    docs: [runnersBench],
  },
  {
    id: "heaven",
    name: "Heaven",
    kind: "runner-provider",
    matchers: [{ kind: "prefix", value: "heaven-" }],
    docs: [runnersBench],
  },
  {
    id: "homemade",
    name: "Homemade",
    kind: "runner-provider",
    matchers: [{ kind: "prefix", value: "homemade-" }],
    docs: [runnersBench],
  },
  {
    id: "instabox",
    name: "Instabox",
    kind: "runner-provider",
    matchers: [{ kind: "prefix", value: "instabox-" }],
    docs: [runnersBench],
  },
  {
    id: "jog",
    name: "Jog",
    kind: "runner-provider",
    matchers: [{ kind: "prefix", value: "jog-" }],
    docs: [runnersBench],
  },
  {
    id: "latchkey",
    name: "Latchkey",
    kind: "runner-provider",
    matchers: [{ kind: "prefix", value: "latchkey-" }],
    docs: [runnersBench],
  },
  {
    id: "luxor",
    name: "Luxor",
    kind: "runner-provider",
    matchers: [{ kind: "prefix", value: "luxor-" }],
    docs: [runnersBench],
  },
  {
    id: "monk-ci",
    name: "Monk CI",
    kind: "runner-provider",
    matchers: [{ kind: "prefix", value: "monkci-" }],
    docs: [runnersBench],
  },
  {
    id: "namespace",
    name: "Namespace",
    kind: "runner-provider",
    matchers: [
      { kind: "pattern", value: /^nscloud-(?:ubuntu|windows|macos)-/ },
      { kind: "pattern", value: /^namespace-profile-[a-z0-9_.-]+/ },
    ],
    actionPrefixes: ["namespacelabs/", "namespace-actions/"],
    docs: ["https://namespace.so/docs"],
  },
  {
    id: "run-cloud",
    name: "Run Cloud",
    kind: "runner-provider",
    matchers: [{ kind: "prefix", value: "runcloud-" }],
    docs: [runnersBench],
  },
  {
    id: "runloft",
    name: "Runloft",
    kind: "runner-provider",
    matchers: [{ kind: "prefix", value: "runloft-" }],
    docs: [runnersBench],
  },
  {
    id: "runjob",
    name: "RunJob",
    kind: "runner-provider",
    matchers: [{ kind: "prefix", value: "puzl-" }],
    docs: [runnersBench],
  },
  {
    id: "runs-on",
    name: "RunsOn",
    kind: "runner-provider",
    matchers: [
      { kind: "prefix", value: "runs-on=" },
      { kind: "prefix", value: "runs-on/" },
    ],
    actionPrefixes: ["runs-on/"],
    docs: ["https://runs-on.com/docs/runners/labels/"],
  },
  {
    id: "starsling",
    name: "StarSling",
    kind: "runner-provider",
    matchers: [{ kind: "prefix", value: "starsling-" }],
    docs: [runnersBench],
  },
  {
    id: "tuist",
    name: "Tuist",
    kind: "runner-provider",
    matchers: [{ kind: "prefix", value: "tuist-" }],
    docs: ["https://docs.tuist.dev/"],
  },
  {
    id: "ubicloud",
    name: "Ubicloud",
    kind: "runner-provider",
    matchers: [{ kind: "prefix", value: "ubicloud-" }],
    docs: ["https://www.ubicloud.com/docs"],
  },
  {
    id: "warpbuild",
    name: "WarpBuild",
    kind: "runner-provider",
    matchers: [
      { kind: "prefix", value: "warp-ubuntu-" },
      { kind: "prefix", value: "warp-macos-" },
    ],
    actionPrefixes: ["warpbuilds/"],
    docs: ["https://www.warpbuild.com/"],
  },
];

const entriesById = new Map(runnerProviderEntries.map((entry) => [entry.id, entry]));

function matcherMatches(label: string, matcher: RunnerLabelMatcher): boolean {
  switch (matcher.kind) {
    case "exact":
      return !label.includes("${{") && label === matcher.value;
    case "prefix":
      return label.startsWith(matcher.value);
    case "pattern":
      return !label.includes("${{") && matcher.value.test(label);
  }
}

/** Identify a provider from one label. Expressions keep a known fixed prefix usable. */
function matchRunnerProviderLabel(label: string): RunnerProviderEntry | undefined {
  const lowered = label.toLowerCase();
  return runnerProviderEntries.find((entry) =>
    entry.matchers.some((matcher) => matcherMatches(lowered, matcher)),
  );
}

/** Identify the first provider named by a label set. */
export function matchRunnerProvider(labels: readonly string[]): RunnerProviderEntry | undefined {
  for (const label of labels) {
    const provider = matchRunnerProviderLabel(label);
    if (provider) {
      return provider;
    }
  }
  return undefined;
}

/** Used by existing provider-specific helpers to avoid duplicate patterns. */
export function matchesRunnerProvider(label: string, id: string): boolean {
  const entry = entriesById.get(id);
  return Boolean(entry?.matchers.some((matcher) => matcherMatches(label.toLowerCase(), matcher)));
}

/** Vendor evidence from the workflow location, before any runner label is read. */
export function matchWorkflowVendor(relativePath: string): RunnerProviderEntry | undefined {
  const normalized = relativePath.replace(/\\/g, "/");
  return runnerProviderEntries.find((entry) =>
    entry.workflowPathPatterns?.some((pattern) => pattern.test(normalized)),
  );
}

/** Vendor evidence from a step's action namespace, before any runner label is read. */
export function matchActionVendor(uses: string | undefined): RunnerProviderEntry | undefined {
  if (!uses) {
    return undefined;
  }
  const lowered = uses.toLowerCase();
  return runnerProviderEntries.find((entry) =>
    entry.actionPrefixes?.some((prefix) => lowered.startsWith(prefix)),
  );
}
