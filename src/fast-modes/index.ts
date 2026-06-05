import type { AiClipResolvedCandidate, AiClipResolvedRange } from "../ai-clipping/types";
import {
  createEngineId,
  type ClipCrop,
  type EditorProject,
  type MediaAsset,
} from "../engine";
import {
  FAST_MODE_ACTIVE_RUN_ID_METADATA_KEY,
  FAST_MODE_RUNS_METADATA_KEY,
  withProjectMetadata,
  withProjectMetadataPatch,
} from "../project-metadata";

export const FAST_MODE_METADATA_VERSION = 1 as const;
export const FAST_MODE_DEFAULT_VERTICAL_OUTPUT_WIDTH = 1080;
export const FAST_MODE_DEFAULT_VERTICAL_OUTPUT_HEIGHT = 1920;
export {
  FAST_MODE_ACTIVE_RUN_ID_METADATA_KEY,
  FAST_MODE_RUNS_METADATA_KEY,
} from "../project-metadata";

export type FastModeMetadataVersion = typeof FAST_MODE_METADATA_VERSION;
export type FastModeCandidateReviewState = "pending" | "accepted" | "deleted";
export type FastModeCropMode = "center-crop";
export type FastModeAspectRatioInput = number | string;

export interface FastModeOutputRequest {
  readonly width?: number;
  readonly height?: number;
  readonly aspectRatio?: FastModeAspectRatioInput;
}

export interface FastModeOutputMetadata {
  readonly width: number;
  readonly height: number;
  readonly aspectRatio: number;
  readonly aspectRatioLabel?: string;
}

export interface FastModeCenterCropMetadata {
  readonly mode: FastModeCropMode;
  readonly crop: ClipCrop;
  readonly targetAspectRatio: number;
  readonly outputWidth: number;
  readonly outputHeight: number;
  readonly sourceWidth?: number;
  readonly sourceHeight?: number;
  readonly aspectRatioLabel?: string;
}

export interface FastModeCandidateSourceRangeRecord {
  readonly start: number;
  readonly end: number;
  readonly label: string;
  readonly reason?: string;
  readonly confidence?: number;
}

