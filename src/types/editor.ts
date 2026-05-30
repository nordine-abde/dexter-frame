export type AssetKind = 'video' | 'audio' | 'image';
export type ClipKind = 'video' | 'audio';
export type ToolMode = 'select' | 'blade' | 'hand';

export interface EditorAsset {
  id: string;
  name: string;
  kind: AssetKind;
  url: string;
  file?: File;
  duration: number;
  width?: number;
  height?: number;
  size: number;
}

export interface TransformState {
  scale: number;
  x: number;
  y: number;
  rotation: number;
  cropTop: number;
  cropRight: number;
  cropBottom: number;
  cropLeft: number;
}

export interface EditorClip {
  id: string;
  assetId: string;
  trackId: string;
  kind: ClipKind;
  name: string;
  startFrame: number;
  durationFrames: number;
  sourceStartFrame: number;
  layer: number;
  volume: number;
  muted: boolean;
  transform: TransformState;
}

export interface EditorTrack {
  id: string;
  name: string;
  kind: ClipKind;
  muted: boolean;
  solo: boolean;
  clips: EditorClip[];
}

export interface EditorCaptionCue {
  id: string;
  startFrame: number;
  endFrame: number;
  text: string;
  hidden: boolean;
}

export interface EditorCaptionTrack {
  id: string;
  name: string;
  language?: string;
  editable: boolean;
  hidden: boolean;
  cueCount: number;
  sourceTranscriptId?: string;
  sourceAssetId?: string;
  cues: EditorCaptionCue[];
}

export interface PreviewCaption {
  id: string;
  trackId: string;
  trackName: string;
  text: string;
}

export interface TimelineSourceHighlight {
  id: string;
  assetId: string;
  startFrame: number;
  endFrame: number;
  active: boolean;
}
