import type { RepositoryDiagnosticCollector } from "./collector-types.ts";
import { gateKeys } from "./gates.ts";
import { collectPytestDiagnostics } from "./pytest.ts";
import { collectPytestXdistInstalledButNotUsedDiagnostics } from "./pytest-xdist-installed-but-not-used.ts";
import { collectAvoidMypyProductionBundleDiagnostics } from "./avoid-mypy-production-bundle.ts";
import { collectConsiderMypy2UpgradeDiagnostics } from "./mypy-2-upgrade.ts";
import { collectConsiderFasterPythonTypeCheckerDiagnostics } from "./consider-faster-python-type-checker.ts";
import { collectOutdatedPydanticV2Diagnostics } from "./outdated-pydantic-v2.ts";
import { collectMypyMilestoneDiagnostics } from "./mypy-milestone.ts";
import { collectPyrightMilestoneDiagnostics } from "./pyright-milestone.ts";
import { collectPreferMoto5121Diagnostics } from "./prefer-moto-5-1-21.ts";
import { collectMypy2MilestoneDiagnostics } from "./mypy-2-milestone.ts";
import { collectPreferMypyNumWorkersDiagnostics } from "./prefer-mypy-num-workers.ts";
import { collectPreferPydanticV2Diagnostics } from "./prefer-pydantic-v2.ts";
import { collectPreferPandasV2OrPolarsDiagnostics } from "./prefer-pandas-v2-or-polars.ts";
import { collectPreferPandas31Diagnostics } from "./prefer-pandas-3-1.ts";
import { collectPreferPolars21Diagnostics } from "./prefer-polars-2-1.ts";
import { collectPreferNumpy25Diagnostics } from "./prefer-numpy-2-5.ts";
import { collectPreferScipy118Diagnostics } from "./prefer-scipy-1-18.ts";
import { collectPyramidConfigScanDiagnostics } from "./pyramid-config-scan.ts";
import { collectPdmWithoutUseUvDiagnostics } from "./pdm-without-use-uv.ts";
import { collectPythonTopLevelHeavyClientInitDiagnostics } from "./python-top-level-heavy-client-init.ts";
import { collectPythonVersion311Diagnostics } from "./python-version-3-11.ts";
import { collectNoxWithoutUvBackendDiagnostics } from "./nox-without-uv-backend.ts";
import { collectPreferRuffFormatOverBlackDiagnostics } from "./prefer-ruff-format-over-black.ts";
import { collectPreferRuffImportSortingOverIsortDiagnostics } from "./prefer-ruff-import-sorting-over-isort.ts";
import { collectPreferModernUvVersionDiagnostics } from "./prefer-uv-0-12.ts";
import { collectToxWithoutToxUvDiagnostics } from "./tox-without-tox-uv.ts";
import { collectHatchWithoutUvInstallerDiagnostics } from "./hatch-without-uv-installer.ts";
import { collectAsyncTestUsesSyncTestClientDiagnostics } from "./async-test-uses-sync-testclient.ts";

export const pytestDiagnosticCollectors = [
  {
    id: "async-test-uses-sync-testclient",
    gate: gateKeys.pytest,
    collect: ({ repoRoot, repository, warnings, scanContext }) =>
      collectAsyncTestUsesSyncTestClientDiagnostics(repoRoot, repository, warnings, scanContext),
  },
  {
    id: "pytest-diagnostics",
    gate: gateKeys.pytest,
    collect: ({ repoRoot, repository, workflows, warnings, scanContext }) =>
      collectPytestDiagnostics(repoRoot, repository, workflows, warnings, scanContext),
  },
  {
    id: "pytest-xdist-installed-but-not-used",
    gate: gateKeys.pytest,
    collect: ({ repoRoot, repository, workflows, warnings, scanContext }) =>
      collectPytestXdistInstalledButNotUsedDiagnostics(
        repoRoot,
        repository,
        workflows,
        warnings,
        scanContext,
      ),
  },
] satisfies readonly RepositoryDiagnosticCollector[];

