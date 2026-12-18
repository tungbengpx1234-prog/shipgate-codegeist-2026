import api, { route } from "@forge/api";
import { buildAdfIssueComment } from "../engine/brief";
import {
  IssueLinkRef,
  IssueReadinessReport,
  JiraIssueNode,
  PriorityLevel,
  ReadinessVerdict,
  StatusCategory
} from "../engine/types";

export type JiraAuthMode = "user" | "app";

const ISSUE_FIELDS = [
  "summary",
  "issuetype",
  "status",
  "priority",
  "assignee",
  "duedate",
  "updated",
  "created",
  "labels",
  "issuelinks",
  "customfield_10016"
].join(",");

function getClient(authMode: JiraAuthMode) {
  return authMode === "app" ? api.asApp() : api.asUser();
}

function normalizePriority(raw?: string | null): PriorityLevel {
  switch (raw) {
    case "Highest":
    case "High":
    case "Medium":
    case "Low":
    case "Lowest":
      return raw;
    default:
      return "Unknown";
  }
}

function normalizeStatusCategory(raw?: string | null): StatusCategory {
  switch (raw) {
    case "new":
    case "indeterminate":
    case "done":
      return raw;
    default:
      return "undefined";
  }
}

function parseIssueLinks(rawLinks: unknown): IssueLinkRef[] {
  if (!Array.isArray(rawLinks)) return [];
  const results: IssueLinkRef[] = [];

  for (const link of rawLinks) {
    if (!link || typeof link !== "object") continue;
    const typed = link as {
      type?: { name?: string; inward?: string; outward?: string };
      inwardIssue?: { key?: string };
      outwardIssue?: { key?: string };
    };
    const typeName = typed.type?.name ?? "Relates";
    const inwardLabel = (typed.type?.inward ?? "").toLowerCase();
    const outwardLabel = (typed.type?.outward ?? "").toLowerCase();

    if (typed.inwardIssue?.key) {
      let relation: IssueLinkRef["relation"] = "relates";
      if (inwardLabel.includes("blocked by") || inwardLabel.includes("depends on")) {
        relation = "blocked_by";
      } else if (inwardLabel.includes("blocks")) {
        relation = "blocks";
      }
      results.push({
        key: typed.inwardIssue.key,
        relation,
        linkTypeName: typeName
      });
    }

    if (typed.outwardIssue?.key) {
      let relation: IssueLinkRef["relation"] = "relates";
      if (outwardLabel.includes("blocks")) {
        relation = "blocks";
      } else if (outwardLabel.includes("blocked by") || outwardLabel.includes("depends on")) {
        relation = "blocked_by";
      }
      results.push({
        key: typed.outwardIssue.key,
        relation,
        linkTypeName: typeName
      });
    }
  }

  return results;
}

export function mapRawJiraIssue(raw: Record<string, unknown>): JiraIssueNode {
  const fields = (raw.fields ?? {}) as Record<string, unknown>;
  const status = (fields.status ?? {}) as {
    name?: string;
    statusCategory?: { key?: string };
  };
  const priority = (fields.priority ?? {}) as { name?: string };
  const assignee = (fields.assignee ?? null) as {
    displayName?: string;
    accountId?: string;
  } | null;
  const issueType = (fields.issuetype ?? {}) as { name?: string };
  const storyPoints =
    typeof fields.customfield_10016 === "number" ? fields.customfield_10016 : null;

  return {
    key: String(raw.key ?? ""),
    summary: String(fields.summary ?? "(No summary)"),
    issueType: String(issueType.name ?? "Task"),
    statusName: String(status.name ?? "Unknown"),
    statusCategory: normalizeStatusCategory(status.statusCategory?.key),
    priority: normalizePriority(priority.name),
    assigneeName: assignee?.displayName ?? null,
    assigneeAccountId: assignee?.accountId ?? null,
    dueDate: typeof fields.duedate === "string" ? fields.duedate : null,
    updatedAt:
      typeof fields.updated === "string" ? fields.updated : new Date().toISOString(),
    createdAt:
      typeof fields.created === "string" ? fields.created : new Date().toISOString(),
    labels: Array.isArray(fields.labels) ? fields.labels.map(String) : [],
    storyPoints,
    links: parseIssueLinks(fields.issuelinks)
  };
}

