import test from "node:test";
import assert from "node:assert/strict";
import {
  formatTime,
  formatBytes,
  sanitizeFileName,
  computeEvenDimensions,
  computeFitRect,
  normalizePipPosition,
  computePipRect,
  computeSplitLayout,
  resolveCameraCaptureQuality,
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

test("computeFitRect crops cleanly in cover mode and letterboxes in contain mode", () => {
  const squareTarget = { x: 10, y: 20, width: 200, height: 200 };
  const cover = computeFitRect(1920, 1080, squareTarget, "cover");
  assert.equal(cover.dx, 10);
  assert.equal(cover.dy, 20);
  assert.equal(cover.dWidth, 200);
  assert.equal(cover.dHeight, 200);
  assert.equal(Math.round(cover.sWidth), 1080);
  assert.equal(Math.round(cover.sHeight), 1080);
  assert.equal(Math.round(cover.sx), 420);
  assert.equal(cover.sy, 0);

  const contain = computeFitRect(800, 800, { x: 0, y: 0, width: 1000, height: 500 }, "contain");
  assert.equal(contain.dWidth, 500);
  assert.equal(contain.dHeight, 500);
  assert.equal(contain.dx, 250);
  assert.equal(contain.dy, 0);
});

test("computePipRect positions PIP in all corners and supports landscape, square, circle, and native shapes", () => {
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
  assert.equal(tl.x, 8);
  assert.equal(tl.y, 8);
  assert.equal(br.x + br.width, 1920 - 8);
  assert.equal(br.y + br.height, 1080 - 8);

  const sq = computePipRect({
    canvasWidth: 1920,
    canvasHeight: 1080,
    cameraWidth: 1920,
    cameraHeight: 1080,
    pipScale: 0.25,
    pipShape: "square",
  });
  assert.equal(sq.width, sq.height);
  assert.ok(sq.radius < sq.width / 2);

  const circle = computePipRect({
    canvasWidth: 1920,
    canvasHeight: 1080,
    cameraWidth: 1920,
    cameraHeight: 1080,
    pipScale: 0.25,
    pipShape: "circle",
  });
  assert.equal(circle.width, circle.height);
  assert.equal(circle.radius, Math.floor(circle.width / 2));

  const nat = computePipRect({
    canvasWidth: 1920,
    canvasHeight: 1080,
    cameraWidth: 640,
    cameraHeight: 480,
    pipScale: 0.25,
    pipShape: "native",
  });
  assert.equal(nat.width, 480);
  assert.equal(nat.height, 360);
});

test("normalizePipPosition and custom pipPosition clamp and round-trip cleanly", () => {
  const margin = 38;
  const normCenter = normalizePipPosition({
    x: (1920 - 480) / 2,
    y: (1080 - 270) / 2,
    canvasWidth: 1920,
    canvasHeight: 1080,
    pipWidth: 480,
    pipHeight: 270,
    margin,
  });
  assert.ok(Math.abs(normCenter.x - 0.5) < 0.01);
  assert.ok(Math.abs(normCenter.y - 0.5) < 0.01);

  const clampedNorm = normalizePipPosition({
    x: -200,
    y: 5000,
    canvasWidth: 1920,
    canvasHeight: 1080,
    pipWidth: 480,
    pipHeight: 270,
    margin,
  });
  assert.equal(clampedNorm.x, 0);
  assert.equal(clampedNorm.y, 1);

  const customRect = computePipRect({
    canvasWidth: 1920,
    canvasHeight: 1080,
    cameraWidth: 1280,
    cameraHeight: 720,
    pipScale: 0.25,
    pipPosition: "custom",
    pipCustomPos: { x: 0.5, y: 0.5 },
  });
  assert.equal(customRect.x, Math.round((1920 - 480) / 2));
  assert.equal(customRect.y, Math.round((1080 - 270) / 2));
});

test("computeSplitLayout separates presentation on left and centered camera column on right", () => {
  const med = computeSplitLayout({
    canvasWidth: 1920,
    canvasHeight: 1080,
    cameraWidth: 1280,
    cameraHeight: 720,
    pipScale: 0.25,
    pipShape: "landscape",
  });
  assert.equal(med.screenRect.x, 16);
  assert.equal(med.screenRect.y, 16);
  assert.equal(med.screenRect.width, 1461);
  assert.equal(med.screenRect.height, 1048);
  assert.ok(med.cameraRect.x >= med.screenRect.x + med.screenRect.width);
  assert.equal(med.cameraRect.width, 415);
  assert.equal(med.cameraRect.height, 233);

  const circleSplit = computeSplitLayout({
    canvasWidth: 1920,
    canvasHeight: 1080,
    cameraWidth: 1280,
    cameraHeight: 720,
    pipScale: 0.33,
    pipShape: "circle",
  });
  assert.equal(circleSplit.cameraRect.width, circleSplit.cameraRect.height);
  assert.equal(circleSplit.cameraRect.radius, Math.floor(circleSplit.cameraRect.width / 2));
  assert.ok(circleSplit.cameraRect.x >= circleSplit.screenRect.x + circleSplit.screenRect.width);
});

test("resolveCameraCaptureQuality caps camera to 720p30 with screen and up to 1080p standalone", () => {
  assert.deepEqual(
    resolveCameraCaptureQuality({ width: 2560, height: 1440, fps: 30 }, { withScreen: true }),
    { width: 1280, height: 720, fps: 30 }
  );
  assert.deepEqual(
    resolveCameraCaptureQuality({ width: 1920, height: 1080, fps: 60 }, { withScreen: true }),
    { width: 1280, height: 720, fps: 30 }
  );
  assert.deepEqual(
    resolveCameraCaptureQuality({ width: 1280, height: 720, fps: 24 }, { withScreen: true }),
    { width: 1280, height: 720, fps: 24 }
  );
  assert.deepEqual(
    resolveCameraCaptureQuality({ width: 3840, height: 2160, fps: 30 }, { withScreen: false }),
    { width: 1920, height: 1080, fps: 30 }
  );
  assert.deepEqual(
    resolveCameraCaptureQuality({ width: 1920, height: 1080, fps: 60 }, { withScreen: false }),
    { width: 1920, height: 1080, fps: 60 }
  );
});