export interface FastModeCandidateRecord {
  readonly version: FastModeMetadataVersion;
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  readonly reason: string;
  readonly transcriptId: string;
  readonly sourceAssetId: string;
  readonly platform?: string;
  readonly aspectRatio?: string;
  readonly durationSeconds?: number;
  readonly resolvedDuration: number;
  readonly sourceRanges: readonly FastModeCandidateSourceRangeRecord[];
  readonly reviewState: FastModeCandidateReviewState;
  readonly verticalCrop: FastModeCenterCropMetadata;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface FastModeRunRecord {
  readonly version: FastModeMetadataVersion;
  readonly id: string;
  readonly transcriptId: string;
  readonly sourceAssetId: string;
  readonly sourceAssetName?: string;
  readonly prompt?: string;
  readonly provider?: string;
  readonly model?: string;
  readonly baseUrl?: string;
  readonly temperature?: number;
  readonly maxCompletionTokens?: number;
  readonly contextWindowTokens?: number;
  readonly jsonMode?: boolean;
  readonly output?: FastModeOutputMetadata;
  readonly candidates: readonly FastModeCandidateRecord[];
  readonly warnings?: readonly string[];
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface CreateFastModeCandidateRecordOptions {
  readonly sourceAsset?: Pick<MediaAsset, "intrinsicWidth" | "intrinsicHeight">;
  readonly output?: FastModeOutputRequest;
  readonly reviewState?: FastModeCandidateReviewState;
  readonly createdAt?: string;
  readonly updatedAt?: string;
}

export interface CreateFastModeRunRecordInput {
  readonly id?: string;
  readonly transcriptId: string;
  readonly sourceAssetId: string;
  readonly sourceAssetName?: string;
  readonly prompt?: string;
  readonly provider?: string;
  readonly model?: string;
  readonly baseUrl?: string;
  readonly temperature?: number;
  readonly maxCompletionTokens?: number;
  readonly contextWindowTokens?: number;
  readonly jsonMode?: boolean;
  readonly output?: FastModeOutputRequest;
  readonly candidates?: readonly FastModeCandidateRecord[];
  readonly warnings?: readonly string[];
  readonly createdAt?: string;
  readonly updatedAt?: string;
}

export interface FastModeProjectWriteOptions {
  readonly activeRunId?: string | null;
  readonly updatedAt?: string;
}

export interface UpsertFastModeRunOptions {
  readonly setActive?: boolean;
  readonly updatedAt?: string;
}

const EMPTY_CROP: ClipCrop = {
  top: 0,
  right: 0,
  bottom: 0,
  left: 0,
};

export function createFastModeCandidateRecord(
  candidate: AiClipResolvedCandidate,
  options: CreateFastModeCandidateRecordOptions = {},
): FastModeCandidateRecord {
  const createdAt = options.createdAt ?? nowIso();
  const updatedAt = options.updatedAt ?? createdAt;
  const output = resolveFastModeOutputMetadata(options.output, candidate.aspectRatio);
  const verticalCrop = createFastModeCenterCropMetadata({
    sourceAsset: options.sourceAsset,
    output,
  });

  return withoutUndefined({
    version: FAST_MODE_METADATA_VERSION,
    id: candidate.id,
    title: candidate.title,
    summary: candidate.summary,
    reason: candidate.reason,
    transcriptId: candidate.transcriptId,
    sourceAssetId: candidate.sourceAssetId,
    platform: candidate.platform,
    aspectRatio: candidate.aspectRatio,
    durationSeconds: candidate.durationSeconds,
    resolvedDuration: candidate.resolvedDuration,
    sourceRanges: candidate.sourceRanges.map(createFastModeSourceRangeRecord),
    reviewState: options.reviewState ?? "pending",
    verticalCrop,
    createdAt,
    updatedAt,
  }) as FastModeCandidateRecord;
}

export function createFastModeRunRecord(input: CreateFastModeRunRecordInput): FastModeRunRecord {
  const createdAt = input.createdAt ?? nowIso();
  const updatedAt = input.updatedAt ?? createdAt;

  return withoutUndefined({
    version: FAST_MODE_METADATA_VERSION,
    id: input.id ?? createEngineId("fast_mode_run"),
    transcriptId: input.transcriptId,
    sourceAssetId: input.sourceAssetId,
    sourceAssetName: input.sourceAssetName,
    prompt: input.prompt,
    provider: input.provider,
    model: input.model,
    baseUrl: input.baseUrl,
    temperature: input.temperature,
    maxCompletionTokens: input.maxCompletionTokens,
    contextWindowTokens: input.contextWindowTokens,
    jsonMode: input.jsonMode,
    output: input.output === undefined ? undefined : resolveFastModeOutputMetadata(input.output),
    candidates: input.candidates ?? [],
    warnings: input.warnings,
    createdAt,
    updatedAt,
  }) as FastModeRunRecord;
}

export function getFastModeRuns(project: EditorProject): readonly FastModeRunRecord[] {
  const value = project.metadata?.[FAST_MODE_RUNS_METADATA_KEY];
  if (!Array.isArray(value)) {
    return [];
  }

  return value
    .map((entry) => normalizeFastModeRunRecord(entry))
    .filter((entry): entry is FastModeRunRecord => entry !== null);
}

export function getActiveFastModeRunId(project: EditorProject): string | null {
  const value = project.metadata?.[FAST_MODE_ACTIVE_RUN_ID_METADATA_KEY];
  if (typeof value !== "string") {
    return null;
  }

  return getFastModeRuns(project).some((run) => run.id === value) ? value : null;
}

export function getActiveFastModeRun(project: EditorProject): FastModeRunRecord | null {
  const activeRunId = getActiveFastModeRunId(project);
  if (activeRunId === null) {
    return null;
  }

  return getFastModeRuns(project).find((run) => run.id === activeRunId) ?? null;
}

export function replaceFastModeRuns(
  project: EditorProject,
  runs: readonly FastModeRunRecord[],
  options: FastModeProjectWriteOptions = {},
): EditorProject {
  const normalizedRuns = dedupeFastModeRuns(runs.map((run) => requireFastModeRunRecord(run)));
  const activeRunId = resolveActiveRunIdForRuns(project, normalizedRuns, options.activeRunId);
  return writeFastModeMetadata(project, normalizedRuns, activeRunId, options.updatedAt);
}

export function upsertFastModeRun(
  project: EditorProject,
  run: FastModeRunRecord,
  options: UpsertFastModeRunOptions = {},
): EditorProject {
  const normalizedRun = requireFastModeRunRecord(run);
  const existingRuns = getFastModeRuns(project);
  let replaced = false;
  const runs = existingRuns.map((existingRun) => {
    if (existingRun.id !== normalizedRun.id) {
      return existingRun;
    }

    replaced = true;
    return normalizedRun;
  });

  if (!replaced) {
    runs.push(normalizedRun);
  }

  return replaceFastModeRuns(project, runs, {
    activeRunId: options.setActive === false ? getActiveFastModeRunId(project) : normalizedRun.id,
    updatedAt: options.updatedAt,
  });
}

export function setActiveFastModeRunId(
  project: EditorProject,
  activeRunId: string | null,
  options: Pick<FastModeProjectWriteOptions, "updatedAt"> = {},
): EditorProject {
  const runs = getFastModeRuns(project);
  if (activeRunId !== null && !runs.some((run) => run.id === activeRunId)) {
    throw new Error(`Fast mode run '${activeRunId}' was not found.`);
  }

  return writeFastModeMetadata(project, runs, activeRunId, options.updatedAt);
}

export function updateFastModeCandidateReviewState(
  project: EditorProject,
  runId: string,
  candidateId: string,
  reviewState: FastModeCandidateReviewState,
  options: Pick<FastModeProjectWriteOptions, "updatedAt"> = {},
): EditorProject {
  const updatedAt = options.updatedAt ?? nowIso();
  let runFound = false;
  let candidateFound = false;

  const runs = getFastModeRuns(project).map((run) => {
    if (run.id !== runId) {
      return run;
    }

    runFound = true;
    const candidates = run.candidates.map((candidate) => {
      if (candidate.id !== candidateId) {
        return candidate;
      }

      candidateFound = true;
      return {
        ...candidate,
        reviewState,
        updatedAt,
      };
    });

    return {
      ...run,
      candidates,
      updatedAt,
    };
  });

  if (!runFound) {
    throw new Error(`Fast mode run '${runId}' was not found.`);
  }

  if (!candidateFound) {
    throw new Error(`Fast mode candidate '${candidateId}' was not found in run '${runId}'.`);
  }

  return writeFastModeMetadata(project, runs, getActiveFastModeRunId(project), updatedAt);
}

export function resolveFastModeOutputMetadata(
  output: FastModeOutputRequest | FastModeOutputMetadata | undefined,
  fallbackAspectRatio?: FastModeAspectRatioInput,
): FastModeOutputMetadata {
  const requestedAspectRatio = parseFastModeAspectRatio(output?.aspectRatio);
  const fallbackRatio = parseFastModeAspectRatio(fallbackAspectRatio);
  const aspectRatio = requestedAspectRatio ?? fallbackRatio ?? FAST_MODE_DEFAULT_VERTICAL_OUTPUT_WIDTH / FAST_MODE_DEFAULT_VERTICAL_OUTPUT_HEIGHT;
  const width = positiveIntegerOrNull(output?.width);
  const height = positiveIntegerOrNull(output?.height);
  const resolvedWidth = width ?? (height === null ? FAST_MODE_DEFAULT_VERTICAL_OUTPUT_WIDTH : Math.max(1, Math.round(height * aspectRatio)));
  const resolvedHeight = height ?? Math.max(1, Math.round(resolvedWidth / aspectRatio));

  return withoutUndefined({
    width: resolvedWidth,
    height: resolvedHeight,
    aspectRatio: resolvedWidth / resolvedHeight,
    aspectRatioLabel: formatAspectRatioLabel(resolvedWidth, resolvedHeight),
  }) as FastModeOutputMetadata;
}

export function createFastModeCenterCropMetadata(input: {
  readonly sourceAsset?: Pick<MediaAsset, "intrinsicWidth" | "intrinsicHeight">;
  readonly output: FastModeOutputMetadata;
}): FastModeCenterCropMetadata {
  const sourceWidth = positiveNumberOrNull(input.sourceAsset?.intrinsicWidth);
  const sourceHeight = positiveNumberOrNull(input.sourceAsset?.intrinsicHeight);
  const targetAspectRatio = input.output.aspectRatio;

  return withoutUndefined({
    mode: "center-crop",
    crop: computeCenterCropForAspectRatio(
      {
        width: sourceWidth,
        height: sourceHeight,
      },
      targetAspectRatio,
    ),
    targetAspectRatio,
    outputWidth: input.output.width,
    outputHeight: input.output.height,
    sourceWidth: sourceWidth ?? undefined,
    sourceHeight: sourceHeight ?? undefined,
    aspectRatioLabel: input.output.aspectRatioLabel,
  }) as FastModeCenterCropMetadata;
}

export function computeCenterCropForAspectRatio(
  source: { readonly width?: number | null; readonly height?: number | null },
  targetAspectRatio: number,
): ClipCrop {
  const sourceWidth = positiveNumberOrNull(source.width);
  const sourceHeight = positiveNumberOrNull(source.height);
  if (sourceWidth === null || sourceHeight === null || targetAspectRatio <= 0 || !Number.isFinite(targetAspectRatio)) {
    return EMPTY_CROP;
  }

  const sourceAspectRatio = sourceWidth / sourceHeight;
  if (sourceAspectRatio > targetAspectRatio) {
    const visibleWidth = sourceHeight * targetAspectRatio;
    const horizontalCrop = clamp((sourceWidth - visibleWidth) / sourceWidth / 2, 0, 0.4995);
    return {
      top: 0,
      right: roundCrop(horizontalCrop),
      bottom: 0,
      left: roundCrop(horizontalCrop),
    };
  }

  if (sourceAspectRatio < targetAspectRatio) {
    const visibleHeight = sourceWidth / targetAspectRatio;
    const verticalCrop = clamp((sourceHeight - visibleHeight) / sourceHeight / 2, 0, 0.4995);
    return {
      top: roundCrop(verticalCrop),
      right: 0,
      bottom: roundCrop(verticalCrop),
      left: 0,
    };
  }

  return EMPTY_CROP;
}

export function parseFastModeAspectRatio(value: FastModeAspectRatioInput | undefined): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) && value > 0 ? value : null;
  }

  if (typeof value !== "string") {
    return null;
  }

  const normalized = value.trim().toLowerCase();
  if (!normalized) {
    return null;
  }

  const ratioMatch = /^(\d+(?:\.\d+)?)\s*[:/x]\s*(\d+(?:\.\d+)?)$/.exec(normalized);
  if (ratioMatch) {
    const width = Number(ratioMatch[1]);
    const height = Number(ratioMatch[2]);
    return width > 0 && height > 0 ? width / height : null;
  }

  const numeric = Number(normalized);
  return Number.isFinite(numeric) && numeric > 0 ? numeric : null;
}

