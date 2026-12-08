import test from "node:test";
import assert from "node:assert/strict";
import {
  createTimestampAligner,
  getVideoCodecCandidates,
  isWebCodecsSupported,
  pickMediaRecorderMimeType,
} from "../modules/recorder.js";
import { fixWebmBuffer, fixWebmDuration } from "../modules/webmFixer.js";
import { createWakeLockController } from "../modules/wakeLock.js";

function makeEbmlSection(idBytes, payloadBytes) {
  const len = payloadBytes.length;
  // Use 1-byte VINT for small test sections (<127)
  const out = new Uint8Array(idBytes.length + 1 + len);
  out.set(idBytes, 0);
  out[idBytes.length] = 0x80 | len;
  out.set(payloadBytes, idBytes.length + 1);
  return out;
}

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

test("fixWebmBuffer and fixWebmDuration inject Duration into WebM Segment Info when missing", async () => {
  // Minimal EBML header + Segment(Info(TimecodeScale=1_000_000))
  const ebmlHeader = makeEbmlSection([0x1a, 0x45, 0xdf, 0xa3], new Uint8Array([0x42, 0x86, 0x81, 0x01]));
  const timecodeScale = makeEbmlSection([0x2a, 0xd7, 0xb1], new Uint8Array([0x0f, 0x42, 0x40]));
  const info = makeEbmlSection([0x15, 0x49, 0xa9, 0x66], timecodeScale);
  const segment = makeEbmlSection([0x18, 0x53, 0x80, 0x67], info);

  const sampleWebm = new Uint8Array(ebmlHeader.length + segment.length);
  sampleWebm.set(ebmlHeader, 0);
  sampleWebm.set(segment, ebmlHeader.length);

  const firstPass = fixWebmBuffer(sampleWebm, 12_345);
  assert.equal(firstPass.fixed, true);
  assert.ok(firstPass.bytes.length > sampleWebm.length);

  // Verify big-endian IEEE 754 float64 12345 is present after 0x44 0x89 0x88
  const idx = firstPass.bytes.findIndex(
    (b, i, arr) => b === 0x44 && arr[i + 1] === 0x89 && arr[i + 2] === 0x88
  );
  assert.ok(idx >= 0, "Duration EBML element (0x4489, 8 bytes) should be inserted");
  const view = new DataView(firstPass.bytes.buffer, firstPass.bytes.byteOffset + idx + 3, 8);
  assert.equal(view.getFloat64(0, false), 12_345);

  // Second pass should see valid duration > 0 and leave bytes untouched
  const secondPass = fixWebmBuffer(firstPass.bytes, 99_999);
  assert.equal(secondPass.fixed, false);

  // fixWebmDuration should return fixed WebM Blob and ignore MP4 blobs
  const fixedBlob = await fixWebmDuration(new Blob([sampleWebm], { type: "video/webm" }), 5_000);
  assert.ok(fixedBlob.size > sampleWebm.length);

  const mp4Blob = new Blob([new Uint8Array([1, 2, 3])], { type: "video/mp4" });
  const untouchedMp4 = await fixWebmDuration(mp4Blob, 5_000);
  assert.equal(untouchedMp4, mp4Blob);
});

test("createWakeLockController acquires during active recording and releases on pause/stop", async () => {
  const originalNavigator = globalThis.navigator;
  const originalDocument = globalThis.document;

  let recordingActive = false;
  let requestCount = 0;
  let releaseCount = 0;
  const listeners = new Map();

  try {
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: {
        wakeLock: {
          async request(type) {
            assert.equal(type, "screen");
            requestCount += 1;
            const sentinel = {
              released: false,
              addEventListener() {},
              async release() {
                sentinel.released = true;
                releaseCount += 1;
              },
            };
            return sentinel;
          },
        },
      },
    });
    Object.defineProperty(globalThis, "document", {
      configurable: true,
      value: {
        visibilityState: "visible",
        addEventListener(ev, fn) {
          listeners.set(ev, fn);
        },
        removeEventListener(ev) {
          listeners.delete(ev);
        },
      },
    });

    const controller = createWakeLockController({ isActive: () => recordingActive });
    assert.equal(controller.isSupported(), true);

    await controller.sync();
    assert.equal(requestCount, 0);
    assert.equal(controller.isHeld(), false);

    recordingActive = true;
    await controller.sync();
    assert.equal(requestCount, 1);
    assert.equal(controller.isHeld(), true);

    recordingActive = false;
    await controller.release();
    assert.equal(releaseCount, 1);
    assert.equal(controller.isHeld(), false);

    await controller.destroy();
  } finally {
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: originalNavigator,
    });
    Object.defineProperty(globalThis, "document", {
      configurable: true,
      value: originalDocument,
    });
  }
});

test("getVideoCodecCandidates selects appropriate codec levels for 1080p, 2K, and 4K", () => {
  assert.equal(getVideoCodecCandidates("mp4", 1920, 1080)[0].webcodecs, "avc1.64002a");
  assert.equal(getVideoCodecCandidates("mp4", 2560, 1440)[0].webcodecs, "avc1.640032");
  assert.equal(getVideoCodecCandidates("mp4", 3840, 2160)[0].webcodecs, "avc1.640033");

  assert.equal(getVideoCodecCandidates("webm", 1920, 1080)[0].webcodecs, "vp09.00.31.08");
  assert.equal(getVideoCodecCandidates("webm", 2560, 1440)[0].webcodecs, "vp09.00.40.08");
  assert.equal(getVideoCodecCandidates("webm", 3840, 2160)[0].webcodecs, "vp09.00.50.08");
});