export const pythonDiagnosticCollectors = [
  {
    id: "avoid-mypy-production-bundle",
    gate: gateKeys.pythonHeavy,
    collect: ({ repoRoot, repository, workflows, warnings, scanContext }) =>
      collectAvoidMypyProductionBundleDiagnostics(
        repoRoot,
        repository,
        workflows,
        warnings,
        scanContext,
      ),
  },
  {
    id: "consider-faster-python-type-checker",
    collect: collectConsiderFasterPythonTypeCheckerDiagnostics,
  },
  {
    id: "consider-mypy-2-upgrade",
    gate: gateKeys.pythonHeavy,
    collect: ({ repoRoot, repository, warnings, scanContext }) =>
      collectConsiderMypy2UpgradeDiagnostics(repoRoot, repository, warnings, scanContext),
  },
  {
    id: "outdated-pydantic-v2",
    gate: gateKeys.pythonHeavy,
    collect: ({ repoRoot, repository, warnings, scanContext }) =>
      collectOutdatedPydanticV2Diagnostics(repoRoot, repository, warnings, scanContext),
  },
  {
    id: "prefer-moto-5-1-21",
    gate: gateKeys.pythonHeavy,
    collect: ({ repoRoot, repository, warnings, scanContext }) =>
      collectPreferMoto5121Diagnostics(repoRoot, repository, warnings, scanContext),
  },
  {
    id: "prefer-mypy-2-performance-milestone",
    gate: gateKeys.pythonHeavy,
    collect: ({ repoRoot, repository, warnings, scanContext }) =>
      collectMypy2MilestoneDiagnostics(repoRoot, repository, warnings, scanContext),
  },
  {
    id: "prefer-mypy-num-workers",
    gate: gateKeys.pythonHeavy,
    collect: ({ repoRoot, repository, workflows, warnings, scanContext }) =>
      collectPreferMypyNumWorkersDiagnostics(
        repoRoot,
        repository,
        workflows,
        warnings,
        scanContext,
      ),
  },
  {
    id: "prefer-mypy-performance-milestone",
    gate: gateKeys.pythonHeavy,
    collect: ({ repoRoot, repository, warnings, scanContext }) =>
      collectMypyMilestoneDiagnostics(repoRoot, repository, warnings, scanContext),
  },
  {
    id: "prefer-numpy-2-5",
    gate: gateKeys.pythonHeavy,
    collect: (context) => collectPreferNumpy25Diagnostics(context),
  },
  {
    id: "prefer-pandas-3-1",
    gate: gateKeys.pythonHeavy,
    collect: (context) => collectPreferPandas31Diagnostics(context),
  },
  {
    id: "prefer-pandas-v2-or-polars",
    gate: gateKeys.pythonHeavy,
    collect: (context) => collectPreferPandasV2OrPolarsDiagnostics(context),
  },
  {
    id: "prefer-polars-2-1",
    gate: gateKeys.pythonHeavy,
    collect: (context) => collectPreferPolars21Diagnostics(context),
  },
  {
    id: "prefer-pydantic-v2",
    gate: gateKeys.pythonHeavy,
    collect: ({ repoRoot, repository, warnings, scanContext }) =>
      collectPreferPydanticV2Diagnostics(repoRoot, repository, warnings, scanContext),
  },
  {
    id: "prefer-pyright-performance-milestone",
    gate: gateKeys.pythonHeavy,
    collect: ({ repoRoot, repository, warnings, scanContext }) =>
      collectPyrightMilestoneDiagnostics(repoRoot, repository, warnings, scanContext),
  },
  {
    id: "prefer-ruff-format-over-black",
    gate: gateKeys.pythonHeavy,
    collect: ({ repoRoot, repository, warnings, scanContext }) =>
      collectPreferRuffFormatOverBlackDiagnostics(repoRoot, repository, warnings, scanContext),
  },
  {
    id: "prefer-ruff-import-sorting-over-isort",
    gate: gateKeys.pythonHeavy,
    collect: ({ repoRoot, repository, warnings, scanContext }) =>
      collectPreferRuffImportSortingOverIsortDiagnostics(
        repoRoot,
        repository,
        warnings,
        scanContext,
      ),
  },
  {
    id: "prefer-scipy-1-18",
    gate: gateKeys.pythonHeavy,
    collect: (context) => collectPreferScipy118Diagnostics(context),
  },
  {
    id: "prefer-uv-0-12",
    gate: gateKeys.pythonHeavy,
    collect: ({ repoRoot, repository, warnings, scanContext }) =>
      collectPreferModernUvVersionDiagnostics(repoRoot, repository, warnings, scanContext),
  },
  {
    id: "pyramid-config-scan-unrestricted",
    gate: gateKeys.pythonHeavy,
    collect: ({ repoRoot, repository, warnings, scanContext }) =>
      collectPyramidConfigScanDiagnostics(repoRoot, repository, warnings, scanContext),
  },
  {
    id: "hatch-without-uv-installer",
    gate: gateKeys.pythonHeavy,
    collect: ({ repoRoot, repository, warnings, scanContext }) =>
      collectHatchWithoutUvInstallerDiagnostics(repoRoot, repository, warnings, scanContext),
  },
  {
    id: "nox-without-uv-backend",
    gate: gateKeys.pythonHeavy,
    collect: ({ repoRoot, repository, workflows, warnings, scanContext }) =>
      collectNoxWithoutUvBackendDiagnostics(repoRoot, repository, workflows, warnings, scanContext),
  },
  {
    id: "pdm-without-use-uv",
    gate: gateKeys.pythonHeavy,
    collect: ({ repoRoot, repository, warnings, scanContext }) =>
      collectPdmWithoutUseUvDiagnostics(repoRoot, repository, warnings, scanContext),
  },
  {
    id: "python-top-level-heavy-client-init",
    gate: gateKeys.pythonHeavy,
    collect: ({ repoRoot, repository, warnings, scanContext }) =>
      collectPythonTopLevelHeavyClientInitDiagnostics(repoRoot, repository, warnings, scanContext),
  },
  {
    id: "prefer-python-3-11",
    gate: gateKeys.pythonHeavy,
    collect: ({ repoRoot, repository, warnings, scanContext }) =>
      collectPythonVersion311Diagnostics(repoRoot, repository, warnings, scanContext),
  },
  {
    id: "tox-without-tox-uv",
    gate: gateKeys.pythonHeavy,
    collect: ({ repoRoot, repository, warnings, scanContext, corpusIndex }) =>
      collectToxWithoutToxUvDiagnostics(repoRoot, repository, warnings, scanContext, corpusIndex),
  },
] satisfies readonly RepositoryDiagnosticCollector[];