export function isFastModeRunRecord(value: unknown): value is FastModeRunRecord {
  return normalizeFastModeRunRecord(value) !== null;
}

export function isFastModeCandidateRecord(value: unknown): value is FastModeCandidateRecord {
  return normalizeFastModeCandidateRecord(value) !== null;
}

function createFastModeSourceRangeRecord(range: AiClipResolvedRange): FastModeCandidateSourceRangeRecord {
  return withoutUndefined({
    start: range.start,
    end: range.end,
    label: range.label,
    reason: range.reason,
    confidence: range.confidence,
  }) as FastModeCandidateSourceRangeRecord;
}

function writeFastModeMetadata(
  project: EditorProject,
  runs: readonly FastModeRunRecord[],
  activeRunId: string | null,
  updatedAt = nowIso(),
): EditorProject {
  const metadata = withProjectMetadataPatch(
    project.metadata,
    {
      [FAST_MODE_RUNS_METADATA_KEY]: runs,
      ...(activeRunId === null ? {} : { [FAST_MODE_ACTIVE_RUN_ID_METADATA_KEY]: activeRunId }),
    },
    activeRunId === null ? [FAST_MODE_ACTIVE_RUN_ID_METADATA_KEY] : [],
  );

  return withProjectMetadata(project, metadata, updatedAt);
}

