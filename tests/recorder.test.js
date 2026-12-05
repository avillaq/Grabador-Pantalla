import test from "node:test";
import assert from "node:assert/strict";
import {
  createTimestampAligner,
  isWebCodecsSupported,
  pickMediaRecorderMimeType,
} from "../modules/recorder.js";

test("isWebCodecsSupported returns false in Node without browser globals", () => {
  assert.equal(isWebCodecsSupported(), false);
});

test("pickMediaRecorderMimeType respects preferred format order when MediaRecorder is mocked", () => {
  const originalMediaRecorder = globalThis.MediaRecorder;
  try {
    globalThis.MediaRecorder = {
      isTypeSupported: (type) => type === "video/mp4" || type === "video/webm;codecs=vp9,opus",
    };

    const mp4Choice = pickMediaRecorderMimeType("mp4");
    assert.equal(mp4Choice.format, "mp4");
    assert.equal(mp4Choice.mimeType, "video/mp4");

    const webmChoice = pickMediaRecorderMimeType("webm");
    assert.equal(webmChoice.format, "webm");
    assert.equal(webmChoice.mimeType, "video/webm;codecs=vp9,opus");
  } finally {
    globalThis.MediaRecorder = originalMediaRecorder;
  }
});

test("createTimestampAligner preserves cross-track startup offset, pauses, and monotonicity", () => {
  const audioAligner = createTimestampAligner(20_000);
  const videoAligner = createTimestampAligner(33_333);

  audioAligner.start(1000);
  videoAligner.start(1000);

  // Audio arrives 20ms después de start(), video arrives 220ms después
  const a0 = audioAligner.next(5_000_000, { nowMs: 1020 });
  const v0 = videoAligner.next(9_000_000, { nowMs: 1220 });
  assert.equal(a0, 20_000);
  assert.equal(v0, 220_000);

  // Avance normal + pausa de 2 segundos
  const v1 = videoAligner.next(9_033_333, { nowMs: 1253 });
  assert.equal(v1, 253_333);

  const vAfterPause = videoAligner.next(11_066_666, {
    nowMs: 3286,
    pausedTotalUs: 2_000_000,
  });
  assert.equal(vAfterPause, 286_666);

  // Timestamp repetido o decreciente mantiene monotonía
  const vNonMono = videoAligner.next(11_050_000, {
    nowMs: 3300,
    pausedTotalUs: 2_000_000,
  });
  assert.equal(vNonMono, 286_666 + 33_333);
});
