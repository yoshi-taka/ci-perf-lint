export type AptPackageAction =
  "upgrade" | "dist-upgrade" | "full-upgrade" | "update" | "install" | "other";

const upgradeActions = new Set<AptPackageAction>(["upgrade", "dist-upgrade", "full-upgrade"]);

/** Upgrading inside an image build re-downloads and rewrites layers. */
export function aptUpgradeIsWasteful(action: AptPackageAction, simulated: boolean): boolean {
  return !simulated && upgradeActions.has(action);
}