function resolveActiveRunIdForRuns(
  project: EditorProject,
  runs: readonly FastModeRunRecord[],
  requestedActiveRunId: string | null | undefined,
): string | null {
  if (requestedActiveRunId !== undefined) {
    if (requestedActiveRunId === null) {
      return null;
    }

    if (!runs.some((run) => run.id === requestedActiveRunId)) {
      throw new Error(`Fast mode run '${requestedActiveRunId}' was not found.`);
    }

    return requestedActiveRunId;
  }

  const currentActiveRunId = getActiveFastModeRunId(project);
  if (currentActiveRunId !== null && runs.some((run) => run.id === currentActiveRunId)) {
    return currentActiveRunId;
  }

  return runs[0]?.id ?? null;
}

function requireFastModeRunRecord(value: FastModeRunRecord): FastModeRunRecord {
  const normalized = normalizeFastModeRunRecord(value);
  if (normalized === null) {
    throw new Error("Invalid fast mode run metadata record.");
  }

  return normalized;
}

function normalizeFastModeRunRecord(value: unknown): FastModeRunRecord | null {
  if (!isObjectRecord(value)) {
    return null;
  }

  const candidatesValue = value.candidates;
  if (
    value.version !== FAST_MODE_METADATA_VERSION ||
    typeof value.id !== "string" ||
    typeof value.transcriptId !== "string" ||
    typeof value.sourceAssetId !== "string" ||
    typeof value.createdAt !== "string" ||
    typeof value.updatedAt !== "string" ||
    !Array.isArray(candidatesValue)
  ) {
    return null;
  }

  const candidates = candidatesValue
    .map((candidate) => normalizeFastModeCandidateRecord(candidate))
    .filter((candidate): candidate is FastModeCandidateRecord => candidate !== null);
  const output = normalizeFastModeOutputMetadata(value.output);

  return withoutUndefined({
    version: FAST_MODE_METADATA_VERSION,
    id: value.id,
    transcriptId: value.transcriptId,
    sourceAssetId: value.sourceAssetId,
    sourceAssetName: readOptionalString(value.sourceAssetName),
    prompt: readOptionalString(value.prompt),
    provider: readOptionalString(value.provider),
    model: readOptionalString(value.model),
    baseUrl: readOptionalString(value.baseUrl),
    temperature: readOptionalFiniteNumber(value.temperature),
    maxCompletionTokens: readOptionalPositiveInteger(value.maxCompletionTokens),
    contextWindowTokens: readOptionalPositiveInteger(value.contextWindowTokens),
    jsonMode: typeof value.jsonMode === "boolean" ? value.jsonMode : undefined,
    output: output ?? undefined,
    candidates,
    warnings: readOptionalStringArray(value.warnings),
    createdAt: value.createdAt,
    updatedAt: value.updatedAt,
  }) as FastModeRunRecord;
}