export async function fetchSingleIssue(
  issueKey: string,
  authMode: JiraAuthMode = "user"
): Promise<JiraIssueNode> {
  const res = await getClient(authMode).requestJira(
    route`/rest/api/3/issue/${issueKey}?fields=${ISSUE_FIELDS}`,
    { headers: { Accept: "application/json" } }
  );

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Jira API error fetching ${issueKey} (${res.status}): ${body.slice(0, 200)}`);
  }

  const data = (await res.json()) as Record<string, unknown>;
  return mapRawJiraIssue(data);
}

/**
 * Fetches an issue and recursively expands linked blocking/blocked issues up to `maxDepth`.
 * Caps total fetched issues at `maxNodes` to keep latency predictable in Forge functions.
 */
export async function fetchIssueNeighborhood(
  rootIssueKey: string,
  authMode: JiraAuthMode = "user",
  maxDepth = 3,
  maxNodes = 30
): Promise<{ root: JiraIssueNode; issues: JiraIssueNode[] }> {
  const fetched = new Map<string, JiraIssueNode>();
  const queue: Array<{ key: string; depth: number }> = [{ key: rootIssueKey, depth: 0 }];
  const queued = new Set<string>([rootIssueKey]);

  let head = 0;
  while (head < queue.length && fetched.size < maxNodes) {
    const current = queue[head++];
    try {
      const node = await fetchSingleIssue(current.key, authMode);
      fetched.set(node.key, node);

      if (current.depth < maxDepth) {
        for (const link of node.links) {
          if (
            (link.relation === "blocked_by" || link.relation === "blocks") &&
            !queued.has(link.key) &&
            queued.size < maxNodes
          ) {
            queued.add(link.key);
            queue.push({ key: link.key, depth: current.depth + 1 });
          }
        }
      }
    } catch {
      // Skip inaccessible cross-project issues gracefully so partial graphs still evaluate
      if (current.key === rootIssueKey) {
        throw new Error(`Unable to read root issue ${rootIssueKey} from Jira.`);
      }
    }
  }

  const root = fetched.get(rootIssueKey);
  if (!root) {
    throw new Error(`Root issue ${rootIssueKey} not found.`);
  }

  return { root, issues: Array.from(fetched.values()) };
}

/**
 * Fetches open (and recently linked) issues in a Jira project via Jira REST API v3 /search/jql.
 */
export async function fetchProjectIssues(
  projectKey: string,
  authMode: JiraAuthMode = "user",
  maxResults = 100
): Promise<JiraIssueNode[]> {
  const sanitizedKey = projectKey.replace(/[^A-Za-z0-9_-]/g, "");
  if (!sanitizedKey) {
    throw new Error("Invalid project key.");
  }

  const jql = `project = "${sanitizedKey}" AND statusCategory != Done ORDER BY priority DESC, updated DESC`;
  const res = await getClient(authMode).requestJira(
    route`/rest/api/3/search/jql`,
    {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        jql,
        maxResults,
        fields: ISSUE_FIELDS.split(",")
      })
    }
  );

  if (!res.ok) {
    const body = await res.text();
    throw new Error(
      `Jira API error searching project ${sanitizedKey} (${res.status}): ${body.slice(0, 200)}`
    );
  }

  const data = (await res.json()) as { issues?: Array<Record<string, unknown>> };
  const rawIssues = Array.isArray(data.issues) ? data.issues : [];
  return rawIssues.map(mapRawJiraIssue);
}

export async function postReadinessComment(
  issueKey: string,
  report: IssueReadinessReport,
  authMode: JiraAuthMode = "user"
): Promise<{ id: string }> {
  const adfBody = buildAdfIssueComment(report);
  const res = await getClient(authMode).requestJira(
    route`/rest/api/3/issue/${issueKey}/comment`,
    {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ body: adfBody })
    }
  );

  if (!res.ok) {
    const body = await res.text();
    throw new Error(
      `Jira API error posting comment on ${issueKey} (${res.status}): ${body.slice(0, 200)}`
    );
  }

  const created = (await res.json()) as { id?: string };
  return { id: String(created.id ?? "created") };
}

export const RISK_LABEL = "shipgate-at-risk";

export async function syncRiskLabel(
  issueKey: string,
  verdict: ReadinessVerdict,
  currentLabels: string[],
  authMode: JiraAuthMode = "user"
): Promise<{ labeled: boolean }> {
  const shouldHaveLabel = verdict === "BLOCKED";
  const hasLabel = currentLabels.includes(RISK_LABEL);

  if (shouldHaveLabel === hasLabel) {
    return { labeled: hasLabel };
  }

  const nextLabels = shouldHaveLabel
    ? [...currentLabels, RISK_LABEL]
    : currentLabels.filter((l) => l !== RISK_LABEL);

  const res = await getClient(authMode).requestJira(
    route`/rest/api/3/issue/${issueKey}`,
    {
      method: "PUT",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ fields: { labels: nextLabels } })
    }
  );

  if (!res.ok) {
    const body = await res.text();
    throw new Error(
      `Jira API error updating labels on ${issueKey} (${res.status}): ${body.slice(0, 200)}`
    );
  }

  return { labeled: shouldHaveLabel };
}
