import * as Mp4Muxer from "../vendor/mp4-muxer.mjs";
import * as WebmMuxer from "../vendor/webm-muxer.mjs";
import { computeEvenDimensions } from "./utils.js";
import { fixWebmDuration } from "./webmFixer.js";

const VIDEO_CODEC_CANDIDATES = {
  mp4: [
    { webcodecs: "avc1.64002a", muxer: "avc" },
    { webcodecs: "avc1.640032", muxer: "avc" },
    { webcodecs: "avc1.4d002a", muxer: "avc" },
    { webcodecs: "avc1.42002a", muxer: "avc" },
    { webcodecs: "avc1.42001f", muxer: "avc" },
    { webcodecs: "vp09.00.31.08", muxer: "vp9" },
  ],
  mp4_qhd: [
    { webcodecs: "avc1.640032", muxer: "avc" },
    { webcodecs: "avc1.640033", muxer: "avc" },
    { webcodecs: "avc1.64002a", muxer: "avc" },
    { webcodecs: "avc1.4d0032", muxer: "avc" },
    { webcodecs: "avc1.4d002a", muxer: "avc" },
    { webcodecs: "avc1.42002a", muxer: "avc" },
    { webcodecs: "vp09.00.40.08", muxer: "vp9" },
    { webcodecs: "vp09.00.50.08", muxer: "vp9" },
    { webcodecs: "vp09.00.31.08", muxer: "vp9" },
  ],
  mp4_uhd: [
    { webcodecs: "avc1.640033", muxer: "avc" },
    { webcodecs: "avc1.640034", muxer: "avc" },
    { webcodecs: "avc1.640032", muxer: "avc" },
    { webcodecs: "avc1.64002a", muxer: "avc" },
    { webcodecs: "avc1.4d0033", muxer: "avc" },
    { webcodecs: "avc1.420033", muxer: "avc" },
    { webcodecs: "avc1.4d002a", muxer: "avc" },
    { webcodecs: "vp09.00.50.08", muxer: "vp9" },
    { webcodecs: "vp09.00.40.08", muxer: "vp9" },
    { webcodecs: "vp09.00.31.08", muxer: "vp9" },
  ],
  webm: [
    { webcodecs: "vp09.00.31.08", muxer: "V_VP9" },
    { webcodecs: "vp8", muxer: "V_VP8" },
  ],
  webm_qhd: [
    { webcodecs: "vp09.00.40.08", muxer: "V_VP9" },
    { webcodecs: "vp09.00.50.08", muxer: "V_VP9" },
    { webcodecs: "vp09.00.31.08", muxer: "V_VP9" },
    { webcodecs: "vp8", muxer: "V_VP8" },
  ],
  webm_uhd: [
    { webcodecs: "vp09.00.50.08", muxer: "V_VP9" },
    { webcodecs: "vp09.00.51.08", muxer: "V_VP9" },
    { webcodecs: "vp09.00.41.08", muxer: "V_VP9" },
    { webcodecs: "vp09.00.31.08", muxer: "V_VP9" },
    { webcodecs: "vp8", muxer: "V_VP8" },
  ],
};

export function getVideoCodecCandidates(format = "mp4", width = 1920, height = 1080) {
  const base = format === "mp4" ? "mp4" : "webm";
  const pixels = (Number(width) || 0) * (Number(height) || 0);
  if (pixels > 4_000_000) {
    return VIDEO_CODEC_CANDIDATES[`${base}_uhd`];
  }
  if (pixels > 2_300_000) {
    return VIDEO_CODEC_CANDIDATES[`${base}_qhd`];
  }
  return VIDEO_CODEC_CANDIDATES[base];
}

const AUDIO_CODEC_CANDIDATES = {
  mp4: [
    { webcodecs: "mp4a.40.2", muxer: "aac" },
    { webcodecs: "opus", muxer: "opus" },
  ],
  webm: [{ webcodecs: "opus", muxer: "A_OPUS" }],
};

