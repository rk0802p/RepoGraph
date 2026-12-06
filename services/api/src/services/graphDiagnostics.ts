import { isTestFile, type DependencyGraph } from '@repograph/shared-types';

export interface HubMetric {
  path: string;
  inDegree: number;
  outDegree: number;
  totalDegree: number;
}

export interface GraphDiagnosticsReport {
  totalNodes: number;
  totalEdges: number;
  circularDependencies: string[][];
  orphanModules: string[];
  topHubs: HubMetric[];
}

const ENTRY_POINT_BASENAME_REGEX =
  /^(index|main|app|server|cli|benchmark|vite\.config)\.[^.]+$/i;

/**
 * Detects circular dependency cycles (strongly connected components of size > 1
 * plus self-loops) in O(V + E) using Tarjan's algorithm.
 */
export function findCircularDependencies(graph: DependencyGraph): string[][] {
  const adjacency = new Map<string, string[]>();
  const selfLoops = new Set<string>();

  for (const node of graph.nodes) {
    adjacency.set(node.path, []);
  }
  for (const edge of graph.edges) {
    if (edge.source === edge.target) {
      selfLoops.add(edge.source);
      continue;
    }
    const list = adjacency.get(edge.source);
    if (list) {
      list.push(edge.target);
    }
  }

  let index = 0;
  const indices = new Map<string, number>();
  const lowlink = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const cycles: string[][] = [];

  for (const node of graph.nodes) {
    if (indices.has(node.path)) continue;

    const callStack: Array<{ v: string; neighbors: string[]; edgeIdx: number }> = [];
    indices.set(node.path, index);
    lowlink.set(node.path, index);
    index += 1;
    stack.push(node.path);
    onStack.add(node.path);
    callStack.push({ v: node.path, neighbors: adjacency.get(node.path) ?? [], edgeIdx: 0 });

    while (callStack.length > 0) {
      const frame = callStack[callStack.length - 1];
      if (frame.edgeIdx < frame.neighbors.length) {
        const w = frame.neighbors[frame.edgeIdx];
        frame.edgeIdx += 1;
        if (!indices.has(w)) {
          indices.set(w, index);
          lowlink.set(w, index);
          index += 1;
          stack.push(w);
          onStack.add(w);
          callStack.push({ v: w, neighbors: adjacency.get(w) ?? [], edgeIdx: 0 });
        } else if (onStack.has(w)) {
          lowlink.set(frame.v, Math.min(lowlink.get(frame.v)!, indices.get(w)!));
        }
      } else {
        callStack.pop();
        if (callStack.length > 0) {
          const parent = callStack[callStack.length - 1].v;
          lowlink.set(parent, Math.min(lowlink.get(parent)!, lowlink.get(frame.v)!));
        }
        if (lowlink.get(frame.v) === indices.get(frame.v)) {
          const component: string[] = [];
          while (true) {
            const w = stack.pop()!;
            onStack.delete(w);
            component.push(w);
            if (w === frame.v) break;
          }

          if (component.length > 1) {
            component.sort();
            cycles.push(component);
          } else if (selfLoops.has(component[0])) {
            cycles.push(component);
          }
        }
      }
    }
  }

  cycles.sort((a, b) => b.length - a.length || a[0].localeCompare(b[0]));
  return cycles;
}

export function findOrphanModules(graph: DependencyGraph): string[] {
  const inDegree = new Map<string, number>();
  for (const node of graph.nodes) {
    inDegree.set(node.path, 0);
  }
  for (const edge of graph.edges) {
    if (edge.source === edge.target) continue;
    inDegree.set(edge.target, (inDegree.get(edge.target) ?? 0) + 1);
  }

  const orphans: string[] = [];
  for (const node of graph.nodes) {
    if ((inDegree.get(node.path) ?? 0) > 0) continue;
    if (isTestFile(node.path)) continue;
    const base = node.path.split('/').pop() ?? node.path;
    if (ENTRY_POINT_BASENAME_REGEX.test(base)) continue;
    orphans.push(node.path);
  }

  return orphans.sort();
}

export function computeHubMetrics(
  graph: DependencyGraph,
  limit = 10
): HubMetric[] {
  const inDeg = new Map<string, number>();
  const outDeg = new Map<string, number>();

  for (const node of graph.nodes) {
    inDeg.set(node.path, 0);
    outDeg.set(node.path, 0);
  }

  for (const edge of graph.edges) {
    outDeg.set(edge.source, (outDeg.get(edge.source) ?? 0) + 1);
    inDeg.set(edge.target, (inDeg.get(edge.target) ?? 0) + 1);
  }

  const metrics: HubMetric[] = graph.nodes.map((node) => {
    const i = inDeg.get(node.path) ?? 0;
    const o = outDeg.get(node.path) ?? 0;
    return {
      path: node.path,
      inDegree: i,
      outDegree: o,
      totalDegree: i + o,
    };
  });

  metrics.sort(
    (a, b) =>
      b.totalDegree - a.totalDegree ||
      b.inDegree - a.inDegree ||
      a.path.localeCompare(b.path)
  );

  return metrics.slice(0, limit);
}

export function analyzeGraphDiagnostics(
  graph: DependencyGraph
): GraphDiagnosticsReport {
  return {
    totalNodes: graph.nodes.length,
    totalEdges: graph.edges.length,
    circularDependencies: findCircularDependencies(graph),
    orphanModules: findOrphanModules(graph),
    topHubs: computeHubMetrics(graph, 10),
  };
}
