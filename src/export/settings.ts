import type { ProjectExporter } from './types';
import { webCodecsMp4Exporter } from './webcodecs-mp4-exporter';
import { webCodecsWebMExporter } from './webcodecs-webm-exporter';

export type ExportFormat = 'webm-draft' | 'mp4-high-quality';
export type ExportSizePreset = 'original' | '1080p' | '720p' | 'vertical-1080' | 'square-1080';
export type ExportQuality = 'draft' | 'good' | 'high';
export type ExportSettingsSelectField = 'format' | 'sizePreset' | 'quality' | 'fps' | 'bitrate';

export interface ExportSettings {
  readonly format: ExportFormat;
  readonly sizePreset: ExportSizePreset;
  readonly quality: ExportQuality;
  readonly fps: number;
  readonly bitrate: number;
}

export interface ExportFormatOption {
  readonly id: ExportFormat;
  readonly label: string;
  readonly title: string;
  readonly kicker: string;
  readonly extension: string;
  readonly mimeType?: string;
  readonly exporter: ProjectExporter;
}

export interface ExportSizeOption {
  readonly id: ExportSizePreset;
  readonly label: string;
  readonly width?: number;
  readonly height?: number;
}

export interface ExportQualityOption {
  readonly id: ExportQuality;
  readonly label: string;
}

export interface ExportFpsOption {
  readonly value: number;
  readonly label: string;
}

export interface ExportBitrateOption {
  readonly value: number;
  readonly label: string;
}

export const EXPORT_FORMAT_OPTIONS: readonly ExportFormatOption[] = [
  {
    id: 'webm-draft',
    label: webCodecsWebMExporter.label,
    title: 'Export WebM Draft',
    kicker: 'Fast Draft Export',
    extension: webCodecsWebMExporter.extension,
    exporter: webCodecsWebMExporter,
  },
  {
    id: 'mp4-high-quality',
    label: webCodecsMp4Exporter.label,
    title: 'Export MP4',
    kicker: 'High Quality Export',
    extension: webCodecsMp4Exporter.extension,
    exporter: webCodecsMp4Exporter,
  },
];

export const EXPORT_SIZE_OPTIONS: readonly ExportSizeOption[] = [
  { id: 'original', label: 'Use timeline size' },
  { id: '1080p', label: '1920 x 1080', width: 1920, height: 1080 },
  { id: '720p', label: '1280 x 720', width: 1280, height: 720 },
  { id: 'vertical-1080', label: '1080 x 1920', width: 1080, height: 1920 },
  { id: 'square-1080', label: '1080 x 1080', width: 1080, height: 1080 },
];

export const EXPORT_QUALITY_OPTIONS: readonly ExportQualityOption[] = [
  { id: 'draft', label: 'Draft' },
  { id: 'good', label: 'Good' },
  { id: 'high', label: 'High' },
];

export const EXPORT_FPS_OPTIONS: readonly ExportFpsOption[] = [
  { value: 24, label: '24 fps' },
  { value: 30, label: '30 fps' },
  { value: 60, label: '60 fps' },
];

export const EXPORT_BITRATE_OPTIONS: readonly ExportBitrateOption[] = [
  { value: 4_000_000, label: '4 Mbps' },
  { value: 8_000_000, label: '8 Mbps' },
  { value: 16_000_000, label: '16 Mbps' },
];

export const EXPORT_QUALITY_BITRATES: Record<ExportQuality, number> = {
  draft: 4_000_000,
  good: 8_000_000,
  high: 16_000_000,
};

export const DEFAULT_TIMELINE_EXPORT_SETTINGS: ExportSettings = {
  format: 'webm-draft',
  sizePreset: 'original',
  quality: 'draft',
  fps: 30,
  bitrate: EXPORT_QUALITY_BITRATES.draft,
};

export const DEFAULT_AI_CLIP_EXPORT_SETTINGS: ExportSettings = {
  format: 'webm-draft',
  sizePreset: 'vertical-1080',
  quality: 'draft',
  fps: 30,
  bitrate: EXPORT_QUALITY_BITRATES.draft,
};

export function findExportFormatOption(format: ExportFormat): ExportFormatOption {
  return EXPORT_FORMAT_OPTIONS.find((option) => option.id === format) ?? EXPORT_FORMAT_OPTIONS[0];
}

export function findExportSizeOption(sizePreset: ExportSizePreset): ExportSizeOption {
  return EXPORT_SIZE_OPTIONS.find((option) => option.id === sizePreset) ?? EXPORT_SIZE_OPTIONS[0];
}

export function resolveExportSize(
  sizePreset: ExportSizePreset,
  fallback: { readonly width: number; readonly height: number },
) {
  const preset = findExportSizeOption(sizePreset);
  return {
    width: preset.width ?? fallback.width,
    height: preset.height ?? fallback.height,
  };
}

export function normalizeExportSettingsChange(
  previousSettings: ExportSettings,
  nextSettings: ExportSettings,
): ExportSettings {
  if (nextSettings.format !== previousSettings.format) {
    const quality = nextSettings.format === 'mp4-high-quality' ? 'high' : 'draft';
    return {
      ...nextSettings,
      quality,
      fps: 30,
      bitrate: EXPORT_QUALITY_BITRATES[quality],
    };
  }

  if (nextSettings.quality !== previousSettings.quality) {
    return {
      ...nextSettings,
      bitrate: EXPORT_QUALITY_BITRATES[nextSettings.quality],
    };
  }

  return nextSettings;
}

export function updateExportSettingsSelection(
  settings: ExportSettings,
  field: ExportSettingsSelectField,
  rawValue: string,
): ExportSettings {
  switch (field) {
    case 'format':
      return { ...settings, format: rawValue as ExportFormat };
    case 'sizePreset':
      return { ...settings, sizePreset: rawValue as ExportSizePreset };
    case 'quality':
      return { ...settings, quality: rawValue as ExportQuality };
    case 'fps':
      return { ...settings, fps: Number(rawValue) };
    case 'bitrate':
      return { ...settings, bitrate: Number(rawValue) };
  }
}
