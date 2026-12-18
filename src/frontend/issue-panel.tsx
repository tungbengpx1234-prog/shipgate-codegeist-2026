import React, { useCallback, useEffect, useState } from "react";
import ForgeReconciler, {
  Badge,
  Box,
  Button,
  ButtonGroup,
  DynamicTable,
  Heading,
  Inline,
  Lozenge,
  ProgressBar,
  SectionMessage,
  Spinner,
  Stack,
  Tag,
  TagGroup,
  Text,
  xcss
} from "@forge/react";
import { invoke } from "@forge/bridge";
import type { IssueReadinessReport, ReadinessVerdict } from "../engine/types";

interface IssuePayload {
  report: IssueReadinessReport;
  labels: string[];
  scannedIssueCount: number;
}

const cardStyle = xcss({
  backgroundColor: "elevation.surface.raised",
  padding: "space.200",
  borderRadius: "border.radius.200",
  borderWidth: "border.width",
  borderStyle: "solid",
  borderColor: "color.border"
});

function verdictAppearance(verdict: ReadinessVerdict): "success" | "moved" | "removed" {
  if (verdict === "SHIP_READY") return "success";
  if (verdict === "CAUTION") return "moved";
  return "removed";
}

function verdictLabel(verdict: ReadinessVerdict): string {
  if (verdict === "SHIP_READY") return "SHIP READY";
  if (verdict === "CAUTION") return "CAUTION";
  return "BLOCKED";
}

