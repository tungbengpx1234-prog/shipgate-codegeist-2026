import { beforeEach, describe, expect, it, vi } from "vitest";

const kvStore = new Map<string, unknown>();

vi.mock("@forge/kvs", () => ({
  kvs: {
    get: vi.fn(async (key: string) => kvStore.get(key)),
    set: vi.fn(async (key: string, val: unknown) => {
      kvStore.set(key, val);
    })
  }
}));

const mockRequestJira = vi.fn();

vi.mock("@forge/api", () => ({
  default: {
    asApp: () => ({ requestJira: mockRequestJira }),
    asUser: () => ({ requestJira: mockRequestJira })
  },
  route: (strings: TemplateStringsArray, ...values: unknown[]) =>
    strings.reduce((acc, s, i) => acc + s + (values[i] ?? ""), "")
}));

import {
  analyzeIssueAction,
  analyzeProjectAction,
  getHistoryAction,
  onIssueUpdatedTrigger,
  postBriefAction
} from "../src/index";

function jsonResponse(payload: unknown, ok = true, status = 200) {
  return {
    ok,
    status,
    json: async () => payload,
    text: async () => JSON.stringify(payload)
  };
}

describe("Forge Rovo Actions & Event Trigger Integration", () => {
  beforeEach(() => {
    kvStore.clear();
    mockRequestJira.mockReset();
  });

  it("analyzeIssueAction fetches issue + blocker from Jira and returns readiness report", async () => {
    mockRequestJira.mockImplementation(async (url: string) => {
      if (url.includes("/rest/api/3/issue/ENG-1?")) {
        return jsonResponse({
          key: "ENG-1",
          fields: {
            summary: "Launch billing API",
            issuetype: { name: "Story" },
            status: { name: "In Progress", statusCategory: { key: "indeterminate" } },
            priority: { name: "High" },
            assignee: { displayName: "Tung Luu", accountId: "acc-1" },
            duedate: "2026-12-30",
            updated: new Date().toISOString(),
            created: new Date().toISOString(),
            labels: [],
            issuelinks: [
              {
                type: { name: "Blocks", inward: "is blocked by", outward: "blocks" },
                inwardIssue: { key: "ENG-2" }
              }
            ]
          }
        });
      }
      if (url.includes("/rest/api/3/issue/ENG-2?")) {
        return jsonResponse({
          key: "ENG-2",
          fields: {
            summary: "Provision Stripe webhook secret",
            issuetype: { name: "Task" },
            status: { name: "To Do", statusCategory: { key: "new" } },
            priority: { name: "Highest" },
            assignee: null,
            duedate: null,
            updated: new Date().toISOString(),
            created: new Date().toISOString(),
            labels: [],
            issuelinks: []
          }
        });
      }
      return jsonResponse({}, false, 404);
    });

    const result = await analyzeIssueAction({ issueKey: "ENG-1" });
    expect("error" in result).toBe(false);
    if (!("error" in result)) {
      expect(result.issueKey).toBe("ENG-1");
      expect(result.directBlockers).toHaveLength(1);
      expect(result.directBlockers[0].key).toBe("ENG-2");
      expect(result.verdict).toBe("CAUTION");
      expect(result.markdownBrief).toContain("ENG-1");
    }
  });

  it("analyzeProjectAction scans open issues via /rest/api/3/search/jql", async () => {
    mockRequestJira.mockResolvedValueOnce(
      jsonResponse({
        issues: [
          {
            key: "ENG-10",
            fields: {
              summary: "Core auth service",
              issuetype: { name: "Task" },
              status: { name: "In Progress", statusCategory: { key: "indeterminate" } },
              priority: { name: "High" },
              assignee: { displayName: "Dev A", accountId: "a" },
              duedate: null,
              updated: new Date().toISOString(),
              created: new Date().toISOString(),
              labels: [],
              issuelinks: [
                {
                  type: { name: "Blocks", inward: "is blocked by", outward: "blocks" },
                  outwardIssue: { key: "ENG-11" }
                }
              ]
            }
          },
          {
            key: "ENG-11",
            fields: {
              summary: "SSO login UI",
              issuetype: { name: "Story" },
              status: { name: "To Do", statusCategory: { key: "new" } },
              priority: { name: "Medium" },
              assignee: { displayName: "Dev B", accountId: "b" },
              duedate: null,
              updated: new Date().toISOString(),
              created: new Date().toISOString(),
              labels: [],
              issuelinks: []
            }
          }
        ]
      })
    );

    const result = await analyzeProjectAction({ projectKey: "ENG" });
    expect("error" in result).toBe(false);
    if (!("error" in result)) {
      expect(result.totalOpenIssues).toBe(2);
      expect(result.topBottlenecks[0].key).toBe("ENG-10");
      expect(result.topBottlenecks[0].blastRadius).toBe(1);
    }
  });

  it("postBriefAction posts an ADF comment to Jira", async () => {
    mockRequestJira
      .mockResolvedValueOnce(
        jsonResponse({
          key: "ENG-5",
          fields: {
            summary: "Ready task",
            issuetype: { name: "Task" },
            status: { name: "In Progress", statusCategory: { key: "indeterminate" } },
            priority: { name: "Medium" },
            assignee: { displayName: "Dev A", accountId: "a" },
            duedate: null,
            updated: new Date().toISOString(),
            created: new Date().toISOString(),
            labels: [],
            issuelinks: []
          }
        })
      )
      .mockResolvedValueOnce(jsonResponse({ id: "comment-999" }));

    const result = await postBriefAction({ issueKey: "ENG-5" });
    expect("error" in result).toBe(false);
    if (!("error" in result)) {
      expect(result.status).toBe("posted");
      expect(result.commentId).toBe("comment-999");
      expect(result.score).toBe(100);
    }
  });

  it("onIssueUpdatedTrigger logs audit event into Forge KVS readable by getHistoryAction", async () => {
    mockRequestJira.mockResolvedValueOnce(
      jsonResponse({
        key: "ENG-9",
        fields: {
          summary: "Trigger test issue",
          issuetype: { name: "Task" },
          status: { name: "In Progress", statusCategory: { key: "indeterminate" } },
          priority: { name: "Low" },
          assignee: { displayName: "Dev A", accountId: "a" },
          duedate: null,
          updated: new Date().toISOString(),
          created: new Date().toISOString(),
          labels: [],
          issuelinks: []
        }
      })
    );

    await onIssueUpdatedTrigger({ issue: { key: "ENG-9" } });

    const history = await getHistoryAction({ projectKey: "ENG" });
    expect("error" in history).toBe(false);
    if (!("error" in history)) {
      expect(history.recentTriggerEvents).toHaveLength(1);
      expect(history.recentTriggerEvents[0].issueKey).toBe("ENG-9");
      expect(history.recentTriggerEvents[0].score).toBe(100);
    }
  });
});
