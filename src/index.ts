import Resolver from "@forge/resolver";
import {
  formatIssueBriefMarkdown,
  formatProjectBriefMarkdown
} from "./engine/brief";
import { buildDependencyGraph } from "./engine/graph";
import {
  evaluateIssueReadiness,
  evaluateProjectReadiness
} from "./engine/scoring";
import { RiskPolicy } from "./engine/types";
import {
  fetchIssueNeighborhood,
  fetchProjectIssues,
  postReadinessComment,
  syncRiskLabel
} from "./services/jira";
import {
  appendProjectSnapshot,
  appendTriggerAudit,
  getProjectPolicy,
  getProjectSnapshots,
  getTriggerAuditLog,
  saveProjectPolicy
} from "./services/store";

const resolver = new Resolver();

function extractProjectKey(issueKey: string): string {
  const idx = issueKey.indexOf("-");
  return idx > 0 ? issueKey.slice(0, idx).toUpperCase() : "DEFAULT";
}

resolver.define("getIssueReadiness", async (req) => {
  const issueKey =
    (req.payload?.issueKey as string | undefined) ??
    (req.context?.extension?.issue?.key as string | undefined);
  if (!issueKey) {
    throw new Error("Missing issueKey in resolver context.");
  }

  const projectKey = extractProjectKey(issueKey);
  const [policy, neighborhood] = await Promise.all([
    getProjectPolicy(projectKey),
    fetchIssueNeighborhood(issueKey, "user")
  ]);

  const graph = buildDependencyGraph(neighborhood.issues);
  const report = evaluateIssueReadiness(neighborhood.root, graph, policy);

  return {
    report,
    policy,
    labels: neighborhood.root.labels,
    scannedIssueCount: neighborhood.issues.length
  };
});

resolver.define("postIssueBrief", async (req) => {
  const issueKey =
    (req.payload?.issueKey as string | undefined) ??
    (req.context?.extension?.issue?.key as string | undefined);
  if (!issueKey) {
    throw new Error("Missing issueKey.");
  }

  const projectKey = extractProjectKey(issueKey);
  const [policy, neighborhood] = await Promise.all([
    getProjectPolicy(projectKey),
    fetchIssueNeighborhood(issueKey, "user")
  ]);

  const graph = buildDependencyGraph(neighborhood.issues);
  const report = evaluateIssueReadiness(neighborhood.root, graph, policy);
  const comment = await postReadinessComment(issueKey, report, "user");

  return {
    commentId: comment.id,
    score: report.score,
    verdict: report.verdict
  };
});

resolver.define("syncIssueRiskLabel", async (req) => {
  const issueKey =
    (req.payload?.issueKey as string | undefined) ??
    (req.context?.extension?.issue?.key as string | undefined);
  if (!issueKey) {
    throw new Error("Missing issueKey.");
  }

  const projectKey = extractProjectKey(issueKey);
  const [policy, neighborhood] = await Promise.all([
    getProjectPolicy(projectKey),
    fetchIssueNeighborhood(issueKey, "user")
  ]);

  const graph = buildDependencyGraph(neighborhood.issues);
  const report = evaluateIssueReadiness(neighborhood.root, graph, policy);
  const result = await syncRiskLabel(
    issueKey,
    report.verdict,
    neighborhood.root.labels,
    "user"
  );

  return {
    labeled: result.labeled,
    verdict: report.verdict
  };
});

resolver.define("getProjectReadiness", async (req) => {
  const projectKey =
    (req.payload?.projectKey as string | undefined) ??
    (req.context?.extension?.project?.key as string | undefined);
  if (!projectKey) {
    throw new Error("Missing projectKey in resolver context.");
  }

  const [policy, issues, snapshots, auditLog] = await Promise.all([
    getProjectPolicy(projectKey),
    fetchProjectIssues(projectKey, "user"),
    getProjectSnapshots(projectKey),
    getTriggerAuditLog(projectKey)
  ]);

  const report = evaluateProjectReadiness(projectKey, issues, policy);

  return {
    report,
    policy,
    snapshots,
    auditLog
  };
});

resolver.define("saveProjectSnapshot", async (req) => {
  const projectKey =
    (req.payload?.projectKey as string | undefined) ??
    (req.context?.extension?.project?.key as string | undefined);
  if (!projectKey) {
    throw new Error("Missing projectKey.");
  }

  const [policy, issues] = await Promise.all([
    getProjectPolicy(projectKey),
    fetchProjectIssues(projectKey, "user")
  ]);

  const report = evaluateProjectReadiness(projectKey, issues, policy);
  const snapshots = await appendProjectSnapshot(report);

  return { report, snapshots };
});

resolver.define("saveProjectPolicy", async (req) => {
  const projectKey =
    (req.payload?.projectKey as string | undefined) ??
    (req.context?.extension?.project?.key as string | undefined);
  if (!projectKey) {
    throw new Error("Missing projectKey.");
  }

  const partial = (req.payload?.policy ?? {}) as Partial<RiskPolicy>;
  const policy = await saveProjectPolicy(projectKey, partial);
  return { policy };
});

