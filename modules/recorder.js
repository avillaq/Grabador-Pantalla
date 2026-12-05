import * as Mp4Muxer from "../vendor/mp4-muxer.mjs";
import * as WebmMuxer from "../vendor/webm-muxer.mjs";
import { computeEvenDimensions } from "./utils.js";

const VIDEO_CODEC_CANDIDATES = {
  mp4: [
    { webcodecs: "avc1.4d002a", muxer: "avc" },
    { webcodecs: "avc1.42002a", muxer: "avc" },
    { webcodecs: "avc1.64002a", muxer: "avc" },
    { webcodecs: "avc1.640032", muxer: "avc" },
    { webcodecs: "avc1.42001f", muxer: "avc" },
    { webcodecs: "vp09.00.31.08", muxer: "vp9" },
  ],
  webm: [
    { webcodecs: "vp09.00.31.08", muxer: "V_VP9" },
    { webcodecs: "vp8", muxer: "V_VP8" },
  ],
};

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

  const candidates = VIDEO_CODEC_CANDIDATES[format] || VIDEO_CODEC_CANDIDATES.webm;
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
    }

    ctx.fillStyle = "#0b1120";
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

  let audioReader = null;
  let pendingFirstAudioRead = null;
  let firstAudioData = null;
  let audioSelection = null;

  if (audioTrack && typeof AudioEncoder !== "undefined") {
    const audioProcessor = new MediaStreamTrackProcessor({ track: audioTrack });
    audioReader = audioProcessor.readable.getReader();

    pendingFirstAudioRead = audioReader.read();
    const firstReadResult = await Promise.race([
      pendingFirstAudioRead.then((res) => ({ resolved: true, res })),
      new Promise((resolve) => setTimeout(() => resolve({ resolved: false }), 350)),
    ]);

    let sampleRate = 48000;
    let numberOfChannels = 2;

    if (firstReadResult.resolved) {
      pendingFirstAudioRead = null;
      const { done, value } = firstReadResult.res;
      if (!done && value) {
        firstAudioData = value;
        sampleRate = firstAudioData.sampleRate || 48000;
        numberOfChannels = firstAudioData.numberOfChannels || 2;
      }
    } else {
      const audioSettings = audioTrack.getSettings();
      sampleRate = audioSettings.sampleRate || 48000;
      numberOfChannels = audioSettings.channelCount || 2;
    }

    audioSelection = await selectSupportedAudioConfig({
      format,
      sampleRate,
      numberOfChannels,
      bitrate: quality.audioBitsPerSecond || 160_000,
    });

    if (!audioSelection) {
      if (firstAudioData) {
        firstAudioData.close();
        firstAudioData = null;
      }
      pendingFirstAudioRead = null;
      try {
        await audioReader.cancel();
      } catch {
        // Ignorar
      }
      audioReader = null;
    }
  }

  const isMp4 = format === "mp4";
  const MuxerModule = isMp4 ? Mp4Muxer : WebmMuxer;
  const target = new MuxerModule.ArrayBufferTarget();

  const muxerOptions = {
    target,
    video: {
      codec: videoSelection.muxerCodec,
      width: targetSize.width,
      height: targetSize.height,
      frameRate: fps,
    },
    firstTimestampBehavior: "offset",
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

  let videoBaseUs = null;
  let lastVideoTsUs = null;
  let encodedVideoFrames = 0;

  let audioBaseUs = null;
  let lastAudioTsUs = null;

  let audioScratchBuffer = new Uint8Array(8192);
  const getAudioScratch = (size) => {
    if (audioScratchBuffer.byteLength < size) {
      audioScratchBuffer = new Uint8Array(size);
    }
    return audioScratchBuffer.subarray(0, size);
  };

  const fail = (err) => {
    if (fatalError) return;
    fatalError = err instanceof Error ? err : new Error(String(err || "Error de codificación"));
    recordingState = "inactive";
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

  const videoEncoder = new VideoEncoder({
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

  let audioEncoder = null;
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

  const videoProcessor = new MediaStreamTrackProcessor({ track: videoTrack });
  const videoReader = videoProcessor.readable.getReader();
  const normalizeFrame = createFrameNormalizer(
    targetSize.width,
    targetSize.height,
    fallbackFrameDurationUs
  );

  let videoLoopPromise = null;
  let audioLoopPromise = null;

  const processVideoFrame = (rawFrame) => {
    if (recordingState !== "recording") {
      rawFrame.close();
      return;
    }

    if (videoEncoder.encodeQueueSize > 5 || videoEncoder.state !== "configured") {
      rawFrame.close();
      return;
    }

    const rawTs = Number.isFinite(rawFrame.timestamp) ? rawFrame.timestamp : 0;
    if (videoBaseUs === null) videoBaseUs = rawTs;
    let ts = Math.max(0, rawTs - videoBaseUs - pausedTotalUs);
    if (lastVideoTsUs !== null && ts <= lastVideoTsUs) {
      ts = lastVideoTsUs + fallbackFrameDurationUs;
    }
    lastVideoTsUs = ts;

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

    const rawTs = Number.isFinite(audioData.timestamp) ? audioData.timestamp : 0;
    if (audioBaseUs === null) audioBaseUs = rawTs;
    let ts = Math.max(0, rawTs - audioBaseUs - pausedTotalUs);
    if (lastAudioTsUs !== null && ts <= lastAudioTsUs) {
      const durationUs = Math.max(
        1,
        Math.round((audioData.numberOfFrames / (audioData.sampleRate || 48000)) * 1_000_000)
      );
      ts = lastAudioTsUs + durationUs;
    }
    lastAudioTsUs = ts;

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
      if (firstAudioData) {
        const initial = firstAudioData;
        firstAudioData = null;
        processAudioData(initial);
      } else if (pendingFirstAudioRead) {
        const first = await pendingFirstAudioRead;
        pendingFirstAudioRead = null;
        if (first && !first.done && first.value) {
          processAudioData(first.value);
        }
      }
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
      recordingState = "recording";
      videoLoopPromise = runVideoLoop();
      if (audioReader) {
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
        return null;
      }
      if (recordingState === "paused") {
        pausedTotalUs += Math.max(0, Math.round((performance.now() - pauseStartMs) * 1000));
      }
      recordingState = "inactive";

      try {
        await videoReader.cancel();
      } catch {
        // Ignorar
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
      recorder.start(500);
    },
    pause() {
      if (recorder.state === "recording") recorder.pause();
    },
    resume() {
      if (recorder.state === "paused") recorder.resume();
    },
    stop() {
      return new Promise((resolve) => {
        if (recorder.state === "inactive") {
          resolve(null);
          return;
        }
        recorder.onstop = () => {
          const blob = new Blob(chunks, { type: actualMime });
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