function normalizeFastModeCandidateRecord(value: unknown): FastModeCandidateRecord | null {
  if (!isObjectRecord(value)) {
    return null;
  }

  const sourceRangesValue = value.sourceRanges;
  const verticalCrop = normalizeFastModeCenterCropMetadata(value.verticalCrop);
  const reviewState = normalizeFastModeCandidateReviewState(value.reviewState);
  if (
    value.version !== FAST_MODE_METADATA_VERSION ||
    typeof value.id !== "string" ||
    typeof value.title !== "string" ||
    typeof value.summary !== "string" ||
    typeof value.reason !== "string" ||
    typeof value.transcriptId !== "string" ||
    typeof value.sourceAssetId !== "string" ||
    !Number.isFinite(value.resolvedDuration) ||
    !Array.isArray(sourceRangesValue) ||
    reviewState === null ||
    verticalCrop === null ||
    typeof value.createdAt !== "string" ||
    typeof value.updatedAt !== "string"
  ) {
    return null;
  }

  const sourceRanges = sourceRangesValue
    .map((range) => normalizeFastModeSourceRangeRecord(range))
    .filter((range): range is FastModeCandidateSourceRangeRecord => range !== null);

  return withoutUndefined({
    version: FAST_MODE_METADATA_VERSION,
    id: value.id,
    title: value.title,
    summary: value.summary,
    reason: value.reason,
    transcriptId: value.transcriptId,
    sourceAssetId: value.sourceAssetId,
    platform: readOptionalString(value.platform),
    aspectRatio: readOptionalString(value.aspectRatio),
    durationSeconds: readOptionalFiniteNumber(value.durationSeconds),
    resolvedDuration: value.resolvedDuration,
    sourceRanges,
    reviewState,
    verticalCrop,
    createdAt: value.createdAt,
    updatedAt: value.updatedAt,
  }) as FastModeCandidateRecord;
}

function normalizeFastModeSourceRangeRecord(value: unknown): FastModeCandidateSourceRangeRecord | null {
  if (
    !isObjectRecord(value) ||
    !Number.isFinite(value.start) ||
    !Number.isFinite(value.end) ||
    typeof value.label !== "string"
  ) {
    return null;
  }

  return withoutUndefined({
    start: value.start,
    end: value.end,
    label: value.label,
    reason: readOptionalString(value.reason),
    confidence: readOptionalFiniteNumber(value.confidence),
  }) as FastModeCandidateSourceRangeRecord;
}