const IssuePanelApp: React.FC = () => {
  const [data, setData] = useState<IssuePayload | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadReadiness = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await invoke<IssuePayload>("getIssueReadiness");
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to evaluate readiness.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadReadiness();
  }, [loadReadiness]);

  const handlePostBrief = async () => {
    setBusyAction("post");
    setFeedback(null);
    setError(null);
    try {
      const res = await invoke<{ commentId: string; score: number }>("postIssueBrief");
      setFeedback(`Posted ShipGate Readiness Brief to comments (Score: ${res.score}/100, Comment #${res.commentId}).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to post brief.");
    } finally {
      setBusyAction(null);
    }
  };

  const handleSyncLabel = async () => {
    setBusyAction("label");
    setFeedback(null);
    setError(null);
    try {
      const res = await invoke<{ labeled: boolean }>("syncIssueRiskLabel");
      setFeedback(
        res.labeled
          ? 'Applied "shipgate-at-risk" label based on BLOCKED verdict.'
          : 'Cleared "shipgate-at-risk" label (issue is not blocked).'
      );
      await loadReadiness();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to sync risk label.");
    } finally {
      setBusyAction(null);
    }
  };

  if (loading) {
    return (
      <Inline space="space.100" alignBlock="center">
        <Spinner size="medium" />
        <Text>Analyzing live dependency graph and readiness signals...</Text>
      </Inline>
    );
  }

  if (error && !data) {
    return (
      <SectionMessage appearance="error" title="ShipGate could not evaluate this issue">
        <Text>{error}</Text>
      </SectionMessage>
    );
  }

  if (!data) return null;

  const { report, scannedIssueCount } = data;
  const allBlockers = [...report.directBlockers, ...report.transitiveBlockers];

  const blockerHead = {
    cells: [
      { key: "key", content: "Issue" },
      { key: "depth", content: "Type" },
      { key: "status", content: "Status" },
      { key: "owner", content: "Owner" },
      { key: "path", content: "Dependency Path" }
    ]
  };

  const blockerRows = allBlockers.map((b) => ({
    key: `blocker-${b.key}`,
    cells: [
      { key: "key", content: `${b.key}: ${b.summary}` },
      {
        key: "depth",
        content: (
          <Lozenge appearance={b.depth === 1 ? "removed" : "moved"}>
            {b.depth === 1 ? "Direct" : `Transitive (L${b.depth})`}
          </Lozenge>
        )
      },
      { key: "status", content: b.statusName },
      { key: "owner", content: b.assigneeName ?? "Unassigned" },
      { key: "path", content: b.path.join(" -> ") }
    ]
  }));

  return (
    <Stack space="space.200">
      <Box xcss={cardStyle}>
        <Stack space="space.150">
          <Inline spread="space-between" alignBlock="center">
            <Inline space="space.100" alignBlock="center">
              <Heading as="h3">ShipGate Score: {report.score}/100</Heading>
              <Lozenge appearance={verdictAppearance(report.verdict)} isBold>
                {verdictLabel(report.verdict)}
              </Lozenge>
            </Inline>
            <TagGroup>
              <Tag text={`${scannedIssueCount} graph nodes`} />
              <Tag text={`Blast radius: ${report.downstreamImpactCount}`} />
            </TagGroup>
          </Inline>

          <ProgressBar value={report.score / 100} />

          <Inline space="space.200">
            <Inline space="space.050" alignBlock="center">
              <Text>Direct blockers:</Text>
              <Badge appearance={report.directBlockers.length > 0 ? "important" : "added"}>
                {report.directBlockers.length}
              </Badge>
            </Inline>
            <Inline space="space.050" alignBlock="center">
              <Text>Transitive blockers:</Text>
              <Badge appearance={report.transitiveBlockers.length > 0 ? "important" : "default"}>
                {report.transitiveBlockers.length}
              </Badge>
            </Inline>
            <Inline space="space.050" alignBlock="center">
              <Text>Days since update:</Text>
              <Badge>{report.daysSinceUpdate}</Badge>
            </Inline>
          </Inline>

          <ButtonGroup>
            <Button
              appearance="primary"
              isDisabled={busyAction !== null}
              onClick={handlePostBrief}
            >
              {busyAction === "post" ? "Posting..." : "Post Readiness Brief"}
            </Button>
            <Button
              appearance="subtle"
              isDisabled={busyAction !== null}
              onClick={handleSyncLabel}
            >
              {busyAction === "label" ? "Syncing..." : "Sync Risk Label"}
            </Button>
            <Button
              appearance="subtle"
              isDisabled={busyAction !== null}
              onClick={() => void loadReadiness()}
            >
              Refresh
            </Button>
          </ButtonGroup>
        </Stack>
      </Box>

      {feedback && (
        <SectionMessage appearance="success" title="Action completed">
          <Text>{feedback}</Text>
        </SectionMessage>
      )}

      {error && (
        <SectionMessage appearance="error" title="Error">
          <Text>{error}</Text>
        </SectionMessage>
      )}

      {report.circularDependencies.length > 0 && (
        <SectionMessage appearance="error" title="Circular dependency detected">
          <Text>
            Break this dependency cycle before release:{" "}
            {report.circularDependencies.map((c) => c.join(" -> ")).join(" | ")}
          </Text>
        </SectionMessage>
      )}

      {allBlockers.length > 0 && (
        <Stack space="space.100">
          <Heading as="h4">Unresolved Dependency Chain ({allBlockers.length})</Heading>
          <DynamicTable head={blockerHead} rows={blockerRows} />
        </Stack>
      )}

      <Stack space="space.100">
        <Heading as="h4">Readiness Checklist</Heading>
        {report.checklist.map((item) => (
          <Inline key={item.id} space="space.100" alignBlock="center">
            <Lozenge
              appearance={
                item.passed
                  ? "success"
                  : item.severity === "critical"
                  ? "removed"
                  : "moved"
              }
            >
              {item.passed ? "PASS" : item.severity === "critical" ? "BLOCK" : "WARN"}
            </Lozenge>
            <Text>
              {item.label} — {item.detail}
            </Text>
          </Inline>
        ))}
      </Stack>

      <Stack space="space.050">
        <Heading as="h4">Recommended Next Actions</Heading>
        {report.recommendations.map((rec, idx) => (
          <Text key={`rec-${idx}`}>• {rec}</Text>
        ))}
      </Stack>
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <IssuePanelApp />
  </React.StrictMode>
);