const MEDIA_RECORDER_MIME_TYPES = {
  mp4: [
    "video/mp4;codecs=avc1.64002A,mp4a.40.2",
    "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
    "video/mp4;codecs=avc1,mp4a",
    "video/mp4",
  ],
  webm: [
    "video/webm;codecs=vp9,opus",
    "video/webm;codecs=vp8,opus",
    "video/webm",
  ],
};

const videoConfigCache = new Map();
const audioConfigCache = new Map();

export function isWebCodecsSupported() {
  return (
    typeof VideoEncoder !== "undefined" &&
    typeof VideoFrame !== "undefined" &&
    typeof MediaStreamTrackProcessor !== "undefined"
  );
}

export function pickMediaRecorderMimeType(format = "mp4") {
  if (typeof MediaRecorder === "undefined") {
    return { mimeType: "", format };
  }

  const order = format === "mp4" ? ["mp4", "webm"] : ["webm", "mp4"];
  for (const fmt of order) {
    const candidates = MEDIA_RECORDER_MIME_TYPES[fmt] || [];
    const found = candidates.find((type) => MediaRecorder.isTypeSupported(type));
    if (found) {
      return { mimeType: found, format: fmt };
    }
  }
  return { mimeType: "", format: "webm" };
}

/**
 * Alinea los timestamps de una pista con un reloj maestro compartido
 * preservando los deltas entre muestras y descontando pausas.
 */
export function createTimestampAligner(fallbackStepUs = 33_333) {
  let startMs = null;
  let originWallUs = null;
  let firstRawTsUs = null;
  let pausedAtFirstUs = 0;
  let lastTsUs = null;

  return {
    start(nowMs = performance.now()) {
      startMs = nowMs;
    },
    next(rawTs, { nowMs = performance.now(), pausedTotalUs = 0, stepUs = fallbackStepUs } = {}) {
      const effectiveStartMs = startMs ?? nowMs;
      const wallNowUs = Math.max(0, Math.round((nowMs - effectiveStartMs) * 1000) - pausedTotalUs);
      const finiteRaw = Number.isFinite(rawTs) ? rawTs : null;

      if (originWallUs === null) {
        originWallUs = wallNowUs;
        firstRawTsUs = finiteRaw;
        pausedAtFirstUs = pausedTotalUs;
      }

      let ts =
        finiteRaw !== null && firstRawTsUs !== null
          ? Math.max(
              0,
              originWallUs + (finiteRaw - firstRawTsUs) - (pausedTotalUs - pausedAtFirstUs)
            )
          : wallNowUs;

      if (lastTsUs !== null && ts <= lastTsUs) {
        ts = lastTsUs + Math.max(1, stepUs);
      }
      lastTsUs = ts;
      return ts;
    },
  };
}

async function probeVideoEncoder(config) {
  let encoderError = null;
  let encoder = null;
  try {
    encoder = new VideoEncoder({
      output: () => {},
      error: (err) => {
        encoderError = err;
      },
    });
    encoder.configure(config);

    const canvas =
      typeof OffscreenCanvas !== "undefined"
        ? new OffscreenCanvas(config.width, config.height)
        : Object.assign(document.createElement("canvas"), {
            width: config.width,
            height: config.height,
          });
    const ctx = canvas.getContext("2d");
    if (ctx) {
      ctx.fillStyle = "#000000";
      ctx.fillRect(0, 0, config.width, config.height);
    }

    const frame = new VideoFrame(canvas, { timestamp: 0, duration: 33_333 });
    encoder.encode(frame, { keyFrame: true });
    frame.close();
    await encoder.flush();
    return !encoderError;
  } catch {
    return false;
  } finally {
    if (encoder && encoder.state !== "closed") {
      try {
        encoder.close();
      } catch {
        // Ignorar
      }
    }
  }
}

