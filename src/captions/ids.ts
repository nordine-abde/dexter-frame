export type CaptionIdPart = string | number | boolean | null | undefined;

export function createCaptionStableId(prefix: string, parts: readonly CaptionIdPart[]): string {
  const normalizedPrefix = normalizeIdPrefix(prefix);
  const payload = JSON.stringify(parts.map(formatIdPart));

  return `${normalizedPrefix}_${fnv1a(payload)}`;
}

function normalizeIdPrefix(prefix: string): string {
  const normalized = prefix.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, "_").replace(/^_+|_+$/g, "");
  return normalized || "caption";
}

function formatIdPart(part: CaptionIdPart): string {
  if (part === null) {
    return "null";
  }

  if (part === undefined) {
    return "undefined";
  }

  if (typeof part === "number") {
    return Number.isFinite(part) ? part.toFixed(6) : String(part);
  }

  return String(part).trim();
}

function fnv1a(value: string): string {
  let hash = 0x811c9dc5;

  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }

  return hash.toString(36);
}
