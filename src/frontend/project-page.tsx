import React, { useCallback, useEffect, useState } from "react";
import ForgeReconciler, {
  Badge,
  Box,
  Button,
  ButtonGroup,
  DynamicTable,
  EmptyState,
  Heading,
  HelperMessage,
  Inline,
  Label,
  Lozenge,
  ProgressBar,
  SectionMessage,
  Spinner,
  Stack,
  Tab,
  TabList,
  TabPanel,
  Tabs,
  Text,
  Textfield,
  Toggle,
  xcss
} from "@forge/react";
import { invoke } from "@forge/bridge";
import type {
  ProjectReadinessReport,
  ReadinessSnapshot,
  ReadinessVerdict,
  RiskPolicy,
  TriggerAuditEntry
} from "../engine/types";

interface ProjectPayload {
  report: ProjectReadinessReport;
  policy: RiskPolicy;
  snapshots: ReadinessSnapshot[];
  auditLog: TriggerAuditEntry[];
}

const panelStyle = xcss({
  backgroundColor: "elevation.surface.raised",
  padding: "space.250",
  borderRadius: "border.radius.200",
  borderWidth: "border.width",
  borderStyle: "solid",
  borderColor: "color.border"
});

const metricCardStyle = xcss({
  backgroundColor: "elevation.surface.sunken",
  padding: "space.150",
  borderRadius: "border.radius.100"
});

function verdictAppearance(verdict: ReadinessVerdict): "success" | "moved" | "removed" {
  if (verdict === "SHIP_READY") return "success";
  if (verdict === "CAUTION") return "moved";
  return "removed";
}

