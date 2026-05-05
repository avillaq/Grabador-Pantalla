const MIME_TYPES = [
  "video/webm;codecs=vp9,opus",
  "video/webm;codecs=vp8,opus",
  "video/webm",
];

function pickMimeType() {
  return MIME_TYPES.find((type) => MediaRecorder.isTypeSupported(type)) || "";
}

function createRecorder(stream, quality) {
  const options = {};
  const mimeType = pickMimeType();

  if (mimeType) {
    options.mimeType = mimeType;
  }
  if (quality?.videoBitsPerSecond) {
    options.videoBitsPerSecond = quality.videoBitsPerSecond;
  }
  if (quality?.audioBitsPerSecond) {
    options.audioBitsPerSecond = quality.audioBitsPerSecond;
  }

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

  return { recorder, mimeType: recorder.mimeType || mimeType };
}

export { createRecorder };
