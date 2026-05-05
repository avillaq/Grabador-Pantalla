async function getDisplayStream({ width, height, fps, withAudio }) {
  return navigator.mediaDevices.getDisplayMedia({
    video: {
      cursor: "always",
      width: { ideal: width },
      height: { ideal: height },
      frameRate: { ideal: fps },
    },
    audio: !!withAudio,
  });
}

async function getCameraStream({ deviceId, width, height, fps }) {
  return navigator.mediaDevices.getUserMedia({
    video: {
      deviceId: deviceId ? { exact: deviceId } : undefined,
      width: { ideal: width },
      height: { ideal: height },
      frameRate: { ideal: fps },
    },
    audio: false,
  });
}

async function getMicStream({ deviceId }) {
  return navigator.mediaDevices.getUserMedia({
    audio: {
      deviceId: deviceId ? { exact: deviceId } : undefined,
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
    video: false,
  });
}

function stopStreamTracks(stream) {
  if (!stream) return;
  stream.getTracks().forEach((track) => track.stop());
}

function mixAudioTracks(...streams) {
  const audioTracks = streams
    .filter(Boolean)
    .flatMap((stream) => stream.getAudioTracks());

  if (!audioTracks.length) {
    return { track: null, context: null };
  }

  const context = new AudioContext();
  const destination = context.createMediaStreamDestination();

  audioTracks.forEach((track) => {
    const sourceStream = new MediaStream([track]);
    const sourceNode = context.createMediaStreamSource(sourceStream);
    sourceNode.connect(destination);
  });

  return { track: destination.stream.getAudioTracks()[0], context };
}

function waitForVideoReady(video) {
  return new Promise((resolve) => {
    if (video.readyState >= 2) {
      resolve();
      return;
    }
    video.onloadedmetadata = () => resolve();
  });
}

async function createCompositeStream({
  screenStream,
  cameraStream,
  width,
  height,
  fps,
  pipScale = 0.25,
  pipPosition = "bottom-right",
}) {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");

  const screenTrack = screenStream.getVideoTracks()[0];
  const settings = screenTrack.getSettings();
  canvas.width = settings.width || width || 1280;
  canvas.height = settings.height || height || 720;

  const screenVideo = document.createElement("video");
  screenVideo.srcObject = screenStream;
  screenVideo.muted = true;

  const cameraVideo = document.createElement("video");
  cameraVideo.srcObject = cameraStream;
  cameraVideo.muted = true;

  await Promise.all([
    screenVideo.play(),
    cameraVideo.play(),
    waitForVideoReady(screenVideo),
    waitForVideoReady(cameraVideo),
  ]);

  let rafId = 0;

  const drawFrame = () => {
    ctx.drawImage(screenVideo, 0, 0, canvas.width, canvas.height);

    if (cameraVideo.readyState >= 2) {
      const scale = Math.min(Math.max(pipScale, 0.15), 0.4);
      const pipWidth = Math.round(canvas.width * scale);
      const ratio = cameraVideo.videoHeight
        ? cameraVideo.videoWidth / cameraVideo.videoHeight
        : 16 / 9;
      const pipHeight = Math.round(pipWidth / ratio);
      const margin = Math.round(canvas.width * 0.02);
      let x = canvas.width - pipWidth - margin;
      let y = canvas.height - pipHeight - margin;

      if (pipPosition.includes("left")) {
        x = margin;
      }
      if (pipPosition.includes("top")) {
        y = margin;
      }

      ctx.save();
      ctx.shadowColor = "rgba(0, 0, 0, 0.3)";
      ctx.shadowBlur = 12;
      ctx.drawImage(cameraVideo, x, y, pipWidth, pipHeight);
      ctx.restore();
    }

    rafId = requestAnimationFrame(drawFrame);
  };

  drawFrame();

  const stream = canvas.captureStream(fps);

  const stop = () => {
    cancelAnimationFrame(rafId);
    screenVideo.pause();
    cameraVideo.pause();
    screenVideo.srcObject = null;
    cameraVideo.srcObject = null;
  };

  return { stream, stop };
}

export {
  getDisplayStream,
  getCameraStream,
  getMicStream,
  mixAudioTracks,
  createCompositeStream,
  stopStreamTracks,
};
