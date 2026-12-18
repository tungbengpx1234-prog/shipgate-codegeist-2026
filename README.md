# ShipGate — Context-Aware Release & Dependency Readiness Copilot

> **Codegeist 2026 Entry** | Main Category: **Apps for Software Teams** | Bonus Category: **Best Agents - Rovo/Assignable agents**

**ShipGate** is a 100% native Atlassian Forge app for Jira and Rovo that turns live Jira issue dependency graphs, ownership, staleness, and due-date signals into an explainable **Ship Readiness Score (0–100)**, **Critical-Path Bottleneck Ranking**, and an interactive **Rovo Copilot** — at **$0 external API cost**.

---

## Why ShipGate?

Software teams don't miss releases because of the blockers they can see — they miss releases because of **transitive blockers 2–3 hops upstream**, **circular dependencies**, **unassigned high-priority tasks**, and **silent stale blockers** buried across Jira issues.

ShipGate brings that organizational context directly into Jira and Rovo so engineering teams can **build with context and ship with confidence**:

- **Live Issue Readiness Panel (`jira:issuePanel`)**: Embedded inside every Jira issue. Recursively traverses `is blocked by` / `blocks` links via Jira REST API v3, detects direct blockers, transitive blockers, circular dependencies, and downstream blast radius, renders a 0–100 ShipGate Score + actionable checklist, and lets engineers post a formatted ADF Readiness Brief comment or sync the `shipgate-at-risk` label in one click.
- **Release Control Tower (`jira:projectPage`)**: Project-wide dashboard scanning open issues via `POST /rest/api/3/search/jql`. Ranks **Critical-Path Bottlenecks by Blast Radius** (how many open downstream issues each blocker unblocks), flags circular dependency cycles, surfaces assignee workload concentration, tracks historical readiness snapshots in Forge Key-Value Store (`@forge/kvs`), and supports configurable per-project Risk Policies.
- **ShipGate Copilot (`rovo:agent` + 4 `action` modules)**: A Rovo Agent with 4 deterministic Forge actions (`analyze-issue-readiness`, `analyze-project-readiness`, `get-readiness-history`, `post-readiness-brief`) that answers release go/no-go questions using live Jira data with zero external LLM charges.
- **Continuous Readiness Monitoring (`trigger: avi:jira:updated:issue`)**: Automatically re-evaluates issue readiness whenever a Jira issue is updated and records an audit trail in `@forge/kvs`.

---

## Architecture

```
+-----------------------------------------------------------------------+
|                       Atlassian Cloud (Jira + Rovo)                   |
|                                                                       |
|  [jira:issuePanel]     [jira:projectPage]      [rovo:agent]           |
|  ShipGate Readiness    Release Control Tower   ShipGate Copilot       |
|         |                       |                     |               |
|         +-----------+-----------+                     | (4 actions)   |
|                     v                                 v               |
|            @forge/resolver                   Rovo Action Handlers     |
|                     \                                 /               |
|                      +---------------+---------------+                |
|                                      |                                |
|    [trigger: avi:jira:updated:issue] |                                |
|                     \                v                                |
|                      +-----> ShipGate Core Engine                     |
|                              - graph.ts (BFS, Blast Radius, Cycles)   |
|                              - scoring.ts (Deterministic 0-100 Score) |
|                              - brief.ts (ADF Comment & Markdown)      |
|                                      |                                |
|                      +---------------+---------------+                |
|                      v                               v                |
|           Jira REST API v3                    Forge KVS (@forge/kvs)  |
|   (/issue/{key}, /search/jql, /comment)      (Policies, Snapshots,    |
|                                               Trigger Audit Logs)     |
+-----------------------------------------------------------------------+
```

---

## Zero-Cost & Privacy Guarantee

- **Runs 100% on Atlassian Forge** (Node.js 22 runtime, Native UI Kit `@forge/react`, Forge KVS `@forge/kvs`, built-in Rovo runtime).
- **Zero external servers, zero paid Forge LLM APIs, zero third-party keys.**
- **Least-privilege scopes**: only `read:jira-work`, `write:jira-work`, and `storage:app`.

---

## Setup & Deployment

### Prerequisites
- Node.js 20+ (tested on Node.js 24)
- An Atlassian Developer account and a free Jira Cloud developer site
- Atlassian Forge CLI (`@forge/cli` v16+, included in devDependencies)

### 1. Install dependencies & run tests
```bash
npm install
npm run typecheck
npm test
```

### 2. Log in, register, deploy, and install on Jira
```bash
npx forge login
npx forge register
npx forge deploy
npx forge install --product jira
```

### 3. Enable App Distribution Link (for Judges)
1. Open the [Atlassian Developer Console](https://developer.atlassian.com/console/myapps/).
2. Select **ShipGate** -> **Distribution** -> **Edit** -> set status to **Sharing**.
3. Copy the generated Installation Link and include it in the Devpost submission.

---

## Testing Instructions for Judges

1. **Install via the Distribution Link** onto any Jira Cloud site (or a Jira project with at least 3–5 open issues).
2. **Test the Dependency Graph & Issue Panel**:
   - Create or link 3 open issues: `A` *is blocked by* `B`, and `B` *is blocked by* `C`.
   - Open issue `A` and click **ShipGate Readiness** in the issue panel menu.
   - Observe the live **ShipGate Score**, **Direct Blocker (`B`)**, **Transitive Blocker (`C` at depth 2)**, and **Readiness Checklist**.
   - Click **Post Readiness Brief** to verify a formatted ADF comment is posted directly to the issue.
   - Click **Sync Risk Label** to apply/remove the `shipgate-at-risk` label automatically.
3. **Test Circular Dependency Detection**:
   - Link `C` *is blocked by* `A` to create a cycle `A -> B -> C -> A`.
   - Refresh the panel or project page to see the **Circular Dependency Alert** immediately flag the cycle and mark the verdict `BLOCKED`.
4. **Test the Release Control Tower (`jira:projectPage`)**:
   - Open **ShipGate Release Control** in the Jira project sidebar.
   - Inspect **Critical Path Bottlenecks** (ranked by downstream blast radius), **Highest Risk Issues**, and **Workload Balance**.
   - Click **Capture Readiness Snapshot** to save a baseline to Forge KVS, then adjust thresholds under the **Risk Policy** tab and save.
5. **Test ShipGate Copilot in Rovo**:
   - Open Rovo Chat and select **ShipGate Copilot**.
   - Ask: *"Check release readiness for project <YOUR_PROJECT_KEY>"* or *"Analyze blockers and ship readiness for issue <ISSUE_KEY>"*.
   - Verify the agent invokes the live Forge actions and returns the exact score, bottlenecks, and recommended next actions.

---

## License

MIT License — see [LICENSE](./LICENSE).
