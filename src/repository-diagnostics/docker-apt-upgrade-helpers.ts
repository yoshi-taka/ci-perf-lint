import {
  collectDockerfileInstructions,
  type CollectedDockerfileInstruction,
} from "./dockerfile-instructions.ts";
import { directCommand, dockerRunCommands } from "./docker-image-metadata-helpers.ts";
import { aptUpgradeIsWasteful, type AptPackageAction } from "./docker-apt-upgrade-decision.ts";

const valueOptions = new Set([
  "-o",
  "--option",
  "-c",
  "--config-file",
  "-t",
  "--target-release",
  "-S",
  "--snapshot",
]);
const simulationOptions =
  /^(?:--help|--version|--simulate|--just-print|--dry-run|--recon|--no-act|-s|-h)(?:=|$)/;

function aptAction(args: readonly string[]): { action: AptPackageAction; simulated: boolean } {
  let action: AptPackageAction = "other";
  let simulated = false;

  for (let index = 0; index < args.length; index++) {
    const arg = args[index]!;
    if (simulationOptions.test(arg)) {
      simulated = true;
      continue;
    }
    if (valueOptions.has(arg)) {
      index++;
      continue;
    }
    if (arg.startsWith("-")) {
      continue;
    }
    if (action !== "other") {
      continue;
    }
    switch (arg) {
      case "upgrade":
      case "dist-upgrade":
      case "full-upgrade":
      case "update":
      case "install":
        action = arg;
        break;
      default:
        action = "other";
    }
  }

  return { action, simulated };
}

/** True when a Dockerfile RUN performs a real apt upgrade. */
export function instructionUpgradesApt(instruction: CollectedDockerfileInstruction): boolean {
  if (/^ONBUILD\s+RUN\b/i.test(instruction.text.trim())) {
    const run = collectDockerfileInstructions([
      instruction.text.trim().replace(/^ONBUILD\s+/i, ""),
    ])[0];
    return !!run && instructionUpgradesApt(run);
  }

  return dockerRunCommands(instruction).some((tokens) => {
    const { name, args } = directCommand(tokens);
    if (!/^apt(?:-get)?$/.test(name)) {
      return false;
    }
    const { action, simulated } = aptAction(args);
    return aptUpgradeIsWasteful(action, simulated);
  });
}