function normalizeFastModeCenterCropMetadata(value: unknown): FastModeCenterCropMetadata | null {
  if (!isObjectRecord(value) || value.mode !== "center-crop" || !Number.isFinite(value.targetAspectRatio)) {
    return null;
  }

  const crop = normalizeCrop(value.crop);
  if (crop === null) {
    return null;
  }

  const outputWidth = positiveIntegerOrNull(value.outputWidth);
  const outputHeight = positiveIntegerOrNull(value.outputHeight);
  if (outputWidth === null || outputHeight === null) {
    return null;
  }

  return withoutUndefined({
    mode: "center-crop",
    crop,
    targetAspectRatio: value.targetAspectRatio,
    outputWidth,
    outputHeight,
    sourceWidth: positiveNumberOrUndefined(value.sourceWidth),
    sourceHeight: positiveNumberOrUndefined(value.sourceHeight),
    aspectRatioLabel: readOptionalString(value.aspectRatioLabel),
  }) as FastModeCenterCropMetadata;
}

function normalizeFastModeOutputMetadata(value: unknown): FastModeOutputMetadata | null {
  if (!isObjectRecord(value)) {
    return null;
  }

  const width = positiveIntegerOrNull(value.width);
  const height = positiveIntegerOrNull(value.height);
  const aspectRatio = readOptionalFiniteNumber(value.aspectRatio);
  if (width === null || height === null || aspectRatio === undefined || aspectRatio <= 0) {
    return null;
  }

  return withoutUndefined({
    width,
    height,
    aspectRatio,
    aspectRatioLabel: readOptionalString(value.aspectRatioLabel),
  }) as FastModeOutputMetadata;
}

function normalizeFastModeCandidateReviewState(value: unknown): FastModeCandidateReviewState | null {
  return value === "pending" || value === "accepted" || value === "deleted" ? value : null;
}

function normalizeCrop(value: unknown): ClipCrop | null {
  if (!isObjectRecord(value)) {
    return null;
  }

  const top = readOptionalFiniteNumber(value.top);
  const right = readOptionalFiniteNumber(value.right);
  const bottom = readOptionalFiniteNumber(value.bottom);
  const left = readOptionalFiniteNumber(value.left);
  if (
    top === undefined ||
    right === undefined ||
    bottom === undefined ||
    left === undefined
  ) {
    return null;
  }

  return {
    top: clamp(top, 0, 1),
    right: clamp(right, 0, 1),
    bottom: clamp(bottom, 0, 1),
    left: clamp(left, 0, 1),
  };
}

function dedupeFastModeRuns(runs: readonly FastModeRunRecord[]): readonly FastModeRunRecord[] {
  const deduped: FastModeRunRecord[] = [];
  for (const run of runs) {
    const existingIndex = deduped.findIndex((existingRun) => existingRun.id === run.id);
    if (existingIndex === -1) {
      deduped.push(run);
    } else {
      deduped[existingIndex] = run;
    }
  }

  return deduped;
}

function formatAspectRatioLabel(width: number, height: number): string {
  const divisor = greatestCommonDivisor(width, height);
  return `${width / divisor}:${height / divisor}`;
}

function greatestCommonDivisor(first: number, second: number): number {
  let a = Math.abs(Math.round(first));
  let b = Math.abs(Math.round(second));

  while (b > 0) {
    const next = a % b;
    a = b;
    b = next;
  }

  return Math.max(1, a);
}

function positiveNumberOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
}

function positiveNumberOrUndefined(value: unknown): number | undefined {
  return positiveNumberOrNull(value) ?? undefined;
}

function positiveIntegerOrNull(value: unknown): number | null {
  const number = positiveNumberOrNull(value);
  return number === null ? null : Math.max(1, Math.round(number));
}

function readOptionalFiniteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function readOptionalPositiveInteger(value: unknown): number | undefined {
  return positiveIntegerOrNull(value) ?? undefined;
}

function readOptionalString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function readOptionalStringArray(value: unknown): readonly string[] | undefined {
  return Array.isArray(value) && value.every((entry) => typeof entry === "string") ? value : undefined;
}

function withoutUndefined<TValue extends Readonly<Record<string, unknown>>>(value: TValue): TValue {
  return Object.fromEntries(Object.entries(value).filter(([, entryValue]) => entryValue !== undefined)) as TValue;
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function roundCrop(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function nowIso(): string {
  return new Date().toISOString();
}
