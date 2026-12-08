import { createRecorder, isWebCodecsSupported } from './recorder.js';
import { createMeetingCompositor, createMeetingAudioMixer } from './meetingCompositor.js';

const QUALITY_PRESETS = {
  '1080p': {
    label: '1080p Full HD (30 fps)',
    width: 1920,
    height: 1080,
    fps: 30,
    videoBitsPerSecond: 8_000_000,
    audioBitsPerSecond: 160_000,
  },
  '720p': {
    label: '720p HD (30 fps)',
    width: 1280,
    height: 720,
    fps: 30,
    videoBitsPerSecond: 5_000_000,
    audioBitsPerSecond: 128_000,
  },
};

let activeSession = null;

function cleanupSession(session) {
  if (!session) return;
  try {
    session.compositor?.stop();
  } catch {
    // Ignorar
  }
  try {
    session.audioMixer?.close();
  } catch {
    // Ignorar
  }
  if (session.combinedStream) {
    session.combinedStream.getTracks().forEach((track) => {
      try {
        track.stop();
      } catch {
        // Ignorar
      }
    });
  }
}

export const MeetingRecorder = {
  presets: QUALITY_PRESETS,

  isSupported() {
    return typeof MediaRecorder !== 'undefined' || isWebCodecsSupported();
  },

  isActive() {
    return Boolean(activeSession && activeSession.recorder && activeSession.recorder.state !== 'inactive');
  },

  getState() {
    return activeSession?.recorder?.state || 'inactive';
  },

  getLayoutMode() {
    return activeSession?.layoutMode || 'grid';
  },

  setLayoutMode(layoutMode) {
    if (!activeSession) return false;
    const normalized = layoutMode === 'speaker' ? 'speaker' : 'grid';
    activeSession.layoutMode = normalized;
    activeSession.compositor?.setLayoutMode?.(normalized);
    return true;
  },

  async start({ qualityPreset = '1080p', layoutMode = 'grid', getSnapshot, getAudioTracks, onError = null } = {}) {
    if (activeSession) {
      throw new Error('Ya hay una grabación en curso.');
    }

    const quality = QUALITY_PRESETS[qualityPreset] || QUALITY_PRESETS['1080p'];
    const normalizedLayoutMode = layoutMode === 'speaker' ? 'speaker' : 'grid';

    const audioMixer = createMeetingAudioMixer();
    if (audioMixer) {
      await audioMixer.ensureResumed();
      const initialTracks = typeof getAudioTracks === 'function' ? getAudioTracks() : [];
      audioMixer.syncTracks(initialTracks);
    }

    const compositor = createMeetingCompositor({
      width: quality.width,
      height: quality.height,
      fps: quality.fps,
      layoutMode: normalizedLayoutMode,
      getSnapshot,
      onError,
    });

    const videoStream = compositor.start();
    const audioTracks = audioMixer ? audioMixer.getStream().getAudioTracks() : [];
    const combinedStream = new MediaStream([
      ...videoStream.getVideoTracks(),
      ...audioTracks,
    ]);

    let recorder = null;
    try {
      recorder = await createRecorder(combinedStream, quality, {
        format: 'mp4',
        onError: (err) => {
          onError?.(err);
        },
      });
    } catch (err) {
      compositor.stop();
      audioMixer?.close();
      combinedStream.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          // Ignorar
        }
      });
      throw err;
    }

    activeSession = {
      quality,
      layoutMode: normalizedLayoutMode,
      compositor,
      audioMixer,
      combinedStream,
      recorder,
      getAudioTracks,
    };

    recorder.start();

    return {
      engine: recorder.engine,
      format: recorder.format,
      mimeType: recorder.mimeType,
      quality: qualityPreset,
      layoutMode: normalizedLayoutMode,
    };
  },

  pause() {
    if (!activeSession) return false;
    activeSession.compositor.pause();
    activeSession.recorder.pause();
    return true;
  },

  resume() {
    if (!activeSession) return false;
    activeSession.compositor.resume();
    activeSession.recorder.resume();
    return true;
  },

  syncAudio(tracks) {
    if (!activeSession?.audioMixer) return;
    const nextTracks =
      Array.isArray(tracks)
        ? tracks
        : typeof activeSession.getAudioTracks === 'function'
          ? activeSession.getAudioTracks()
          : [];
    activeSession.audioMixer.syncTracks(nextTracks);
  },

  async stop() {
    const session = activeSession;
    if (!session) return null;
    activeSession = null;

    try {
      const result = await session.recorder.stop();
      return result;
    } finally {
      cleanupSession(session);
    }
  },
};

if (typeof window !== 'undefined') {
  window.MeetingRecorder = MeetingRecorder;
}