async function probeAudioEncoder(config) {
  let encoderError = null;
  let encoder = null;
  try {
    encoder = new AudioEncoder({
      output: () => {},
      error: (err) => {
        encoderError = err;
      },
    });
    encoder.configure(config);

    const frames = 1024;
    const silence = new Float32Array(frames * config.numberOfChannels);
    const audioData = new AudioData({
      format: "f32-planar",
      sampleRate: config.sampleRate,
      numberOfFrames: frames,
      numberOfChannels: config.numberOfChannels,
      timestamp: 0,
      data: silence,
    });
    encoder.encode(audioData);
    audioData.close();
    await encoder.flush();
    return !encoderError;
  } catch {
    return false;
  } finally {
    if (encoder && encoder.state !== "closed") {
      try {
        encoder.close();
      } catch {
        // Ignorar
      }
    }
  }
}

async function selectSupportedVideoConfig({ format, width, height, bitrate, fps }) {
  const cacheKey = `${format}:${width}x${height}@${fps}:${bitrate}`;
  if (videoConfigCache.has(cacheKey)) {
    return videoConfigCache.get(cacheKey);
  }

  const candidates = getVideoCodecCandidates(format, width, height);
  const accelModes = ["no-preference", "prefer-software"];

  for (const candidate of candidates) {
    for (const hardwareAcceleration of accelModes) {
      const config = {
        codec: candidate.webcodecs,
        width,
        height,
        bitrate,
        framerate: fps,
        latencyMode: "realtime",
        hardwareAcceleration,
      };
      try {
        const support = await VideoEncoder.isConfigSupported(config);
        if (support.supported) {
          const finalConfig = support.config || config;
          const works = await probeVideoEncoder(finalConfig);
          if (works) {
            const result = {
              encoderConfig: finalConfig,
              muxerCodec: candidate.muxer,
            };
            videoConfigCache.set(cacheKey, result);
            return result;
          }
        }
      } catch {
        // Probar siguiente candidato
      }
    }
  }
  return null;
}

async function selectSupportedAudioConfig({ format, sampleRate, numberOfChannels, bitrate }) {
  if (typeof AudioEncoder === "undefined") return null;

  const cacheKey = `${format}:${sampleRate}:${numberOfChannels}:${bitrate}`;
  if (audioConfigCache.has(cacheKey)) {
    return audioConfigCache.get(cacheKey);
  }

  const candidates = AUDIO_CODEC_CANDIDATES[format] || AUDIO_CODEC_CANDIDATES.webm;

  for (const candidate of candidates) {
    const config = {
      codec: candidate.webcodecs,
      sampleRate,
      numberOfChannels,
      bitrate,
    };
    try {
      const support = await AudioEncoder.isConfigSupported(config);
      if (support.supported) {
        const finalConfig = support.config || config;
        const works = await probeAudioEncoder(finalConfig);
        if (works) {
          const result = {
            encoderConfig: finalConfig,
            muxerCodec: candidate.muxer,
          };
          audioConfigCache.set(cacheKey, result);
          return result;
        }
      }
    } catch {
      // Probar siguiente candidato
    }
  }
  return null;
}

async function inspectAudioTrackFormat(audioTrack) {
  const settings = audioTrack.getSettings();
  let sampleRate = Number.isFinite(settings.sampleRate) ? settings.sampleRate : 0;
  let numberOfChannels = Number.isFinite(settings.channelCount) ? settings.channelCount : 0;

  if (sampleRate > 0 && numberOfChannels > 0) {
    return { sampleRate, numberOfChannels };
  }

  let peekReader = null;
  try {
    const processor = new MediaStreamTrackProcessor({ track: audioTrack });
    peekReader = processor.readable.getReader();
    const res = await Promise.race([
      peekReader.read(),
      new Promise((resolve) => setTimeout(() => resolve({ done: true, value: null }), 350)),
    ]);
    if (res?.value) {
      sampleRate = sampleRate || res.value.sampleRate || 48000;
      numberOfChannels = numberOfChannels || res.value.numberOfChannels || 2;
      res.value.close();
    }
  } catch {
    // Usar valores estándar si falla la inspección
  } finally {
    if (peekReader) {
      try {
        await peekReader.cancel();
      } catch {
        // Ignorar
      }
    }
  }

  return {
    sampleRate: sampleRate || 48000,
    numberOfChannels: numberOfChannels || 2,
  };
}

