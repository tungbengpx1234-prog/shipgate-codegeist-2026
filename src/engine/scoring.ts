import {
  buildDependencyGraph,
  computeBlastRadius,
  DependencyGraph,
  detectDependencyCycles,
  findUnresolvedBlockers,
  isIssueDone
} from "./graph";
import {
  AssigneeWorkload,
  BottleneckEntry,
  ChecklistItem,
  DEFAULT_RISK_POLICY,
  IssueReadinessReport,
  JiraIssueNode,
  PriorityLevel,
  ProjectReadinessReport,
  ReadinessVerdict,
  RiskPolicy
} from "./types";

const MS_PER_DAY = 86_400_000;

export function daysBetween(isoDate: string, now: Date): number {
  const parsed = Date.parse(isoDate);
  if (Number.isNaN(parsed)) return 0;
  const diff = Math.floor((now.getTime() - parsed) / MS_PER_DAY);
  return Math.max(0, diff);
}

export function isDateOverdue(dueDate: string | null, now: Date): boolean {
  if (!dueDate) return false;
  const parsed = Date.parse(`${dueDate}T23:59:59Z`);
  if (Number.isNaN(parsed)) return false;
  return parsed < now.getTime();
}

export function isHighPriority(priority: PriorityLevel): boolean {
  return priority === "Highest" || priority === "High";
}

export function verdictFromScore(
  score: number,
  policy: RiskPolicy = DEFAULT_RISK_POLICY,
  hasHardBlock = false
): ReadinessVerdict {
  if (hasHardBlock || score < policy.cautionThreshold) return "BLOCKED";
  if (score < policy.readyThreshold) return "CAUTION";
  return "SHIP_READY";
}

