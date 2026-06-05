import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TIMELINE_EXPORT_SETTINGS,
  normalizeExportSettingsChange,
  updateExportSettingsSelection,
} from './settings';

describe('export settings', () => {
  it('normalizes quality and bitrate when switching export format', () => {
    const nextSettings = updateExportSettingsSelection(
      {
        ...DEFAULT_TIMELINE_EXPORT_SETTINGS,
        fps: 60,
        bitrate: 8_000_000,
      },
      'format',
      'mp4-high-quality',
    );

    expect(normalizeExportSettingsChange(DEFAULT_TIMELINE_EXPORT_SETTINGS, nextSettings)).toEqual({
      ...nextSettings,
      quality: 'high',
      fps: 30,
      bitrate: 16_000_000,
    });
  });

  it('updates bitrate from quality while preserving manual bitrate changes', () => {
    const goodSettings = normalizeExportSettingsChange(
      DEFAULT_TIMELINE_EXPORT_SETTINGS,
      updateExportSettingsSelection(DEFAULT_TIMELINE_EXPORT_SETTINGS, 'quality', 'good'),
    );

    expect(goodSettings.bitrate).toBe(8_000_000);
    expect(
      normalizeExportSettingsChange(
        goodSettings,
        updateExportSettingsSelection(goodSettings, 'bitrate', '16000000'),
      ).bitrate,
    ).toBe(16_000_000);
  });
});
