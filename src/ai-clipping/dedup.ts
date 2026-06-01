import type { AiClipDedupGroup, AiClipResolvedCandidate, AiClipResolvedRange } from "./types";

const DEFAULT_DEDUP_OVERLAP_RATIO = 0.55;
const DEFAULT_DEDUP_OVERLAP_SECONDS = 5;
const TIME_EPSILON_SECONDS = 1e-6;

export const DEFAULT_AI_CLIPPING_DEDUP_SYSTEM_PROMPT = [
  "You are Dexter Frame's AI clipping deduplication planner.",
  "Return only valid JSON that matches the requested schema.",
  "You will receive compact groups of overlapping clip candidates, not the full transcript.",
  "For each group, keep the strongest standalone candidate or candidates and drop true duplicates.",
  "Do not drop candidates that overlap in time but represent meaningfully different clip ideas.",
  "Every candidate id in every group must appear exactly once in keepCandidateIds or dropCandidateIds.",
].join("\n");

export interface FindAiClipDedupGroupsOptions {
  readonly overlapRatio?: number;
  readonly overlapSeconds?: number;
}

export interface AiClipDedupDecision {
  readonly keepCandidateIds: readonly string[];
  readonly dropCandidateIds: readonly string[];
  readonly warnings: readonly string[];
}

export function findAiClipDedupGroups(
  candidates: readonly AiClipResolvedCandidate[],
  options: FindAiClipDedupGroupsOptions = {},
): readonly AiClipDedupGroup[] {
  const overlapRatio = normalizePositiveNumber(options.overlapRatio, DEFAULT_DEDUP_OVERLAP_RATIO);
  const overlapSeconds = normalizePositiveNumber(options.overlapSeconds, DEFAULT_DEDUP_OVERLAP_SECONDS);
  const candidateIndexes = new Map(candidates.map((candidate, index) => [candidate.id, index]));
  const edges = new Map<string, Set<string>>();
  const pairStats = new Map<string, { readonly overlapSeconds: number; readonly overlapRatio: number }>();

  for (let firstIndex = 0; firstIndex < candidates.length; firstIndex += 1) {
    for (let secondIndex = firstIndex + 1; secondIndex < candidates.length; secondIndex += 1) {
      const first = candidates[firstIndex];
      const second = candidates[secondIndex];
      const overlap = totalRangeOverlapSeconds(first.sourceRanges, second.sourceRanges);
      const shorterDuration = Math.min(totalRangeDuration(first.sourceRanges), totalRangeDuration(second.sourceRanges));
      const ratio = shorterDuration > TIME_EPSILON_SECONDS ? overlap / shorterDuration : 0;

      if (overlap >= overlapSeconds && ratio >= overlapRatio) {
        addEdge(edges, first.id, second.id);
        pairStats.set(pairKey(first.id, second.id), {
          overlapSeconds: roundTime(overlap),
          overlapRatio: roundRatio(ratio),
        });
      }
    }
  }

  const groups: AiClipDedupGroup[] = [];
  const visited = new Set<string>();

  for (const candidate of candidates) {
    if (visited.has(candidate.id) || !edges.has(candidate.id)) {
      continue;
    }

    const componentIds = collectComponent(candidate.id, edges, visited).sort(
      (first, second) => (candidateIndexes.get(first) ?? 0) - (candidateIndexes.get(second) ?? 0),
    );
    if (componentIds.length < 2) {
      continue;
    }

    const componentCandidates = componentIds
      .map((candidateId) => candidates.find((item) => item.id === candidateId))
      .filter((item): item is AiClipResolvedCandidate => Boolean(item));
    const stats = maxPairStats(componentIds, pairStats);

    groups.push({
      id: `dedup-group-${groups.length + 1}`,
      candidateIds: componentIds,
      start: roundTime(Math.min(...componentCandidates.flatMap((item) => item.sourceRanges.map((range) => range.start)))),
      end: roundTime(Math.max(...componentCandidates.flatMap((item) => item.sourceRanges.map((range) => range.end)))),
      overlapSeconds: stats.overlapSeconds,
      overlapRatio: stats.overlapRatio,
    });
  }

  return groups;
}

export function buildAiClipDedupUserContent(
  candidates: readonly AiClipResolvedCandidate[],
  groups: readonly AiClipDedupGroup[],
): string {
  const candidatesById = new Map(candidates.map((candidate) => [candidate.id, candidate]));

  return JSON.stringify(
    {
      task: "Deduplicate overlapping AI clip candidates.",
      outputSchema: {
        keepCandidateIds: ["candidate-id-to-keep"],
        dropCandidateIds: ["candidate-id-to-drop"],
        warnings: ["Optional uncertainty notes"],
      },
      rules: [
        "Only decide among candidates listed in groups.",
        "Every candidate id in every group must appear exactly once in keepCandidateIds or dropCandidateIds.",
        "Keep all candidates that are meaningfully distinct even when their source time overlaps.",
        "Do not invent candidate ids.",
      ],
      groups: groups.map((group) => ({
        groupId: group.id,
        start: group.start,
        end: group.end,
        overlapSeconds: group.overlapSeconds,
        overlapRatio: group.overlapRatio,
        candidates: group.candidateIds.map((candidateId) => compactCandidate(candidatesById.get(candidateId))),
      })),
    },
    null,
    2,
  );
}