export function evaluateIssueReadiness(
  issue: JiraIssueNode,
  graph: DependencyGraph,
  policy: RiskPolicy = DEFAULT_RISK_POLICY,
  now: Date = new Date()
): IssueReadinessReport {
  const { direct, transitive } = findUnresolvedBlockers(graph, issue.key);
  const cycles = detectDependencyCycles(graph, issue.key);
  const downstreamImpactCount = computeBlastRadius(graph, issue.key);
  const daysSinceUpdate = daysBetween(issue.updatedAt, now);
  const done = isIssueDone(issue);
  const overdue = !done && isDateOverdue(issue.dueDate, now);

  let score = 100;
  const checklist: ChecklistItem[] = [];
  const recommendations: string[] = [];

  if (done) {
    return {
      issueKey: issue.key,
      summary: issue.summary,
      statusName: issue.statusName,
      priority: issue.priority,
      assigneeName: issue.assigneeName,
      score: 100,
      verdict: "SHIP_READY",
      directBlockers: [],
      transitiveBlockers: [],
      circularDependencies: [],
      downstreamImpactCount,
      daysSinceUpdate,
      isOverdue: false,
      checklist: [
        {
          id: "status-done",
          label: "Issue completed",
          passed: true,
          severity: "info",
          detail: `Status is "${issue.statusName}".`
        }
      ],
      recommendations: ["No action needed — issue is already completed."],
      evaluatedAt: now.toISOString()
    };
  }

  // 1. Direct blockers
  if (direct.length > 0) {
    const penalty = Math.min(50, direct.length * policy.directBlockerPenalty);
    score -= penalty;
    checklist.push({
      id: "direct-blockers",
      label: "Zero unresolved direct blockers",
      passed: false,
      severity: "critical",
      detail: `Blocked directly by ${direct.map((b) => b.key).join(", ")}.`
    });
    recommendations.push(
      `Resolve or decouple direct blocker(s): ${direct
        .map((b) => `${b.key} (${b.statusName})`)
        .join(", ")}.`
    );
  } else {
    checklist.push({
      id: "direct-blockers",
      label: "Zero unresolved direct blockers",
      passed: true,
      severity: "info",
      detail: "No open direct blockers detected."
    });
  }

  // 2. Transitive blockers
  if (transitive.length > 0) {
    const penalty = Math.min(25, transitive.length * policy.transitiveBlockerPenalty);
    score -= penalty;
    checklist.push({
      id: "transitive-blockers",
      label: "Zero hidden transitive blockers",
      passed: false,
      severity: "warning",
      detail: `${transitive.length} upstream dependency issue(s) remain open (${transitive
        .slice(0, 3)
        .map((b) => b.key)
        .join(", ")}).`
    });
    recommendations.push(
      `Coordinate with upstream owners on transitive blocker(s): ${transitive
        .slice(0, 3)
        .map((b) => b.key)
        .join(", ")}.`
    );
  } else {
    checklist.push({
      id: "transitive-blockers",
      label: "Zero hidden transitive blockers",
      passed: true,
      severity: "info",
      detail: "Upstream dependency chain is clear."
    });
  }

  // 3. Circular dependencies
  if (cycles.length > 0) {
    score -= 30;
    checklist.push({
      id: "circular-deps",
      label: "Acyclic dependency graph",
      passed: false,
      severity: "critical",
      detail: `Circular dependency detected: ${cycles[0].join(" -> ")}.`
    });
    recommendations.push(
      `Break circular dependency (${cycles[0].join(" -> ")}) before release cut.`
    );
  } else {
    checklist.push({
      id: "circular-deps",
      label: "Acyclic dependency graph",
      passed: true,
      severity: "info",
      detail: "No circular links found."
    });
  }

  // 4. Assignee ownership
  const unassignedHigh = !issue.assigneeName && isHighPriority(issue.priority);
  if (!issue.assigneeName) {
    const penalty = unassignedHigh && policy.strictUnassignedHighPriority ? 20 : 10;
    score -= penalty;
    checklist.push({
      id: "owner-assigned",
      label: "Clear owner assigned",
      passed: false,
      severity: unassignedHigh ? "critical" : "warning",
      detail: unassignedHigh
        ? `${issue.priority} priority issue has no assignee.`
        : "Issue is currently unassigned."
    });
    recommendations.push(
      `Assign an owner immediately${unassignedHigh ? ` (${issue.priority} priority)` : ""}.`
    );
  } else {
    checklist.push({
      id: "owner-assigned",
      label: "Clear owner assigned",
      passed: true,
      severity: "info",
      detail: `Owned by ${issue.assigneeName}.`
    });
  }

  // 5. Overdue check
  if (overdue) {
    score -= 15;
    checklist.push({
      id: "due-date",
      label: "Within target due date",
      passed: false,
      severity: "warning",
      detail: `Past due date (${issue.dueDate}).`
    });
    recommendations.push(`Re-baseline due date (${issue.dueDate}) or escalate delivery.`);
  } else {
    checklist.push({
      id: "due-date",
      label: "Within target due date",
      passed: true,
      severity: "info",
      detail: issue.dueDate ? `Due ${issue.dueDate}.` : "No overdue date."
    });
  }

  // 6. Activity freshness
  if (daysSinceUpdate >= policy.staleDaysThreshold) {
    const penalty = daysSinceUpdate >= policy.staleDaysThreshold * 2 ? 14 : 8;
    score -= penalty;
    checklist.push({
      id: "activity-freshness",
      label: `Active within last ${policy.staleDaysThreshold} days`,
      passed: false,
      severity: "warning",
      detail: `No updates for ${daysSinceUpdate} day(s).`
    });
    recommendations.push(
      `Request a status update — untouched for ${daysSinceUpdate} day(s).`
    );
  } else {
    checklist.push({
      id: "activity-freshness",
      label: `Active within last ${policy.staleDaysThreshold} days`,
      passed: true,
      severity: "info",
      detail: `Updated ${daysSinceUpdate} day(s) ago.`
    });
  }

  const clampedScore = Math.max(0, Math.min(100, Math.round(score)));
  const hasHardBlock =
    cycles.length > 0 ||
    (policy.strictUnassignedHighPriority && unassignedHigh && direct.length > 0);
  const verdict = verdictFromScore(clampedScore, policy, hasHardBlock);

  if (recommendations.length === 0) {
    recommendations.push("Issue meets all ShipGate readiness criteria and is clear to ship.");
  }

  return {
    issueKey: issue.key,
    summary: issue.summary,
    statusName: issue.statusName,
    priority: issue.priority,
    assigneeName: issue.assigneeName,
    score: clampedScore,
    verdict,
    directBlockers: direct,
    transitiveBlockers: transitive,
    circularDependencies: cycles,
    downstreamImpactCount,
    daysSinceUpdate,
    isOverdue: overdue,
    checklist,
    recommendations,
    evaluatedAt: now.toISOString()
  };
}