function createFrameNormalizer(targetWidth, targetHeight, frameDurationUs) {
  let canvas = null;
  let ctx = null;

  return function normalizeFrame(frame, timestampUs) {
    const duration =
      Number.isFinite(frame.duration) && frame.duration > 0 ? frame.duration : frameDurationUs;

    const sameSize =
      frame.displayWidth === targetWidth &&
      frame.displayHeight === targetHeight &&
      frame.codedWidth % 2 === 0 &&
      frame.codedHeight % 2 === 0;

    if (sameSize) {
      return new VideoFrame(frame, { timestamp: timestampUs, duration });
    }

    if (!canvas) {
      if (typeof OffscreenCanvas !== "undefined") {
        canvas = new OffscreenCanvas(targetWidth, targetHeight);
      } else {
        canvas = document.createElement("canvas");
        canvas.width = targetWidth;
        canvas.height = targetHeight;
      }
      ctx = canvas.getContext("2d", { alpha: false });
      if (ctx) {
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = "medium";
      }
    }

    ctx.fillStyle = "#000000";
    ctx.fillRect(0, 0, targetWidth, targetHeight);

    const sw = frame.displayWidth || targetWidth;
    const sh = frame.displayHeight || targetHeight;
    const scale = Math.min(targetWidth / sw, targetHeight / sh);
    const dw = Math.round(sw * scale);
    const dh = Math.round(sh * scale);
    const dx = Math.round((targetWidth - dw) / 2);
    const dy = Math.round((targetHeight - dh) / 2);

    ctx.drawImage(frame, dx, dy, dw, dh);
    return new VideoFrame(canvas, { timestamp: timestampUs, duration });
  };
}

