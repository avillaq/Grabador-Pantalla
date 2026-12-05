import test from "node:test";
import assert from "node:assert/strict";
import { isWebCodecsSupported, pickMediaRecorderMimeType } from "../modules/recorder.js";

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
