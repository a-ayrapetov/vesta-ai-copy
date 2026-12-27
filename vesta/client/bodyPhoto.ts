/**
 * Reads a body photo inside the browser. The photo is never uploaded: the model
 * and its engine are files served by this app, and only the numbers the shopper
 * saves reach the server.
 */
import { drawPhoto } from './photoCanvas';
import type { ProfileAudience } from '../shared/bodyProfile';
import { measureFromPhoto, PhotoMeasureError, type PhotoMeasurements } from '../shared/photoMeasure';

type Vision = typeof import('@mediapipe/tasks-vision');
let landmarker: Promise<import('@mediapipe/tasks-vision').PoseLandmarker> | null = null;

function getLandmarker() {
  // Loaded on first use only (about 23 MB, then cached by the browser)
  landmarker ??= import('@mediapipe/tasks-vision')
    .then(({ PoseLandmarker }: Vision) =>
      PoseLandmarker.createFromOptions(
        {
          wasmLoaderPath: '/vendor/mediapipe/vision_wasm_internal.js',
          wasmBinaryPath: '/vendor/mediapipe/vision_wasm_internal.wasm',
        },
        {
          baseOptions: { modelAssetPath: '/models/pose_landmarker_full.task', delegate: 'CPU' },
          runningMode: 'IMAGE',
          numPoses: 6,
          outputSegmentationMasks: true,
        },
      ),
    )
    .catch((error) => {
      landmarker = null; // let the next click try again
      throw error;
    });
  return landmarker;
}

/** One engine for the group picker and the separate measurement pass. Always release the WASM masks. */
export async function readPoses<T>(canvas: HTMLCanvasElement, read: (result: import('@mediapipe/tasks-vision').PoseLandmarkerResult) => T, signal?: AbortSignal) {
  if (signal?.aborted) throw signal.reason;
  const engine = await getLandmarker();
  // A picker may close while the engine loads. The next picker can reuse it.
  if (signal?.aborted) throw signal.reason;
  let result;
  try {
    result = engine.detect(canvas);
  } catch (error) {
    landmarker = null;
    throw error;
  }
  try { return read(result); } finally { result.close(); }
}

export async function measureBodyPhoto(file: File, heightCm: number, audience: ProfileAudience): Promise<PhotoMeasurements> {
  const canvas = await drawPhoto(file, (image, width, height) => {
    const scale = Math.min(1, 1280 / Math.max(width, height));
    const canvas = document.createElement('canvas');
    // Sizes must be multiples of 4: the model's engine aborts on other widths (seen
    // with 638 and 817 px, tasks-vision 1.5.0). 8 leaves a margin; the stretch is under 1%.
    canvas.width = Math.max(8, Math.floor((width * scale) / 8) * 8);
    canvas.height = Math.max(8, Math.floor((height * scale) / 8) * 8);
    canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas;
  });

  return readPoses(canvas, result => {
    if (result.landmarks.length === 0) throw new PhotoMeasureError('I could not find a person in this photo.');
    if (result.landmarks.length > 1) throw new PhotoMeasureError('There is more than one person in this photo. Use one with only you in it.');
    const mask = result.segmentationMasks![0];
    return measureFromPhoto(
      { mask: mask.getAsFloat32Array(), width: mask.width, height: mask.height, landmarks: result.landmarks[0] },
      heightCm,
      audience,
    );
  });
}