const ProjectPageApp: React.FC = () => {
  const [data, setData] = useState<ProjectPayload | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [saving, setSaving] = useState<boolean>(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Policy form state
  const [staleDays, setStaleDays] = useState<string>("5");
  const [readyThreshold, setReadyThreshold] = useState<string>("80");
  const [cautionThreshold, setCautionThreshold] = useState<string>("55");
  const [strictUnassigned, setStrictUnassigned] = useState<boolean>(true);

  const loadProject = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await invoke<ProjectPayload>("getProjectReadiness");
      setData(res);
      setStaleDays(String(res.policy.staleDaysThreshold));
      setReadyThreshold(String(res.policy.readyThreshold));
      setCautionThreshold(String(res.policy.cautionThreshold));
      setStrictUnassigned(res.policy.strictUnassignedHighPriority);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load project readiness.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadProject();
  }, [loadProject]);

  const handleCaptureSnapshot = async () => {
    setSaving(true);
    setNotice(null);
    setError(null);
    try {
      const res = await invoke<{
        report: ProjectReadinessReport;
        snapshots: ReadinessSnapshot[];
      }>("saveProjectSnapshot");
      setData((prev) =>
        prev ? { ...prev, report: res.report, snapshots: res.snapshots } : prev
      );
      setNotice(
        `Saved release readiness snapshot (Score: ${res.report.averageScore}/100, Verdict: ${res.report.verdict}).`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save snapshot.");
    } finally {
      setSaving(false);
    }
  };

  const handleSavePolicy = async () => {
    setSaving(true);
    setNotice(null);
    setError(null);
    try {
      await invoke("saveProjectPolicy", {
        policy: {
          staleDaysThreshold: Number(staleDays) || 5,
          readyThreshold: Number(readyThreshold) || 80,
          cautionThreshold: Number(cautionThreshold) || 55,
          strictUnassignedHighPriority: strictUnassigned
        }
      });
      setNotice("Updated project ShipGate Risk Policy. Re-evaluating open issues...");
      await loadProject();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save policy.");
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <Stack space="space.200" alignInline="center">
        <Spinner size="large" />
        <Text>Building project dependency graph and computing ShipGate scores...</Text>
      </Stack>
    );
  }

  if (error && !data) {
    return (
      <SectionMessage appearance="error" title="Could not load ShipGate Release Control">
        <Text>{error}</Text>
      </SectionMessage>
    );
  }

  if (!data) return null;

  const { report, snapshots, auditLog } = data;

  const bottleneckHead = {
    cells: [
      { key: "key", content: "Bottleneck Issue" },
      { key: "blast", content: "Blast Radius" },
      { key: "direct", content: "Direct Blocks" },
      { key: "priority", content: "Priority" },
      { key: "status", content: "Status" },
      { key: "owner", content: "Owner" }
    ]
  };

  const bottleneckRows = report.topBottlenecks.map((b) => ({
    key: `bn-${b.key}`,
    cells: [
      { key: "key", content: `${b.key}: ${b.summary}` },
      {
        key: "blast",
        content: <Badge appearance="important">{b.blastRadius}</Badge>
      },
      { key: "direct", content: String(b.directBlockedCount) },
      { key: "priority", content: b.priority },
      { key: "status", content: b.statusName },
      { key: "owner", content: b.assigneeName ?? "Unassigned" }
    ]
  }));

  const riskHead = {
    cells: [
      { key: "key", content: "Issue" },
      { key: "score", content: "Score" },
      { key: "verdict", content: "Verdict" },
      { key: "blockers", content: "Blockers (D/T)" },
      { key: "owner", content: "Owner" },
      { key: "action", content: "Top Recommendation" }
    ]
  };

  const riskRows = report.highestRiskIssues.map((r) => ({
    key: `risk-${r.issueKey}`,
    cells: [
      { key: "key", content: `${r.issueKey}: ${r.summary}` },
      { key: "score", content: `${r.score}/100` },
      {
        key: "verdict",
        content: (
          <Lozenge appearance={verdictAppearance(r.verdict)}>{r.verdict}</Lozenge>
        )
      },
      {
        key: "blockers",
        content: `${r.directBlockers.length} / ${r.transitiveBlockers.length}`
      },
      { key: "owner", content: r.assigneeName ?? "Unassigned" },
      { key: "action", content: r.recommendations[0] ?? "-" }
    ]
  }));

  const workloadHead = {
    cells: [
      { key: "owner", content: "Assignee" },
      { key: "open", content: "Open Issues" },
      { key: "high", content: "High / Highest" },
      { key: "blocked", content: "Blocked" }
    ]
  };

  const workloadRows = report.workload.map((w) => ({
    key: `wl-${w.assigneeName}`,
    cells: [
      { key: "owner", content: w.assigneeName },
      { key: "open", content: String(w.openCount) },
      { key: "high", content: String(w.highPriorityCount) },
      {
        key: "blocked",
        content: (
          <Badge appearance={w.blockedCount > 0 ? "important" : "default"}>
            {w.blockedCount}
          </Badge>
        )
      }
    ]
  }));

  const snapshotHead = {
    cells: [
      { key: "time", content: "Captured At (UTC)" },
      { key: "score", content: "Avg Score" },
      { key: "verdict", content: "Verdict" },
      { key: "open", content: "Open" },
      { key: "blocked", content: "Blocked" },
      { key: "cycles", content: "Cycles" }
    ]
  };

  const snapshotRows = snapshots.map((s) => ({
    key: s.id,
    cells: [
      { key: "time", content: s.capturedAt },
      { key: "score", content: `${s.averageScore}/100` },
      {
        key: "verdict",
        content: <Lozenge appearance={verdictAppearance(s.verdict)}>{s.verdict}</Lozenge>
      },
      { key: "open", content: String(s.totalOpenIssues) },
      { key: "blocked", content: String(s.blockedCount) },
      { key: "cycles", content: String(s.criticalCycleCount) }
    ]
  }));

  return (
    <Stack space="space.250">
      <Box xcss={panelStyle}>
        <Stack space="space.200">
          <Inline spread="space-between" alignBlock="center">
            <Stack space="space.050">
              <Inline space="space.100" alignBlock="center">
                <Heading as="h2">ShipGate Release Control — {report.projectKey}</Heading>
                <Lozenge appearance={verdictAppearance(report.verdict)} isBold>
                  {report.verdict}
                </Lozenge>
              </Inline>
              <Text>
                Live release readiness computed from Jira dependency graphs, ownership,
                staleness, and due dates.
              </Text>
            </Stack>

            <ButtonGroup>
              <Button
                appearance="primary"
                isDisabled={saving}
                onClick={handleCaptureSnapshot}
              >
                {saving ? "Saving..." : "Capture Readiness Snapshot"}
              </Button>
              <Button
                appearance="subtle"
                isDisabled={saving}
                onClick={() => void loadProject()}
              >
                Refresh
              </Button>
            </ButtonGroup>
          </Inline>

          <ProgressBar value={report.averageScore / 100} />

          <Inline space="space.150" shouldWrap>
            <Box xcss={metricCardStyle}>
              <Stack space="space.050">
                <Text>Average Score</Text>
                <Heading as="h3">{report.averageScore}/100</Heading>
              </Stack>
            </Box>
            <Box xcss={metricCardStyle}>
              <Stack space="space.050">
                <Text>Open Issues</Text>
                <Heading as="h3">{report.totalOpenIssues}</Heading>
              </Stack>
            </Box>
            <Box xcss={metricCardStyle}>
              <Stack space="space.050">
                <Text>Ready / Caution / Blocked</Text>
                <Heading as="h3">
                  {report.readyCount} / {report.cautionCount} / {report.blockedCount}
                </Heading>
              </Stack>
            </Box>
            <Box xcss={metricCardStyle}>
              <Stack space="space.050">
                <Text>Unassigned High Priority</Text>
                <Heading as="h3">{report.unassignedHighPriorityCount}</Heading>
              </Stack>
            </Box>
            <Box xcss={metricCardStyle}>
              <Stack space="space.050">
                <Text>Overdue / Stale</Text>
                <Heading as="h3">
                  {report.overdueCount} / {report.staleCount}
                </Heading>
              </Stack>
            </Box>
          </Inline>
        </Stack>
      </Box>

      {notice && (
        <SectionMessage appearance="success" title="ShipGate updated">
          <Text>{notice}</Text>
        </SectionMessage>
      )}

      {error && (
        <SectionMessage appearance="error" title="Error">
          <Text>{error}</Text>
        </SectionMessage>
      )}

      {report.criticalCycles.length > 0 && (
        <SectionMessage appearance="error" title="Circular dependencies detected">
          <Text>
            {report.criticalCycles.map((c) => c.join(" -> ")).join(" | ")}
          </Text>
        </SectionMessage>
      )}

      <Tabs id="shipgate-project-tabs">
        <TabList>
          <Tab>Critical Path Bottlenecks ({report.topBottlenecks.length})</Tab>
          <Tab>Highest Risk Issues ({report.highestRiskIssues.length})</Tab>
          <Tab>Workload Balance ({report.workload.length})</Tab>
          <Tab>Snapshots &amp; Audit ({snapshots.length})</Tab>
          <Tab>Risk Policy</Tab>
        </TabList>

        <TabPanel>
          <Box paddingBlockStart="space.200">
            {report.topBottlenecks.length === 0 ? (
              <EmptyState
                header="No cross-issue bottlenecks detected"
                description="No open issues are currently blocking other open issues in this project."
              />
            ) : (
              <DynamicTable head={bottleneckHead} rows={bottleneckRows} />
            )}
          </Box>
        </TabPanel>

        <TabPanel>
          <Box paddingBlockStart="space.200">
            {report.highestRiskIssues.length === 0 ? (
              <EmptyState
                header="All clear"
                description="There are no open issues in this project."
              />
            ) : (
              <DynamicTable head={riskHead} rows={riskRows} />
            )}
          </Box>
        </TabPanel>

        <TabPanel>
          <Box paddingBlockStart="space.200">
            <DynamicTable head={workloadHead} rows={workloadRows} />
          </Box>
        </TabPanel>

        <TabPanel>
          <Box paddingBlockStart="space.200">
            <Stack space="space.200">
              <Heading as="h4">Saved Readiness Snapshots</Heading>
              {snapshots.length === 0 ? (
                <Text>
                  No snapshots captured yet. Click "Capture Readiness Snapshot" to start
                  tracking release readiness trends over time.
                </Text>
              ) : (
                <DynamicTable head={snapshotHead} rows={snapshotRows} />
              )}

              <Heading as="h4">Recent Automated Issue-Update Checks ({auditLog.length})</Heading>
              {auditLog.length === 0 ? (
                <Text>
                  No automated trigger events recorded yet. Updating any issue in this
                  project triggers ShipGate to log its latest readiness score.
                </Text>
              ) : (
                auditLog.slice(0, 10).map((entry, idx) => (
                  <Inline key={`audit-${idx}`} space="space.100" alignBlock="center">
                    <Lozenge appearance={verdictAppearance(entry.verdict)}>
                      {entry.verdict}
                    </Lozenge>
                    <Text>
                      {entry.issueKey} — Score {entry.score}/100 ({entry.directBlockerCount}{" "}
                      direct blockers) at {entry.updatedAt}
                    </Text>
                  </Inline>
                ))
              )}
            </Stack>
          </Box>
        </TabPanel>

        <TabPanel>
          <Box paddingBlockStart="space.200">
            <Stack space="space.150">
              <Heading as="h4">Project Risk Policy (Stored in Forge KVS)</Heading>
              <Stack space="space.050">
                <Label labelFor="stale-days">Stale Issue Threshold (days)</Label>
                <Textfield
                  id="stale-days"
                  value={staleDays}
                  onChange={(e) => setStaleDays(e.target.value)}
                />
                <HelperMessage>
                  Active issues untouched for this many days incur a staleness penalty.
                </HelperMessage>
              </Stack>

              <Stack space="space.050">
                <Label labelFor="ready-threshold">Ship Ready Threshold (score)</Label>
                <Textfield
                  id="ready-threshold"
                  value={readyThreshold}
                  onChange={(e) => setReadyThreshold(e.target.value)}
                />
              </Stack>

              <Stack space="space.050">
                <Label labelFor="caution-threshold">Caution Threshold (score)</Label>
                <Textfield
                  id="caution-threshold"
                  value={cautionThreshold}
                  onChange={(e) => setCautionThreshold(e.target.value)}
                />
              </Stack>

              <Inline space="space.100" alignBlock="center">
                <Toggle
                  id="strict-unassigned"
                  isChecked={strictUnassigned}
                  onChange={() => setStrictUnassigned((v) => !v)}
                />
                <Label labelFor="strict-unassigned">
                  Strict mode: penalize unassigned High/Highest priority issues
                </Label>
              </Inline>

              <Box>
                <Button appearance="primary" isDisabled={saving} onClick={handleSavePolicy}>
                  {saving ? "Saving..." : "Save Risk Policy"}
                </Button>
              </Box>
            </Stack>
          </Box>
        </TabPanel>
      </Tabs>
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <ProjectPageApp />
  </React.StrictMode>
);
