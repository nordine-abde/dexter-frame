import type { MediaHashProgress } from './media-fingerprint';

export interface MediaFingerprintWorkerRequestMessage {
  readonly id: number;
  readonly blob: Blob;
}

export type MediaFingerprintWorkerResponseMessage =
  | {
      readonly id: number;
      readonly type: 'progress';
      readonly progress: MediaHashProgress;
    }
  | {
      readonly id: number;
      readonly type: 'result';
      readonly mediaHash: string;
    }
  | {
      readonly id: number;
      readonly type: 'error';
      readonly error: {
        readonly name: string;
        readonly message: string;
      };
    };
