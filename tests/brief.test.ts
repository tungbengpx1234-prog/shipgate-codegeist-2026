import { describe, expect, it } from "vitest";
import {
  buildAdfIssueComment,
  formatIssueBriefMarkdown,
  formatProjectBriefMarkdown
} from "../src/engine/brief";
import { buildDependencyGraph } from "../src/engine/graph";
import {
  evaluateIssueReadiness,
  evaluateProjectReadiness
} from "../src/engine/scoring";
import { DEFAULT_RISK_POLICY, JiraIssueNode } from "../src/engine/types";

const sampleIssue: JiraIssueNode = {
  key: "ENG-7",
  summary: "Ship OAuth callback hardening",
  issueType: "Bug",
  statusName: "In Progress",
  statusCategory: "indeterminate",
  priority: "High",
  assigneeName: "Tung Luu",
  assigneeAccountId: "acc-tung",
  dueDate: "2026-12-22",
  updatedAt: "2026-12-18T08:00:00Z",
  createdAt: "2026-12-12T08:00:00Z",
  labels: ["security"],
  storyPoints: 3,
  links: []
};

describe("Brief & ADF Formatting", () => {
  it("formats markdown briefs for both issue and project reports", () => {
    const now = new Date("2026-12-18T12:00:00Z");
    const graph = buildDependencyGraph([sampleIssue]);
    const issueReport = evaluateIssueReadiness(
      sampleIssue,
      graph,
      DEFAULT_RISK_POLICY,
      now
    );
    const projectReport = evaluateProjectReadiness(
      "ENG",
      [sampleIssue],
      DEFAULT_RISK_POLICY,
      now
    );

    const issueMd = formatIssueBriefMarkdown(issueReport);
    expect(issueMd).toContain("ShipGate Readiness Brief — ENG-7");
    expect(issueMd).toContain("SHIP_READY");

    const projectMd = formatProjectBriefMarkdown(projectReport);
    expect(projectMd).toContain("ShipGate Release Control — Project ENG");
    expect(projectMd).toContain("100/100");
  });

  it("builds valid Atlassian Document Format (ADF) version 1 payload for Jira comments", () => {
    const now = new Date("2026-12-18T12:00:00Z");
    const graph = buildDependencyGraph([sampleIssue]);
    const report = evaluateIssueReadiness(sampleIssue, graph, DEFAULT_RISK_POLICY, now);
    const adf = buildAdfIssueComment(report) as {
      type: string;
      version: number;
      content: Array<{ type: string }>;
    };

    expect(adf.type).toBe("doc");
    expect(adf.version).toBe(1);
    expect(Array.isArray(adf.content)).toBe(true);
    expect(adf.content.some((node) => node.type === "bulletList")).toBe(true);
  });
});