async function createWebCodecsRecorder({ stream, quality, format, onError }) {
  const videoTrack = stream.getVideoTracks()[0];
  if (!videoTrack) {
    throw new Error("No hay pista de video para grabar.");
  }

  const audioTrack = stream.getAudioTracks()[0] || null;
  const trackSettings = videoTrack.getSettings();
  const targetSize = computeEvenDimensions(
    trackSettings.width || quality.width,
    trackSettings.height || quality.height,
    quality.width,
    quality.height
  );

  const fps = quality.fps || 30;
  const fallbackFrameDurationUs = Math.max(1, Math.round(1_000_000 / fps));

  const videoSelection = await selectSupportedVideoConfig({
    format,
    width: targetSize.width,
    height: targetSize.height,
    bitrate: quality.videoBitsPerSecond || 5_000_000,
    fps,
  });

  if (!videoSelection) {
    throw new Error("WebCodecs no soporta el códec de video solicitado.");
  }

  let audioSelection = null;
  if (audioTrack && typeof AudioEncoder !== "undefined") {
    const audioFormat = await inspectAudioTrackFormat(audioTrack);
    audioSelection = await selectSupportedAudioConfig({
      format,
      sampleRate: audioFormat.sampleRate,
      numberOfChannels: audioFormat.numberOfChannels,
      bitrate: quality.audioBitsPerSecond || 160_000,
    });
  }

  const isMp4 = format === "mp4";
  const MuxerModule = isMp4 ? Mp4Muxer : WebmMuxer;
  const target = new MuxerModule.ArrayBufferTarget();

  // Omitir frameRate en video mantiene el timescale VFR (57600) en mp4-muxer
  // y evita redondeos gruesos cuando el navegador reduce FPS en segundo plano.
  const muxerOptions = {
    target,
    video: {
      codec: videoSelection.muxerCodec,
      width: targetSize.width,
      height: targetSize.height,
    },
    firstTimestampBehavior: isMp4 ? "cross-track-offset" : "permissive",
  };

  if (audioSelection) {
    muxerOptions.audio = {
      codec: audioSelection.muxerCodec,
      numberOfChannels: audioSelection.encoderConfig.numberOfChannels,
      sampleRate: audioSelection.encoderConfig.sampleRate,
    };
  }

  if (isMp4) {
    muxerOptions.fastStart = "in-memory";
  }

  const muxer = new MuxerModule.Muxer(muxerOptions);

  let recordingState = "inactive";
  let fatalError = null;
  let pauseStartMs = 0;
  let pausedTotalUs = 0;
  let encodedVideoFrames = 0;
  let startNowMs = 0;
  let hasFirstVideoFrame = false;
  let firstVideoTsUs = null;
  let firstAudioHandled = false;

  const videoAligner = createTimestampAligner(fallbackFrameDurationUs);
  const audioAligner = createTimestampAligner(20_000);

  let audioScratchBuffer = new Uint8Array(8192);
  const getAudioScratch = (size) => {
    if (audioScratchBuffer.byteLength < size) {
      audioScratchBuffer = new Uint8Array(size);
    }
    return audioScratchBuffer.subarray(0, size);
  };

  let videoEncoder = null;
  let audioEncoder = null;
  let videoReader = null;
  let audioReader = null;
  let videoLoopPromise = null;
  let audioLoopPromise = null;

  const releaseCodecResources = () => {
    if (videoReader) {
      videoReader.cancel().catch(() => {});
    }
    if (audioReader) {
      audioReader.cancel().catch(() => {});
    }
    if (videoEncoder && videoEncoder.state !== "closed") {
      try {
        videoEncoder.close();
      } catch {
        // Ignorar
      }
    }
    if (audioEncoder && audioEncoder.state !== "closed") {
      try {
        audioEncoder.close();
      } catch {
        // Ignorar
      }
    }
  };

  const fail = (err) => {
    if (fatalError) return;
    fatalError = err instanceof Error ? err : new Error(String(err || "Error de codificación"));
    recordingState = "inactive";
    releaseCodecResources();
    onError?.(fatalError);
  };

  const addVideoChunkSafe = (chunk, meta) => {
    if (isMp4 && (!Number.isFinite(chunk.duration) || chunk.duration < 0)) {
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      muxer.addVideoChunkRaw(
        data,
        chunk.type,
        chunk.timestamp,
        fallbackFrameDurationUs,
        meta
      );
      return;
    }
    muxer.addVideoChunk(chunk, meta);
  };

  const fallbackAudioDurationUs = audioSelection
    ? audioSelection.muxerCodec === "aac"
      ? Math.round((1024 / (audioSelection.encoderConfig.sampleRate || 48000)) * 1_000_000)
      : 20_000
    : 20_000;

  const addAudioChunkSafe = (chunk, meta) => {
    if (isMp4 && (!Number.isFinite(chunk.duration) || chunk.duration < 0)) {
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      muxer.addAudioChunkRaw(
        data,
        chunk.type,
        chunk.timestamp,
        fallbackAudioDurationUs,
        meta
      );
      return;
    }
    muxer.addAudioChunk(chunk, meta);
  };

  try {
    videoEncoder = new VideoEncoder({
      output: (chunk, meta) => {
        try {
          addVideoChunkSafe(chunk, meta);
        } catch (err) {
          fail(err);
        }
      },
      error: (err) => fail(err),
    });
    videoEncoder.configure(videoSelection.encoderConfig);

    if (audioSelection) {
      audioEncoder = new AudioEncoder({
        output: (chunk, meta) => {
          try {
            addAudioChunkSafe(chunk, meta);
          } catch (err) {
            fail(err);
          }
        },
        error: (err) => fail(err),
      });
      audioEncoder.configure(audioSelection.encoderConfig);
    }
  } catch (err) {
    releaseCodecResources();
    throw err;
  }

  const normalizeFrame = createFrameNormalizer(
    targetSize.width,
    targetSize.height,
    fallbackFrameDurationUs
  );

  const padLeadingAudioSilence = (fromUs, untilUs) => {
    if (!audioEncoder || !audioSelection || audioEncoder.state !== "configured") return;
    const gapUs = untilUs - fromUs;
    if (gapUs <= 40_000) return;

    const sampleRate = audioSelection.encoderConfig.sampleRate || 48000;
    const channels = audioSelection.encoderConfig.numberOfChannels || 2;
    const padFrames = 1024;
    const padStepUs = Math.max(1, Math.round((padFrames / sampleRate) * 1_000_000));
    const cappedStartUs = Math.max(fromUs, untilUs - 5_000_000);
    const silence = new Float32Array(padFrames * channels);

    let padTs = cappedStartUs;
    let count = 0;
    while (padTs + padStepUs <= untilUs && count < 250) {
      let silentAudio = null;
      try {
        silentAudio = new AudioData({
          format: "f32-planar",
          sampleRate,
          numberOfFrames: padFrames,
          numberOfChannels: channels,
          timestamp: padTs,
          data: silence,
        });
        audioEncoder.encode(silentAudio);
      } catch {
        break;
      } finally {
        silentAudio?.close();
      }
      padTs += padStepUs;
      count += 1;
    }
  };

  const processVideoFrame = (rawFrame) => {
    if (recordingState !== "recording") {
      rawFrame.close();
      return;
    }

    if (videoEncoder.encodeQueueSize > 8 || videoEncoder.state !== "configured") {
      rawFrame.close();
      return;
    }

    const ts = videoAligner.next(rawFrame.timestamp, {
      nowMs: performance.now(),
      pausedTotalUs,
      stepUs: fallbackFrameDurationUs,
    });

    if (!hasFirstVideoFrame) {
      hasFirstVideoFrame = true;
      firstVideoTsUs = ts;
    }

    const readyFrame = normalizeFrame(rawFrame, ts);
    rawFrame.close();

    const keyFrame = encodedVideoFrames % Math.max(1, fps * 2) === 0;
    encodedVideoFrames += 1;

    try {
      videoEncoder.encode(readyFrame, { keyFrame });
    } finally {
      readyFrame.close();
    }
  };

  const processAudioData = (audioData) => {
    if (!audioEncoder || recordingState !== "recording" || audioEncoder.state !== "configured") {
      audioData.close();
      return;
    }

    const nowMs = performance.now();
    const wallNowUs = Math.max(0, Math.round((nowMs - startNowMs) * 1000) - pausedTotalUs);

    // Esperar brevemente el primer frame de video para que ambas pistas arranquen juntas en t=0
    if (!hasFirstVideoFrame && wallNowUs < 800_000) {
      audioData.close();
      return;
    }

    const durationUs = Math.max(
      1,
      Math.round((audioData.numberOfFrames / (audioData.sampleRate || 48000)) * 1_000_000)
    );
    const ts = audioAligner.next(audioData.timestamp, {
      nowMs,
      pausedTotalUs,
      stepUs: durationUs,
    });

    if (!firstAudioHandled) {
      firstAudioHandled = true;
      if (isMp4 && firstVideoTsUs !== null && ts > firstVideoTsUs) {
        padLeadingAudioSilence(firstVideoTsUs, ts);
      }
    }

    try {
      if (audioData.format?.endsWith("-planar")) {
        let totalBytes = 0;
        for (let ch = 0; ch < audioData.numberOfChannels; ch++) {
          totalBytes += audioData.allocationSize({ planeIndex: ch });
        }
        const rawBytes = getAudioScratch(totalBytes);
        let offset = 0;
        for (let ch = 0; ch < audioData.numberOfChannels; ch++) {
          const planeSize = audioData.allocationSize({ planeIndex: ch });
          audioData.copyTo(rawBytes.subarray(offset, offset + planeSize), { planeIndex: ch });
          offset += planeSize;
        }
        const adjusted = new AudioData({
          format: audioData.format,
          sampleRate: audioData.sampleRate,
          numberOfFrames: audioData.numberOfFrames,
          numberOfChannels: audioData.numberOfChannels,
          timestamp: ts,
          data: rawBytes,
        });
        audioEncoder.encode(adjusted);
        adjusted.close();
      } else {
        const bufSize = audioData.allocationSize({ planeIndex: 0 });
        const rawBytes = getAudioScratch(bufSize);
        audioData.copyTo(rawBytes, { planeIndex: 0 });
        const adjusted = new AudioData({
          format: audioData.format,
          sampleRate: audioData.sampleRate,
          numberOfFrames: audioData.numberOfFrames,
          numberOfChannels: audioData.numberOfChannels,
          timestamp: ts,
          data: rawBytes,
        });
        audioEncoder.encode(adjusted);
        adjusted.close();
      }
    } catch {
      try {
        audioEncoder.encode(audioData);
      } catch (err) {
        fail(err);
      }
    } finally {
      audioData.close();
    }
  };

  const runVideoLoop = async () => {
    try {
      while (recordingState !== "inactive") {
        const { value, done } = await videoReader.read();
        if (done || !value) break;
        processVideoFrame(value);
      }
    } catch (err) {
      if (recordingState !== "inactive") fail(err);
    }
  };

  const runAudioLoop = async () => {
    if (!audioReader) return;
    try {
      while (recordingState !== "inactive") {
        const { value, done } = await audioReader.read();
        if (done || !value) break;
        processAudioData(value);
      }
    } catch (err) {
      if (recordingState !== "inactive") fail(err);
    }
  };

  const mimeType = isMp4 ? "video/mp4" : "video/webm";

  return {
    engine: "webcodecs",
    format,
    mimeType,
    get state() {
      return recordingState;
    },
    start() {
      startNowMs = performance.now();
      videoAligner.start(startNowMs);
      audioAligner.start(startNowMs);
      recordingState = "recording";

      const videoProcessor = new MediaStreamTrackProcessor({ track: videoTrack });
      videoReader = videoProcessor.readable.getReader();
      videoLoopPromise = runVideoLoop();

      if (audioTrack && audioEncoder) {
        const audioProcessor = new MediaStreamTrackProcessor({ track: audioTrack });
        audioReader = audioProcessor.readable.getReader();
        audioLoopPromise = runAudioLoop();
      }
    },
    pause() {
      if (recordingState !== "recording") return;
      recordingState = "paused";
      pauseStartMs = performance.now();
    },
    resume() {
      if (recordingState !== "paused") return;
      pausedTotalUs += Math.max(0, Math.round((performance.now() - pauseStartMs) * 1000));
      recordingState = "recording";
    },
    async stop() {
      if (recordingState === "inactive" && !videoLoopPromise) {
        releaseCodecResources();
        return null;
      }
      if (recordingState === "paused") {
        pausedTotalUs += Math.max(0, Math.round((performance.now() - pauseStartMs) * 1000));
      }
      recordingState = "inactive";

      if (videoReader) {
        try {
          await videoReader.cancel();
        } catch {
          // Ignorar
        }
      }
      if (audioReader) {
        try {
          await audioReader.cancel();
        } catch {
          // Ignorar
        }
      }

      await Promise.allSettled([videoLoopPromise, audioLoopPromise]);

      if (!fatalError && videoEncoder.state === "configured") {
        try {
          await videoEncoder.flush();
        } catch (err) {
          fail(err);
        }
      }
      if (videoEncoder.state !== "closed") {
        try {
          videoEncoder.close();
        } catch {
          // Ignorar
        }
      }

      if (audioEncoder) {
        if (!fatalError && audioEncoder.state === "configured") {
          try {
            await audioEncoder.flush();
          } catch (err) {
            fail(err);
          }
        }
        if (audioEncoder.state !== "closed") {
          try {
            audioEncoder.close();
          } catch {
            // Ignorar
          }
        }
      }

      if (fatalError) {
        throw fatalError;
      }

      muxer.finalize();

      const blob = new Blob([target.buffer], { type: mimeType });
      return {
        blob,
        mimeType,
        format,
        engine: "webcodecs",
        size: blob.size,
      };
    },
  };
}

