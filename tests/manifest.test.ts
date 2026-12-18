import { describe, expect, it } from "vitest";
import { validate } from "@forge/manifest";

describe("Atlassian Forge manifest.yml validation", () => {
  it("passes official @forge/manifest schema validation with zero errors", async () => {
    const result = await validate();
    expect(result.errors).toEqual([]);
    expect(result.success).toBe(true);
  });
});