export function normalizeAiClipDedupDecision(
  value: unknown,
  groups: readonly AiClipDedupGroup[],
): AiClipDedupDecision | null {
  if (!isRecord(value)) {
    return null;
  }

  const keepCandidateIds = readStringArray(value.keepCandidateIds);
  const dropCandidateIds = readStringArray(value.dropCandidateIds);
  const warnings = readStringArray(value.warnings);
  const groupedCandidateIds = groups.flatMap((group) => group.candidateIds);
  const groupedCandidateIdSet = new Set(groupedCandidateIds);
  const keepSet = new Set(keepCandidateIds);
  const dropSet = new Set(dropCandidateIds);

  if (keepCandidateIds.length + dropCandidateIds.length !== groupedCandidateIds.length) {
    return null;
  }

  for (const candidateId of [...keepCandidateIds, ...dropCandidateIds]) {
    if (!groupedCandidateIdSet.has(candidateId) || (keepSet.has(candidateId) && dropSet.has(candidateId))) {
      return null;
    }
  }

  for (const group of groups) {
    const groupKeepIds = group.candidateIds.filter((candidateId) => keepSet.has(candidateId));
    const groupDecisionIds = group.candidateIds.filter((candidateId) => keepSet.has(candidateId) || dropSet.has(candidateId));
    if (groupKeepIds.length === 0 || groupDecisionIds.length !== group.candidateIds.length) {
      return null;
    }
  }

  return {
    keepCandidateIds,
    dropCandidateIds,
    warnings,
  };
}

function compactCandidate(candidate: AiClipResolvedCandidate | undefined) {
  if (!candidate) {
    return null;
  }

  return {
    id: candidate.id,
    title: candidate.title,
    summary: candidate.summary,
    reason: candidate.reason,
    platform: candidate.platform,
    aspectRatio: candidate.aspectRatio,
    resolvedDuration: candidate.resolvedDuration,
    sourceRanges: candidate.sourceRanges.map((range) => ({
      start: range.start,
      end: range.end,
      label: range.label,
      reason: range.reason,
      confidence: range.confidence,
    })),
  };
}

function totalRangeOverlapSeconds(
  firstRanges: readonly AiClipResolvedRange[],
  secondRanges: readonly AiClipResolvedRange[],
) {
  let overlap = 0;
  let firstIndex = 0;
  let secondIndex = 0;
  const first = [...firstRanges].sort((firstRange, secondRange) => firstRange.start - secondRange.start);
  const second = [...secondRanges].sort((firstRange, secondRange) => firstRange.start - secondRange.start);

  while (firstIndex < first.length && secondIndex < second.length) {
    const firstRange = first[firstIndex];
    const secondRange = second[secondIndex];
    overlap += Math.max(0, Math.min(firstRange.end, secondRange.end) - Math.max(firstRange.start, secondRange.start));

    if (firstRange.end < secondRange.end) {
      firstIndex += 1;
    } else {
      secondIndex += 1;
    }
  }

  return roundTime(overlap);
}

function totalRangeDuration(ranges: readonly AiClipResolvedRange[]) {
  return ranges.reduce((duration, range) => duration + Math.max(0, range.end - range.start), 0);
}

function addEdge(edges: Map<string, Set<string>>, first: string, second: string) {
  const firstEdges = edges.get(first) ?? new Set<string>();
  firstEdges.add(second);
  edges.set(first, firstEdges);

  const secondEdges = edges.get(second) ?? new Set<string>();
  secondEdges.add(first);
  edges.set(second, secondEdges);
}

function collectComponent(startId: string, edges: ReadonlyMap<string, ReadonlySet<string>>, visited: Set<string>) {
  const stack = [startId];
  const componentIds: string[] = [];

  while (stack.length > 0) {
    const candidateId = stack.pop()!;
    if (visited.has(candidateId)) {
      continue;
    }

    visited.add(candidateId);
    componentIds.push(candidateId);

    for (const nextId of edges.get(candidateId) ?? []) {
      if (!visited.has(nextId)) {
        stack.push(nextId);
      }
    }
  }

  return componentIds;
}

function maxPairStats(
  candidateIds: readonly string[],
  pairStats: ReadonlyMap<string, { readonly overlapSeconds: number; readonly overlapRatio: number }>,
) {
  let stats = { overlapSeconds: 0, overlapRatio: 0 };

  for (let firstIndex = 0; firstIndex < candidateIds.length; firstIndex += 1) {
    for (let secondIndex = firstIndex + 1; secondIndex < candidateIds.length; secondIndex += 1) {
      const nextStats = pairStats.get(pairKey(candidateIds[firstIndex], candidateIds[secondIndex]));
      if (nextStats && nextStats.overlapSeconds > stats.overlapSeconds) {
        stats = nextStats;
      }
    }
  }

  return stats;
}

function pairKey(first: string, second: string) {
  return first < second ? `${first}:${second}` : `${second}:${first}`;
}

function readStringArray(value: unknown) {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && item.trim().length > 0).map((item) => item.trim()) : [];
}

function normalizePositiveNumber(value: number | undefined, fallback: number) {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : fallback;
}

function roundTime(value: number) {
  return Math.round(value * 1000) / 1000;
}

function roundRatio(value: number) {
  return Math.round(value * 1000) / 1000;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
