import { kvs } from "@forge/kvs";
import {
  DEFAULT_RISK_POLICY,
  ProjectReadinessReport,
  ReadinessSnapshot,
  RiskPolicy,
  TriggerAuditEntry
} from "../engine/types";

const MAX_SNAPSHOTS = 20;
const MAX_AUDIT_ENTRIES = 30;

function policyKey(projectKey: string): string {
  return `shipgate:policy:${projectKey.toUpperCase()}`;
}

function snapshotsKey(projectKey: string): string {
  return `shipgate:snapshots:${projectKey.toUpperCase()}`;
}

function auditKey(projectKey: string): string {
  return `shipgate:audit:${projectKey.toUpperCase()}`;
}

export async function getProjectPolicy(projectKey: string): Promise<RiskPolicy> {
  try {
    const stored = await kvs.get<Partial<RiskPolicy>>(policyKey(projectKey));
    if (!stored) return { ...DEFAULT_RISK_POLICY };
    return {
      staleDaysThreshold: clampNumber(
        stored.staleDaysThreshold,
        1,
        60,
        DEFAULT_RISK_POLICY.staleDaysThreshold
      ),
      directBlockerPenalty: clampNumber(
        stored.directBlockerPenalty,
        5,
        50,
        DEFAULT_RISK_POLICY.directBlockerPenalty
      ),
      transitiveBlockerPenalty: clampNumber(
        stored.transitiveBlockerPenalty,
        2,
        25,
        DEFAULT_RISK_POLICY.transitiveBlockerPenalty
      ),
      strictUnassignedHighPriority:
        typeof stored.strictUnassignedHighPriority === "boolean"
          ? stored.strictUnassignedHighPriority
          : DEFAULT_RISK_POLICY.strictUnassignedHighPriority,
      readyThreshold: clampNumber(
        stored.readyThreshold,
        50,
        95,
        DEFAULT_RISK_POLICY.readyThreshold
      ),
      cautionThreshold: clampNumber(
        stored.cautionThreshold,
        20,
        79,
        DEFAULT_RISK_POLICY.cautionThreshold
      )
    };
  } catch {
    return { ...DEFAULT_RISK_POLICY };
  }
}

export async function saveProjectPolicy(
  projectKey: string,
  partial: Partial<RiskPolicy>
): Promise<RiskPolicy> {
  const current = await getProjectPolicy(projectKey);
  const merged: RiskPolicy = {
    staleDaysThreshold: clampNumber(
      partial.staleDaysThreshold ?? current.staleDaysThreshold,
      1,
      60,
      DEFAULT_RISK_POLICY.staleDaysThreshold
    ),
    directBlockerPenalty: clampNumber(
      partial.directBlockerPenalty ?? current.directBlockerPenalty,
      5,
      50,
      DEFAULT_RISK_POLICY.directBlockerPenalty
    ),
    transitiveBlockerPenalty: clampNumber(
      partial.transitiveBlockerPenalty ?? current.transitiveBlockerPenalty,
      2,
      25,
      DEFAULT_RISK_POLICY.transitiveBlockerPenalty
    ),
    strictUnassignedHighPriority:
      typeof partial.strictUnassignedHighPriority === "boolean"
        ? partial.strictUnassignedHighPriority
        : current.strictUnassignedHighPriority,
    readyThreshold: clampNumber(
      partial.readyThreshold ?? current.readyThreshold,
      50,
      95,
      DEFAULT_RISK_POLICY.readyThreshold
    ),
    cautionThreshold: clampNumber(
      partial.cautionThreshold ?? current.cautionThreshold,
      20,
      79,
      DEFAULT_RISK_POLICY.cautionThreshold
    )
  };
  await kvs.set(policyKey(projectKey), merged);
  return merged;
}

export async function getProjectSnapshots(projectKey: string): Promise<ReadinessSnapshot[]> {
  try {
    const data = await kvs.get<ReadinessSnapshot[]>(snapshotsKey(projectKey));
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

export async function appendProjectSnapshot(
  report: ProjectReadinessReport
): Promise<ReadinessSnapshot[]> {
  const existing = await getProjectSnapshots(report.projectKey);
  const next: ReadinessSnapshot = {
    id: `${report.projectKey}-${Date.now()}`,
    projectKey: report.projectKey,
    averageScore: report.averageScore,
    verdict: report.verdict,
    totalOpenIssues: report.totalOpenIssues,
    blockedCount: report.blockedCount,
    criticalCycleCount: report.criticalCycles.length,
    capturedAt: report.evaluatedAt
  };
  const updated = [next, ...existing].slice(0, MAX_SNAPSHOTS);
  await kvs.set(snapshotsKey(report.projectKey), updated);
  return updated;
}

export async function getTriggerAuditLog(projectKey: string): Promise<TriggerAuditEntry[]> {
  try {
    const data = await kvs.get<TriggerAuditEntry[]>(auditKey(projectKey));
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

export async function appendTriggerAudit(entry: TriggerAuditEntry): Promise<void> {
  const existing = await getTriggerAuditLog(entry.projectKey);
  const updated = [entry, ...existing].slice(0, MAX_AUDIT_ENTRIES);
  await kvs.set(auditKey(entry.projectKey), updated);
}

function clampNumber(
  value: unknown,
  min: number,
  max: number,
  fallback: number
): number {
  if (typeof value !== "number" || Number.isNaN(value)) return fallback;
  return Math.max(min, Math.min(max, Math.round(value)));
}
