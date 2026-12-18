import { BlockerDetail, JiraIssueNode } from "./types";

export interface DependencyGraph {
  nodes: Map<string, JiraIssueNode>;
  /** key -> keys that block this key (upstream dependencies) */
  blockedBy: Map<string, Set<string>>;
  /** key -> keys that this key blocks (downstream dependents) */
  blocks: Map<string, Set<string>>;
}

export function isIssueDone(node: JiraIssueNode | undefined): boolean {
  if (!node) return false;
  if (node.statusCategory === "done") return true;
  const normalized = node.statusName.trim().toLowerCase();
  return (
    normalized === "done" ||
    normalized === "closed" ||
    normalized === "resolved" ||
    normalized === "released"
  );
}

/**
 * Builds a normalized directed dependency graph from Jira issues.
 * Edge u -> v in `blockedBy` means u depends on v (v blocks u).
 * Edge v -> u in `blocks` means v blocks u.
 */
export function buildDependencyGraph(issues: JiraIssueNode[]): DependencyGraph {
  const nodes = new Map<string, JiraIssueNode>();
  const blockedBy = new Map<string, Set<string>>();
  const blocks = new Map<string, Set<string>>();

  for (const issue of issues) {
    nodes.set(issue.key, issue);
    if (!blockedBy.has(issue.key)) blockedBy.set(issue.key, new Set());
    if (!blocks.has(issue.key)) blocks.set(issue.key, new Set());
  }

  for (const issue of issues) {
    for (const link of issue.links) {
      if (link.key === issue.key) continue;
      if (link.relation === "blocked_by") {
        if (!blockedBy.has(issue.key)) blockedBy.set(issue.key, new Set());
        if (!blocks.has(link.key)) blocks.set(link.key, new Set());
        blockedBy.get(issue.key)!.add(link.key);
        blocks.get(link.key)!.add(issue.key);
      } else if (link.relation === "blocks") {
        if (!blocks.has(issue.key)) blocks.set(issue.key, new Set());
        if (!blockedBy.has(link.key)) blockedBy.set(link.key, new Set());
        blocks.get(issue.key)!.add(link.key);
        blockedBy.get(link.key)!.add(issue.key);
      }
    }
  }

  return { nodes, blockedBy, blocks };
}

/**
 * Finds all unresolved direct (depth=1) and transitive (depth>=2) blockers
 * for a given issue key using BFS to preserve shortest dependency paths.
 */
export function findUnresolvedBlockers(
  graph: DependencyGraph,
  issueKey: string,
  maxDepth = 8
): { direct: BlockerDetail[]; transitive: BlockerDetail[] } {
  const direct: BlockerDetail[] = [];
  const transitive: BlockerDetail[] = [];
  const visited = new Set<string>([issueKey]);

  interface QueueItem {
    key: string;
    depth: number;
    path: string[];
  }

  const queue: QueueItem[] = [];
  const initialDeps = graph.blockedBy.get(issueKey);
  if (initialDeps) {
    for (const depKey of initialDeps) {
      if (!visited.has(depKey)) {
        visited.add(depKey);
        queue.push({ key: depKey, depth: 1, path: [issueKey, depKey] });
      }
    }
  }

  let head = 0;
  while (head < queue.length) {
    const current = queue[head++];
    const node = graph.nodes.get(current.key);

    if (!isIssueDone(node)) {
      const detail: BlockerDetail = {
        key: current.key,
        summary: node ? node.summary : "(External or inaccessible issue)",
        statusName: node ? node.statusName : "Unknown",
        priority: node ? node.priority : "Unknown",
        assigneeName: node ? node.assigneeName : null,
        depth: current.depth,
        path: current.path
      };

      if (current.depth === 1) {
        direct.push(detail);
      } else {
        transitive.push(detail);
      }
    }

    if (current.depth < maxDepth) {
      const nextDeps = graph.blockedBy.get(current.key);
      if (nextDeps) {
        for (const depKey of nextDeps) {
          if (!visited.has(depKey)) {
            visited.add(depKey);
            queue.push({
              key: depKey,
              depth: current.depth + 1,
              path: [...current.path, depKey]
            });
          }
        }
      }
    }
  }

  return { direct, transitive };
}

/**
 * Counts how many distinct open downstream issues are transitively blocked by `issueKey`.
 */
export function computeBlastRadius(graph: DependencyGraph, issueKey: string): number {
  const visited = new Set<string>([issueKey]);
  const queue: string[] = [];
  const downstream = graph.blocks.get(issueKey);
  if (!downstream) return 0;

  for (const child of downstream) {
    if (!visited.has(child)) {
      visited.add(child);
      queue.push(child);
    }
  }

  let openImpacted = 0;
  let head = 0;
  while (head < queue.length) {
    const key = queue[head++];
    const node = graph.nodes.get(key);
    if (!isIssueDone(node)) {
      openImpacted += 1;
    }
    const next = graph.blocks.get(key);
    if (next) {
      for (const child of next) {
        if (!visited.has(child)) {
          visited.add(child);
          queue.push(child);
        }
      }
    }
  }

  return openImpacted;
}

/**
 * Detects circular dependencies (cycles) in the open dependency graph.
 * Returns normalized unique cycles like [["ENG-1", "ENG-2", "ENG-1"]].
 */
export function detectDependencyCycles(
  graph: DependencyGraph,
  restrictToKey?: string
): string[][] {
  const cycles: string[][] = [];
  const seenSignatures = new Set<string>();

  const candidateKeys = restrictToKey
    ? [restrictToKey]
    : Array.from(graph.blockedBy.keys());

  const state = new Map<string, 0 | 1 | 2>(); // 0=unvisited, 1=visiting, 2=done
  const stack: string[] = [];

  function dfs(key: string): void {
    const node = graph.nodes.get(key);
    if (node && isIssueDone(node)) {
      state.set(key, 2);
      return;
    }

    state.set(key, 1);
    stack.push(key);

    const neighbors = graph.blockedBy.get(key);
    if (neighbors) {
      for (const next of neighbors) {
        const nextNode = graph.nodes.get(next);
        if (nextNode && isIssueDone(nextNode)) continue;

        const nextState = state.get(next) ?? 0;
        if (nextState === 1) {
          const cycleStart = stack.indexOf(next);
          if (cycleStart !== -1) {
            const rawCycle = stack.slice(cycleStart);
            // Canonicalize cycle rotation for deduplication
            let minIdx = 0;
            for (let i = 1; i < rawCycle.length; i++) {
              if (rawCycle[i] < rawCycle[minIdx]) minIdx = i;
            }
            const rotated = [
              ...rawCycle.slice(minIdx),
              ...rawCycle.slice(0, minIdx)
            ];
            const sig = rotated.join("->");
            if (!seenSignatures.has(sig)) {
              seenSignatures.add(sig);
              cycles.push([...rotated, rotated[0]]);
            }
          }
        } else if (nextState === 0) {
          dfs(next);
        }
      }
    }

    stack.pop();
    state.set(key, 2);
  }

  for (const key of candidateKeys) {
    if ((state.get(key) ?? 0) === 0) {
      dfs(key);
    }
  }

  return cycles;
}
