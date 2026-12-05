import test from "node:test";
import assert from "node:assert/strict";
import {
  formatTime,
  formatBytes,
  sanitizeFileName,
  computeEvenDimensions,
  computePipRect,
} from "../modules/utils.js";

test("formatTime formats mm:ss and hh:mm:ss correctly", () => {
  assert.equal(formatTime(0), "00:00");
  assert.equal(formatTime(65_000), "01:05");
  assert.equal(formatTime(3_661_000), "01:01:01");
  assert.equal(formatTime(-500), "00:00");
});

test("formatBytes formats readable sizes", () => {
  assert.equal(formatBytes(0), "0 B");
  assert.equal(formatBytes(512), "512 B");
  assert.equal(formatBytes(1024 * 1024 * 2.5), "2.5 MB");
});

test("sanitizeFileName strips invalid characters and falls back cleanly", () => {
  assert.equal(sanitizeFileName("mi/video:final?"), "mi-video-final-");
  assert.equal(sanitizeFileName("  demo  clase  "), "demo-clase");
  assert.equal(sanitizeFileName("   "), "grabacion");
});

test("computeEvenDimensions enforces even numbers and respects quality ceiling", () => {
  const scaled = computeEvenDimensions(3840, 2160, 1920, 1080);
  assert.equal(scaled.width, 1920);
  assert.equal(scaled.height, 1080);

  const oddWindow = computeEvenDimensions(1279, 721, 1920, 1080);
  assert.equal(oddWindow.width % 2, 0);
  assert.equal(oddWindow.height % 2, 0);
  assert.equal(oddWindow.width, 1278);
  assert.equal(oddWindow.height, 720);

  const downscaled = computeEvenDimensions(2560, 1440, 1280, 720);
  assert.equal(downscaled.width, 1280);
  assert.equal(downscaled.height, 720);
});

test("computePipRect positions PIP in all corners with clamped scale", () => {
  const br = computePipRect({
    canvasWidth: 1920,
    canvasHeight: 1080,
    cameraWidth: 1280,
    cameraHeight: 720,
    pipScale: 0.25,
    pipPosition: "bottom-right",
  });
  const tl = computePipRect({
    canvasWidth: 1920,
    canvasHeight: 1080,
    cameraWidth: 1280,
    cameraHeight: 720,
    pipScale: 0.25,
    pipPosition: "top-left",
  });

  assert.ok(br.x > tl.x);
  assert.ok(br.y > tl.y);
  assert.equal(br.width, 480);
  assert.equal(br.height, 270);
});
