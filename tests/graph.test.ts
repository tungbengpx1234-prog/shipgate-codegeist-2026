import { describe, expect, it } from "vitest";
import {
  buildDependencyGraph,
  computeBlastRadius,
  detectDependencyCycles,
  findUnresolvedBlockers
} from "../src/engine/graph";
import { JiraIssueNode } from "../src/engine/types";

function makeIssue(overrides: Partial<JiraIssueNode> & { key: string }): JiraIssueNode {
  return {
    summary: `Summary for ${overrides.key}`,
    issueType: "Task",
    statusName: "In Progress",
    statusCategory: "indeterminate",
    priority: "Medium",
    assigneeName: "Alex Chen",
    assigneeAccountId: "acc-1",
    dueDate: null,
    updatedAt: "2026-12-18T10:00:00Z",
    createdAt: "2026-12-10T10:00:00Z",
    labels: [],
    storyPoints: 3,
    links: [],
    ...overrides
  };
}

describe("Dependency Graph Engine", () => {
  it("identifies direct and transitive unresolved blockers while skipping Done blockers", () => {
    const issues: JiraIssueNode[] = [
      makeIssue({
        key: "ENG-1",
        links: [
          { key: "ENG-2", relation: "blocked_by", linkTypeName: "Blocks" },
          { key: "ENG-DONE", relation: "blocked_by", linkTypeName: "Blocks" }
        ]
      }),
      makeIssue({
        key: "ENG-2",
        links: [{ key: "ENG-3", relation: "blocked_by", linkTypeName: "Blocks" }]
      }),
      makeIssue({
        key: "ENG-3",
        links: [{ key: "ENG-4", relation: "blocked_by", linkTypeName: "Blocks" }]
      }),
      makeIssue({ key: "ENG-4" }),
      makeIssue({
        key: "ENG-DONE",
        statusName: "Done",
        statusCategory: "done"
      })
    ];

    const graph = buildDependencyGraph(issues);
    const { direct, transitive } = findUnresolvedBlockers(graph, "ENG-1");

    expect(direct.map((b) => b.key)).toEqual(["ENG-2"]);
    expect(transitive.map((b) => b.key)).toEqual(["ENG-3", "ENG-4"]);
    expect(transitive[1].depth).toBe(3);
    expect(transitive[1].path).toEqual(["ENG-1", "ENG-2", "ENG-3", "ENG-4"]);
  });

  it("computes downstream blast radius across multi-hop dependency chains", () => {
    const issues: JiraIssueNode[] = [
      makeIssue({
        key: "CORE-1",
        links: [
          { key: "APP-1", relation: "blocks", linkTypeName: "Blocks" },
          { key: "APP-2", relation: "blocks", linkTypeName: "Blocks" }
        ]
      }),
      makeIssue({
        key: "APP-1",
        links: [{ key: "APP-3", relation: "blocks", linkTypeName: "Blocks" }]
      }),
      makeIssue({ key: "APP-2" }),
      makeIssue({ key: "APP-3" }),
      makeIssue({
        key: "APP-DONE",
        statusName: "Done",
        statusCategory: "done",
        links: [{ key: "CORE-1", relation: "blocked_by", linkTypeName: "Blocks" }]
      })
    ];

    const graph = buildDependencyGraph(issues);
    // CORE-1 blocks APP-1, APP-2, and transitively APP-3 (APP-DONE is ignored)
    expect(computeBlastRadius(graph, "CORE-1")).toBe(3);
    expect(computeBlastRadius(graph, "APP-1")).toBe(1);
    expect(computeBlastRadius(graph, "APP-3")).toBe(0);
  });

  it("detects circular dependencies and deduplicates rotated cycles", () => {
    const issues: JiraIssueNode[] = [
      makeIssue({
        key: "ENG-10",
        links: [{ key: "ENG-11", relation: "blocked_by", linkTypeName: "Blocks" }]
      }),
      makeIssue({
        key: "ENG-11",
        links: [{ key: "ENG-12", relation: "blocked_by", linkTypeName: "Blocks" }]
      }),
      makeIssue({
        key: "ENG-12",
        links: [{ key: "ENG-10", relation: "blocked_by", linkTypeName: "Blocks" }]
      })
    ];

    const graph = buildDependencyGraph(issues);
    const cycles = detectDependencyCycles(graph);

    expect(cycles).toHaveLength(1);
    expect(cycles[0]).toEqual(["ENG-10", "ENG-11", "ENG-12", "ENG-10"]);
  });

  it("ignores cycles involving completed issues", () => {
    const issues: JiraIssueNode[] = [
      makeIssue({
        key: "ENG-20",
        links: [{ key: "ENG-21", relation: "blocked_by", linkTypeName: "Blocks" }]
      }),
      makeIssue({
        key: "ENG-21",
        statusName: "Done",
        statusCategory: "done",
        links: [{ key: "ENG-20", relation: "blocked_by", linkTypeName: "Blocks" }]
      })
    ];

    const graph = buildDependencyGraph(issues);
    expect(detectDependencyCycles(graph)).toHaveLength(0);
  });
});
