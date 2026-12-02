export const VERSION = "0.1.0";

export interface SmokeResult {
  ok: boolean;
  version: string;
  message: string;
}

export function smoke(): SmokeResult {
  return { ok: true, version: VERSION, message: "prompt-replay-core is alive" };
}

export * from "./schema.js";
export * from "./store.js";
export * from "./runner.js";
export * from "./delta.js";
export * from "./gate.js";
export * from "./export.js";
