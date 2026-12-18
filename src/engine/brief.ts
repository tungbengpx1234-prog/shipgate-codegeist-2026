import { IssueReadinessReport, ProjectReadinessReport } from "./types";

export function formatIssueBriefMarkdown(report: IssueReadinessReport): string {
  const lines: string[] = [
    `### ShipGate Readiness Brief — ${report.issueKey}`,
    `- **Verdict:** ${report.verdict} (Score: **${report.score}/100**)`,
    `- **Status:** ${report.statusName} | **Priority:** ${report.priority} | **Owner:** ${report.assigneeName ?? "Unassigned"}`,
    `- **Direct Blockers:** ${report.directBlockers.length} | **Transitive Blockers:** ${report.transitiveBlockers.length} | **Downstream Blast Radius:** ${report.downstreamImpactCount}`
  ];

  if (report.circularDependencies.length > 0) {
    lines.push(
      `- **Circular Dependency Alert:** ${report.circularDependencies
        .map((c) => c.join(" -> "))
        .join("; ")}`
    );
  }

  lines.push("", "**Checklist:**");
  for (const item of report.checklist) {
    const icon = item.passed ? "[PASS]" : item.severity === "critical" ? "[BLOCK]" : "[WARN]";
    lines.push(`- ${icon} ${item.label}: ${item.detail}`);
  }

  lines.push("", "**Recommended Actions:**");
  for (const rec of report.recommendations) {
    lines.push(`- ${rec}`);
  }

  lines.push("", `_Evaluated by ShipGate at ${report.evaluatedAt}_`);
  return lines.join("\n");
}

export function formatProjectBriefMarkdown(report: ProjectReadinessReport): string {
  const lines: string[] = [
    `### ShipGate Release Control — Project ${report.projectKey}`,
    `- **Overall Verdict:** ${report.verdict} (Average Score: **${report.averageScore}/100**)`,
    `- **Open Issues:** ${report.totalOpenIssues} (${report.readyCount} Ready / ${report.cautionCount} Caution / ${report.blockedCount} Blocked)`,
    `- **Risk Signals:** ${report.unassignedHighPriorityCount} unassigned High/Highest, ${report.overdueCount} overdue, ${report.staleCount} stale, ${report.criticalCycles.length} cycle(s)`
  ];

  if (report.topBottlenecks.length > 0) {
    lines.push("", "**Top Critical-Path Bottlenecks (by Blast Radius):**");
    for (const b of report.topBottlenecks.slice(0, 5)) {
      lines.push(
        `- **${b.key}** (${b.statusName}, ${b.priority}, Owner: ${b.assigneeName ?? "Unassigned"}) — unblocks **${b.blastRadius}** open issue(s): ${b.summary}`
      );
    }
  }

  lines.push("", `_Evaluated by ShipGate at ${report.evaluatedAt}_`);
  return lines.join("\n");
}

/**
 * Formats an IssueReadinessReport as valid Atlassian Document Format (ADF)
 * for Jira REST API v3 /rest/api/3/issue/{key}/comment.
 */
export function buildAdfIssueComment(report: IssueReadinessReport): Record<string, unknown> {
  const summaryText = `ShipGate Verdict: ${report.verdict} (${report.score}/100) — ${report.directBlockers.length} direct blocker(s), ${report.transitiveBlockers.length} transitive blocker(s), ${report.downstreamImpactCount} downstream issue(s) impacted.`;

  const bulletItems = report.recommendations.map((rec) => ({
    type: "listItem",
    content: [
      {
        type: "paragraph",
        content: [{ type: "text", text: rec }]
      }
    ]
  }));

  const checklistItems = report.checklist.map((item) => ({
    type: "listItem",
    content: [
      {
        type: "paragraph",
        content: [
          {
            type: "text",
            text: `[${item.passed ? "PASS" : item.severity.toUpperCase()}] ${item.label}: `,
            marks: [{ type: "strong" }]
          },
          { type: "text", text: item.detail }
        ]
      }
    ]
  }));

  return {
    type: "doc",
    version: 1,
    content: [
      {
        type: "heading",
        attrs: { level: 3 },
        content: [{ type: "text", text: `ShipGate Readiness Brief — ${report.issueKey}` }]
      },
      {
        type: "paragraph",
        content: [{ type: "text", text: summaryText }]
      },
      {
        type: "heading",
        attrs: { level: 4 },
        content: [{ type: "text", text: "Readiness Checklist" }]
      },
      {
        type: "bulletList",
        content: checklistItems
      },
      {
        type: "heading",
        attrs: { level: 4 },
        content: [{ type: "text", text: "Next Actions" }]
      },
      {
        type: "bulletList",
        content: bulletItems
      },
      {
        type: "paragraph",
        content: [
          {
            type: "text",
            text: `Generated automatically by ShipGate at ${report.evaluatedAt}`,
            marks: [{ type: "em" }]
          }
        ]
      }
    ]
  };
}
