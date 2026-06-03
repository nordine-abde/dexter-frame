/// <reference lib="webworker" />

import { computeMediaHash } from './media-fingerprint';
import type {
  MediaFingerprintWorkerRequestMessage,
  MediaFingerprintWorkerResponseMessage,
} from './media-fingerprint-worker-protocol';

const ctx = self as DedicatedWorkerGlobalScope;

ctx.addEventListener('message', (event: MessageEvent<MediaFingerprintWorkerRequestMessage>) => {
  void handleRequest(event.data);
});

async function handleRequest(message: MediaFingerprintWorkerRequestMessage) {
  try {
    const mediaHash = await computeMediaHash(message.blob, {
      onProgress: (progress) => {
        postWorkerMessage({
          id: message.id,
          type: 'progress',
          progress,
        });
      },
    });

    postWorkerMessage({
      id: message.id,
      type: 'result',
      mediaHash,
    });
  } catch (error) {
    postWorkerMessage({
      id: message.id,
      type: 'error',
      error: serializeWorkerError(error),
    });
  }
}

function postWorkerMessage(message: MediaFingerprintWorkerResponseMessage) {
  ctx.postMessage(message);
}

function serializeWorkerError(error: unknown) {
  if (error instanceof Error) {
    return {
      name: error.name,
      message: error.message,
    };
  }

  return {
    name: 'Error',
    message: 'Media fingerprinting failed.',
  };
}

export {};
