import { describe, it, expect } from "vitest";
import { smoke, VERSION } from "./index.js";

describe("smoke", () => {
  it("reports ok with version", () => {
    const r = smoke();
    expect(r.ok).toBe(true);
    expect(r.version).toBe(VERSION);
  });
});