function createMediaRecorderFallback({ stream, quality, format, onError }) {
  const picked = pickMediaRecorderMimeType(format);
  const options = {};
  if (picked.mimeType) options.mimeType = picked.mimeType;
  if (quality?.videoBitsPerSecond) options.videoBitsPerSecond = quality.videoBitsPerSecond;
  if (quality?.audioBitsPerSecond) options.audioBitsPerSecond = quality.audioBitsPerSecond;

  let recorder;
  try {
    recorder = new MediaRecorder(stream, options);
  } catch (error) {
    if (options.mimeType) {
      delete options.mimeType;
      recorder = new MediaRecorder(stream, options);
    } else {
      throw error;
    }
  }

  const actualMime = recorder.mimeType || picked.mimeType || `video/${picked.format}`;
  const actualFormat = actualMime.includes("mp4") ? "mp4" : "webm";
  const chunks = [];
  let startMs = 0;
  let pauseStartMs = 0;
  let pausedTotalMs = 0;

  recorder.ondataavailable = (event) => {
    if (event.data && event.data.size > 0) {
      chunks.push(event.data);
    }
  };

  recorder.onerror = (event) => {
    const err = event?.error || new Error("Ocurrió un error en MediaRecorder.");
    onError?.(err);
  };

  return {
    engine: "mediarecorder",
    format: actualFormat,
    mimeType: actualMime,
    get state() {
      return recorder.state;
    },
    start() {
      startMs = performance.now();
      pauseStartMs = 0;
      pausedTotalMs = 0;
      recorder.start(500);
    },
    pause() {
      if (recorder.state === "recording") {
        pauseStartMs = performance.now();
        recorder.pause();
      }
    },
    resume() {
      if (recorder.state === "paused") {
        if (pauseStartMs > 0) {
          pausedTotalMs += Math.max(0, performance.now() - pauseStartMs);
          pauseStartMs = 0;
        }
        recorder.resume();
      }
    },
    stop() {
      return new Promise((resolve) => {
        if (recorder.state === "inactive") {
          resolve(null);
          return;
        }
        const stopRefMs = pauseStartMs > 0 ? pauseStartMs : performance.now();
        const durationMs = startMs > 0 ? Math.max(0, Math.round(stopRefMs - startMs - pausedTotalMs)) : 0;
        recorder.onstop = async () => {
          let blob = new Blob(chunks, { type: actualMime });
          if (actualFormat === "webm" && durationMs > 0) {
            blob = await fixWebmDuration(blob, durationMs);
          }
          resolve({
            blob,
            mimeType: actualMime,
            format: actualFormat,
            engine: "mediarecorder",
            size: blob.size,
          });
        };
        recorder.stop();
      });
    },
  };
}

/**
 * Crea un grabador unificado priorizando WebCodecs + mp4-muxer/webm-muxer
 * con fallback transparente a MediaRecorder si el navegador no soporta WebCodecs.
 */
export async function createRecorder(stream, quality, { format = "mp4", onError = null } = {}) {
  if (isWebCodecsSupported()) {
    try {
      return await createWebCodecsRecorder({
        stream,
        quality,
        format,
        onError,
      });
    } catch (webcodecsError) {
      console.warn("WebCodecs falló en la configuración, usando MediaRecorder:", webcodecsError);
    }
  }

  return createMediaRecorderFallback({
    stream,
    quality,
    format,
    onError,
  });
}
