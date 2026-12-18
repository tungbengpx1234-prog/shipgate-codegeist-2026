export type PriorityLevel = "Highest" | "High" | "Medium" | "Low" | "Lowest" | "Unknown";
export type StatusCategory = "new" | "indeterminate" | "done" | "undefined";
export type ReadinessVerdict = "SHIP_READY" | "CAUTION" | "BLOCKED";

export interface IssueLinkRef {
  /** Key of the linked issue, e.g. "ENG-42" */
  key: string;
  /** Direction relative to the source issue: "blocked_by" means source cannot ship until linked issue is done */
  relation: "blocked_by" | "blocks" | "relates";
  /** Original Jira link type name */
  linkTypeName: string;
}

export interface JiraIssueNode {
  key: string;
  summary: string;
  issueType: string;
  statusName: string;
  statusCategory: StatusCategory;
  priority: PriorityLevel;
  assigneeName: string | null;
  assigneeAccountId: string | null;
  dueDate: string | null; // YYYY-MM-DD
  updatedAt: string; // ISO-8601
  createdAt: string; // ISO-8601
  labels: string[];
  storyPoints: number | null;
  links: IssueLinkRef[];
}

export interface RiskPolicy {
  /** Days without updates before an active issue is flagged stale */
  staleDaysThreshold: number;
  /** Penalty weight per unresolved direct blocker */
  directBlockerPenalty: number;
  /** Penalty weight per unresolved transitive blocker */
  transitiveBlockerPenalty: number;
  /** Treat unassigned Highest/High priority issues as strict blockers */
  strictUnassignedHighPriority: boolean;
  /** Score >= readyThreshold => SHIP_READY */
  readyThreshold: number;
  /** Score >= cautionThreshold => CAUTION, else BLOCKED */
  cautionThreshold: number;
}

export const DEFAULT_RISK_POLICY: RiskPolicy = {
  staleDaysThreshold: 5,
  directBlockerPenalty: 22,
  transitiveBlockerPenalty: 10,
  strictUnassignedHighPriority: true,
  readyThreshold: 80,
  cautionThreshold: 55
};

export interface BlockerDetail {
  key: string;
  summary: string;
  statusName: string;
  priority: PriorityLevel;
  assigneeName: string | null;
  depth: number; // 1 = direct blocker, >= 2 = transitive blocker
  path: string[]; // e.g. ["ENG-10", "ENG-12", "ENG-19"]
}

export interface ChecklistItem {
  id: string;
  label: string;
  passed: boolean;
  severity: "info" | "warning" | "critical";
  detail: string;
}

export interface IssueReadinessReport {
  issueKey: string;
  summary: string;
  statusName: string;
  priority: PriorityLevel;
  assigneeName: string | null;
  score: number; // 0-100
  verdict: ReadinessVerdict;
  directBlockers: BlockerDetail[];
  transitiveBlockers: BlockerDetail[];
  circularDependencies: string[][];
  downstreamImpactCount: number;
  daysSinceUpdate: number;
  isOverdue: boolean;
  checklist: ChecklistItem[];
  recommendations: string[];
  evaluatedAt: string;
}

export interface BottleneckEntry {
  key: string;
  summary: string;
  statusName: string;
  priority: PriorityLevel;
  assigneeName: string | null;
  blastRadius: number; // number of open downstream issues transitively blocked by this issue
  directBlockedCount: number;
  daysSinceUpdate: number;
}

export interface AssigneeWorkload {
  assigneeName: string;
  openCount: number;
  highPriorityCount: number;
  blockedCount: number;
}

export interface ProjectReadinessReport {
  projectKey: string;
  totalOpenIssues: number;
  readyCount: number;
  cautionCount: number;
  blockedCount: number;
  averageScore: number;
  verdict: ReadinessVerdict;
  criticalCycles: string[][];
  topBottlenecks: BottleneckEntry[];
  highestRiskIssues: IssueReadinessReport[];
  workload: AssigneeWorkload[];
  unassignedHighPriorityCount: number;
  overdueCount: number;
  staleCount: number;
  evaluatedAt: string;
}

export interface ReadinessSnapshot {
  id: string;
  projectKey: string;
  averageScore: number;
  verdict: ReadinessVerdict;
  totalOpenIssues: number;
  blockedCount: number;
  criticalCycleCount: number;
  capturedAt: string;
}

export interface TriggerAuditEntry {
  issueKey: string;
  projectKey: string;
  score: number;
  verdict: ReadinessVerdict;
  directBlockerCount: number;
  updatedAt: string;
}
