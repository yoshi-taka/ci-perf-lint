type ServiceSleepSeverity = "warning" | "suggestion" | "none";

export interface ServiceSleepDecisionInput {
  hasServices: boolean;
  hasFixedSleep: boolean;
  longSleep: boolean;
}

/** Long fixed sleeps are warnings; short ones are exploratory suggestions. */
export function serviceSleepSeverity(input: ServiceSleepDecisionInput): ServiceSleepSeverity {
  if (!input.hasServices || !input.hasFixedSleep) {
    return "none";
  }
  return input.longSleep ? "warning" : "suggestion";
}
