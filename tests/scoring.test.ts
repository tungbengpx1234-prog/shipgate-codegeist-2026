import { describe, expect, it } from "vitest";
import { buildDependencyGraph } from "../src/engine/graph";
import {
  evaluateIssueReadiness,
  evaluateProjectReadiness
} from "../src/engine/scoring";
import { DEFAULT_RISK_POLICY, JiraIssueNode } from "../src/engine/types";

const FIXED_NOW = new Date("2026-12-18T12:00:00Z");

function makeIssue(overrides: Partial<JiraIssueNode> & { key: string }): JiraIssueNode {
  return {
    summary: `Task ${overrides.key}`,
    issueType: "Story",
    statusName: "In Progress",
    statusCategory: "indeterminate",
    priority: "Medium",
    assigneeName: "Minh Nguyen",
    assigneeAccountId: "acc-minh",
    dueDate: "2026-12-25",
    updatedAt: "2026-12-17T10:00:00Z",
    createdAt: "2026-12-01T10:00:00Z",
    labels: [],
    storyPoints: 5,
    links: [],
    ...overrides
  };
}

describe("ShipGate Scoring Engine", () => {
  it("scores a healthy, owned, fresh, unblocked issue as 100 SHIP_READY", () => {
    const issue = makeIssue({ key: "ENG-1" });
    const graph = buildDependencyGraph([issue]);
    const report = evaluateIssueReadiness(issue, graph, DEFAULT_RISK_POLICY, FIXED_NOW);

    expect(report.score).toBe(100);
    expect(report.verdict).toBe("SHIP_READY");
    expect(report.checklist.every((c) => c.passed)).toBe(true);
  });

  it("penalizes direct blockers, transitive blockers, unassigned high priority, overdue, and staleness", () => {
    const issues: JiraIssueNode[] = [
      makeIssue({
        key: "ENG-100",
        priority: "Highest",
        assigneeName: null,
        assigneeAccountId: null,
        dueDate: "2026-12-10",
        updatedAt: "2026-12-05T10:00:00Z",
        links: [{ key: "ENG-101", relation: "blocked_by", linkTypeName: "Blocks" }]
      }),
      makeIssue({
        key: "ENG-101",
        links: [{ key: "ENG-102", relation: "blocked_by", linkTypeName: "Blocks" }]
      }),
      makeIssue({ key: "ENG-102" })
    ];

    const graph = buildDependencyGraph(issues);
    const report = evaluateIssueReadiness(
      issues[0],
      graph,
      DEFAULT_RISK_POLICY,
      FIXED_NOW
    );

    expect(report.verdict).toBe("BLOCKED");
    expect(report.score).toBeLessThan(35);
    expect(report.isOverdue).toBe(true);
    expect(report.daysSinceUpdate).toBe(13);
    expect(report.directBlockers).toHaveLength(1);
    expect(report.transitiveBlockers).toHaveLength(1);
    expect(report.recommendations.length).toBeGreaterThanOrEqual(4);
  });

  it("hard-blocks any issue participating in a circular dependency", () => {
    const issues: JiraIssueNode[] = [
      makeIssue({
        key: "CYC-1",
        links: [{ key: "CYC-2", relation: "blocked_by", linkTypeName: "Blocks" }]
      }),
      makeIssue({
        key: "CYC-2",
        links: [{ key: "CYC-1", relation: "blocked_by", linkTypeName: "Blocks" }]
      })
    ];

    const graph = buildDependencyGraph(issues);
    const report = evaluateIssueReadiness(
      issues[0],
      graph,
      DEFAULT_RISK_POLICY,
      FIXED_NOW
    );

    expect(report.circularDependencies).toHaveLength(1);
    expect(report.verdict).toBe("BLOCKED");
  });

  it("computes project-level release control metrics and ranks bottlenecks by blast radius", () => {
    const issues: JiraIssueNode[] = [
      makeIssue({
        key: "REL-1",
        summary: "Database schema migration",
        priority: "Highest",
        links: [
          { key: "REL-2", relation: "blocks", linkTypeName: "Blocks" },
          { key: "REL-3", relation: "blocks", linkTypeName: "Blocks" }
        ]
      }),
      makeIssue({
        key: "REL-2",
        summary: "API v2 endpoints",
        links: [{ key: "REL-4", relation: "blocks", linkTypeName: "Blocks" }]
      }),
      makeIssue({ key: "REL-3", summary: "Billing worker" }),
      makeIssue({ key: "REL-4", summary: "Frontend checkout" }),
      makeIssue({
        key: "REL-5",
        summary: "Release notes",
        statusName: "Done",
        statusCategory: "done"
      })
    ];

    const report = evaluateProjectReadiness("REL", issues, DEFAULT_RISK_POLICY, FIXED_NOW);

    expect(report.projectKey).toBe("REL");
    expect(report.totalOpenIssues).toBe(4);
    expect(report.topBottlenecks[0].key).toBe("REL-1");
    expect(report.topBottlenecks[0].blastRadius).toBe(3);
    expect(report.topBottlenecks[1].key).toBe("REL-2");
    expect(report.topBottlenecks[1].blastRadius).toBe(1);
    expect(report.workload.length).toBeGreaterThan(0);
  });
});