export const handler = resolver.getDefinitions();

// ============================================================================
// Rovo Agent Actions (Zero-cost Atlassian Rovo runtime integration)
// ============================================================================

export async function analyzeIssueAction(payload: { issueKey?: string }) {
  const issueKey = payload?.issueKey?.trim().toUpperCase();
  if (!issueKey) {
    return { error: "Please provide a valid Jira issueKey (e.g. ENG-42)." };
  }

  const projectKey = extractProjectKey(issueKey);
  const [policy, neighborhood] = await Promise.all([
    getProjectPolicy(projectKey),
    fetchIssueNeighborhood(issueKey, "app")
  ]);

  const graph = buildDependencyGraph(neighborhood.issues);
  const report = evaluateIssueReadiness(neighborhood.root, graph, policy);

  return {
    issueKey: report.issueKey,
    score: report.score,
    verdict: report.verdict,
    directBlockers: report.directBlockers,
    transitiveBlockers: report.transitiveBlockers,
    circularDependencies: report.circularDependencies,
    downstreamImpactCount: report.downstreamImpactCount,
    recommendations: report.recommendations,
    markdownBrief: formatIssueBriefMarkdown(report)
  };
}

export async function analyzeProjectAction(payload: { projectKey?: string }) {
  const projectKey = payload?.projectKey?.trim().toUpperCase();
  if (!projectKey) {
    return { error: "Please provide a valid Jira projectKey (e.g. ENG)." };
  }

  const [policy, issues] = await Promise.all([
    getProjectPolicy(projectKey),
    fetchProjectIssues(projectKey, "app")
  ]);

  const report = evaluateProjectReadiness(projectKey, issues, policy);

  return {
    projectKey: report.projectKey,
    averageScore: report.averageScore,
    verdict: report.verdict,
    totalOpenIssues: report.totalOpenIssues,
    readyCount: report.readyCount,
    cautionCount: report.cautionCount,
    blockedCount: report.blockedCount,
    criticalCycles: report.criticalCycles,
    topBottlenecks: report.topBottlenecks,
    markdownBrief: formatProjectBriefMarkdown(report)
  };
}

export async function getHistoryAction(payload: { projectKey?: string }) {
  const projectKey = payload?.projectKey?.trim().toUpperCase();
  if (!projectKey) {
    return { error: "Please provide a valid Jira projectKey (e.g. ENG)." };
  }

  const [snapshots, auditLog] = await Promise.all([
    getProjectSnapshots(projectKey),
    getTriggerAuditLog(projectKey)
  ]);

  const latest = snapshots[0] ?? null;
  const previous = snapshots[1] ?? null;
  const scoreDelta =
    latest && previous ? latest.averageScore - previous.averageScore : null;

  return {
    projectKey,
    snapshotCount: snapshots.length,
    latestSnapshot: latest,
    scoreDelta,
    snapshots: snapshots.slice(0, 10),
    recentTriggerEvents: auditLog.slice(0, 10)
  };
}

export async function postBriefAction(payload: { issueKey?: string }) {
  const issueKey = payload?.issueKey?.trim().toUpperCase();
  if (!issueKey) {
    return { error: "Please provide a valid Jira issueKey (e.g. ENG-42)." };
  }

  const projectKey = extractProjectKey(issueKey);
  const [policy, neighborhood] = await Promise.all([
    getProjectPolicy(projectKey),
    fetchIssueNeighborhood(issueKey, "app")
  ]);

  const graph = buildDependencyGraph(neighborhood.issues);
  const report = evaluateIssueReadiness(neighborhood.root, graph, policy);
  const comment = await postReadinessComment(issueKey, report, "app");

  return {
    status: "posted",
    issueKey: report.issueKey,
    commentId: comment.id,
    score: report.score,
    verdict: report.verdict
  };
}

// ============================================================================
// Forge Jira Event Trigger (Continuous Readiness Monitoring)
// ============================================================================

export async function onIssueUpdatedTrigger(event: {
  issue?: { key?: string };
}) {
  const issueKey = event?.issue?.key;
  if (!issueKey) return;

  try {
    const projectKey = extractProjectKey(issueKey);
    const [policy, neighborhood] = await Promise.all([
      getProjectPolicy(projectKey),
      fetchIssueNeighborhood(issueKey, "app", 2, 20)
    ]);

    const graph = buildDependencyGraph(neighborhood.issues);
    const report = evaluateIssueReadiness(neighborhood.root, graph, policy);

    await appendTriggerAudit({
      issueKey: report.issueKey,
      projectKey,
      score: report.score,
      verdict: report.verdict,
      directBlockerCount: report.directBlockers.length,
      updatedAt: report.evaluatedAt
    });
  } catch (err) {
    console.error("ShipGate trigger evaluation skipped:", err);
  }
}