export function evaluateProjectReadiness(
  projectKey: string,
  issues: JiraIssueNode[],
  policy: RiskPolicy = DEFAULT_RISK_POLICY,
  now: Date = new Date()
): ProjectReadinessReport {
  const graph = buildDependencyGraph(issues);
  const openIssues = issues.filter((i) => !isIssueDone(i));
  const reports = openIssues.map((issue) =>
    evaluateIssueReadiness(issue, graph, policy, now)
  );

  const criticalCycles = detectDependencyCycles(graph);

  let readyCount = 0;
  let cautionCount = 0;
  let blockedCount = 0;
  let scoreSum = 0;
  let unassignedHighPriorityCount = 0;
  let overdueCount = 0;
  let staleCount = 0;

  const workloadMap = new Map<string, AssigneeWorkload>();

  for (const r of reports) {
    scoreSum += r.score;
    if (r.verdict === "SHIP_READY") readyCount += 1;
    else if (r.verdict === "CAUTION") cautionCount += 1;
    else blockedCount += 1;

    if (!r.assigneeName && isHighPriority(r.priority)) unassignedHighPriorityCount += 1;
    if (r.isOverdue) overdueCount += 1;
    if (r.daysSinceUpdate >= policy.staleDaysThreshold) staleCount += 1;

    const owner = r.assigneeName ?? "Unassigned";
    const entry = workloadMap.get(owner) ?? {
      assigneeName: owner,
      openCount: 0,
      highPriorityCount: 0,
      blockedCount: 0
    };
    entry.openCount += 1;
    if (isHighPriority(r.priority)) entry.highPriorityCount += 1;
    if (r.verdict === "BLOCKED") entry.blockedCount += 1;
    workloadMap.set(owner, entry);
  }

  const averageScore =
    reports.length === 0 ? 100 : Math.round(scoreSum / reports.length);

  // Bottlenecks ranked by blast radius (open downstream issues transitively unblocked)
  const bottlenecks: BottleneckEntry[] = openIssues
    .map((issue) => {
      const blastRadius = computeBlastRadius(graph, issue.key);
      const directBlockedCount = Array.from(graph.blocks.get(issue.key) ?? []).filter(
        (childKey) => !isIssueDone(graph.nodes.get(childKey))
      ).length;
      return {
        key: issue.key,
        summary: issue.summary,
        statusName: issue.statusName,
        priority: issue.priority,
        assigneeName: issue.assigneeName,
        blastRadius,
        directBlockedCount,
        daysSinceUpdate: daysBetween(issue.updatedAt, now)
      };
    })
    .filter((b) => b.blastRadius > 0)
    .sort((a, b) => b.blastRadius - a.blastRadius || b.directBlockedCount - a.directBlockedCount)
    .slice(0, 10);

  const highestRiskIssues = [...reports]
    .sort((a, b) => a.score - b.score || b.downstreamImpactCount - a.downstreamImpactCount)
    .slice(0, 10);

  const workload = Array.from(workloadMap.values()).sort(
    (a, b) => b.blockedCount - a.blockedCount || b.openCount - a.openCount
  );

  const hasHardProjectBlock =
    criticalCycles.length > 0 ||
    (reports.length > 0 && blockedCount / reports.length >= 0.35);
  const verdict = verdictFromScore(averageScore, policy, hasHardProjectBlock);

  return {
    projectKey,
    totalOpenIssues: openIssues.length,
    readyCount,
    cautionCount,
    blockedCount,
    averageScore,
    verdict,
    criticalCycles,
    topBottlenecks: bottlenecks,
    highestRiskIssues,
    workload,
    unassignedHighPriorityCount,
    overdueCount,
    staleCount,
    evaluatedAt: now.toISOString()
  };
}
