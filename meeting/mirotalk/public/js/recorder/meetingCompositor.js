/**
 * Compositor de video en canvas y mezclador de audio WebAudio para reuniones.
 * Soporta grilla fija determinista de cámaras o enfoque al hablante activo,
 * combinando presentaciones en pantalla completa junto a las cámaras.
 */

export function computeFitRect(sourceWidth, sourceHeight, targetRect, mode = 'contain') {
  const sw = Math.max(1, Number(sourceWidth) || targetRect.width || 1);
  const sh = Math.max(1, Number(sourceHeight) || targetRect.height || 1);
  const tw = Math.max(1, Number(targetRect.width) || 1);
  const th = Math.max(1, Number(targetRect.height) || 1);

  if (mode === 'cover') {
    const targetRatio = tw / th;
    const sourceRatio = sw / sh;
    let cropW = sw;
    let cropH = sh;
    let sx = 0;
    let sy = 0;

    if (sourceRatio > targetRatio) {
      cropW = sh * targetRatio;
      sx = (sw - cropW) / 2;
    } else if (sourceRatio < targetRatio) {
      cropH = sw / targetRatio;
      sy = (sh - cropH) / 2;
    }

    return {
      sx: Math.max(0, sx),
      sy: Math.max(0, sy),
      sWidth: Math.max(1, cropW),
      sHeight: Math.max(1, cropH),
      dx: targetRect.x,
      dy: targetRect.y,
      dWidth: tw,
      dHeight: th,
    };
  }

  const scale = Math.min(tw / sw, th / sh);
  const dWidth = Math.max(1, Math.round(sw * scale));
  const dHeight = Math.max(1, Math.round(sh * scale));
  const dx = Math.round(targetRect.x + (tw - dWidth) / 2);
  const dy = Math.round(targetRect.y + (th - dHeight) / 2);

  return {
    sx: 0,
    sy: 0,
    sWidth: sw,
    sHeight: sh,
    dx,
    dy,
    dWidth,
    dHeight,
  };
}

export function computeGridDimensions(count, areaWidth, areaHeight, gap = 12, targetAspect = 16 / 9) {
  const safeCount = Math.max(0, Math.floor(count || 0));
  if (safeCount === 0) return { cols: 0, rows: 0, cellWidth: 0, cellHeight: 0 };
  if (safeCount === 1) {
    return {
      cols: 1,
      rows: 1,
      cellWidth: Math.max(1, Math.floor(areaWidth)),
      cellHeight: Math.max(1, Math.floor(areaHeight)),
    };
  }

  let best = null;
  for (let cols = 1; cols <= safeCount; cols++) {
    const rows = Math.ceil(safeCount / cols);
    const totalGapW = Math.max(0, cols - 1) * gap;
    const totalGapH = Math.max(0, rows - 1) * gap;
    const cellWidth = (areaWidth - totalGapW) / cols;
    const cellHeight = (areaHeight - totalGapH) / rows;
    if (cellWidth <= 20 || cellHeight <= 20) continue;

    // Área útil de un rectángulo 16:9 dentro de cada celda
    const fitW = Math.min(cellWidth, cellHeight * targetAspect);
    const fitH = fitW / targetAspect;
    const videoArea = fitW * fitH;

    // Penalización leve por celdas sobrantes para evitar grilla innecesariamente dispersa
    const emptySlots = cols * rows - safeCount;
    const score = videoArea * (1 - emptySlots * 0.03);

    if (!best || score > best.score) {
      best = {
        cols,
        rows,
        cellWidth: Math.floor(cellWidth),
        cellHeight: Math.floor(cellHeight),
        score,
      };
    }
  }

  if (!best) {
    const cols = Math.ceil(Math.sqrt(safeCount));
    const rows = Math.ceil(safeCount / cols);
    return {
      cols,
      rows,
      cellWidth: Math.max(1, Math.floor((areaWidth - Math.max(0, cols - 1) * gap) / cols)),
      cellHeight: Math.max(1, Math.floor((areaHeight - Math.max(0, rows - 1) * gap) / rows)),
    };
  }

  return {
    cols: best.cols,
    rows: best.rows,
    cellWidth: best.cellWidth,
    cellHeight: best.cellHeight,
  };
}

export function computeMeetingGridGeometry({ count, box, gap = 12, targetAspect = 16 / 9 }) {
  const safeCount = Math.max(0, Math.floor(count || 0));
  if (safeCount === 0 || !box || box.width <= 0 || box.height <= 0) {
    return [];
  }

  const { cols, rows, cellWidth, cellHeight } = computeGridDimensions(
    safeCount,
    box.width,
    box.height,
    gap,
    targetAspect
  );

  // Ajustar cada celda para mantener proporción cercana a targetAspect sin desperdiciar espacio excesivo
  const fitTileW = Math.max(1, Math.floor(Math.min(cellWidth, cellHeight * targetAspect)));
  const fitTileH = Math.max(1, Math.floor(Math.min(cellHeight, fitTileW / targetAspect)));

  const totalGridH = rows * fitTileH + Math.max(0, rows - 1) * gap;
  const startY = Math.round(box.y + Math.max(0, (box.height - totalGridH) / 2));

  const rects = [];
  for (let i = 0; i < safeCount; i++) {
    const row = Math.floor(i / cols);
    const col = i % cols;
    const itemsInRow = row === rows - 1 ? safeCount - row * cols : cols;
    const rowWidth = itemsInRow * fitTileW + Math.max(0, itemsInRow - 1) * gap;
    const rowStartX = Math.round(box.x + Math.max(0, (box.width - rowWidth) / 2));

    rects.push({
      index: i,
      x: Math.round(rowStartX + col * (fitTileW + gap)),
      y: Math.round(startY + row * (fitTileH + gap)),
      width: fitTileW,
      height: fitTileH,
    });
  }

  return rects;
}

export function computeMeetingLayout({
  canvasWidth,
  canvasHeight,
  screenCount = 0,
  cameraCount = 0,
  padding = 16,
  gap = 12,
  layoutMode = 'grid',
  activeSpeakerIndex = 0,
}) {
  const normalizedMode = layoutMode === 'speaker' ? 'speaker' : 'grid';
  const safeSpeakerIndex =
    cameraCount > 0
      ? Math.max(0, Math.min(cameraCount - 1, Math.floor(Number(activeSpeakerIndex) || 0)))
      : 0;

  const innerBox = {
    x: padding,
    y: padding,
    width: Math.max(2, canvasWidth - padding * 2),
    height: Math.max(2, canvasHeight - padding * 2),
  };

  if (screenCount <= 0) {
    if (normalizedMode === 'speaker' && cameraCount > 0) {
      return {
        mode: 'speaker-only',
        screens: [],
        cameras: [{ index: safeSpeakerIndex, ...innerBox }],
      };
    }

    return {
      mode: 'grid-only',
      screens: [],
      cameras: computeMeetingGridGeometry({
        count: cameraCount,
        box: innerBox,
        gap,
        targetAspect: 16 / 9,
      }),
    };
  }

  if (cameraCount <= 0) {
    return {
      mode: 'presentation-only',
      screens: computeMeetingGridGeometry({
        count: screenCount,
        box: innerBox,
        gap,
        targetAspect: 16 / 9,
      }),
      cameras: [],
    };
  }

  const sidebarRatio = normalizedMode === 'speaker' ? 0.22 : 0.24;
  const sidebarWidth = Math.max(175, Math.round(innerBox.width * sidebarRatio));
  const stageWidth = Math.max(240, innerBox.width - sidebarWidth - gap);

  const stageBox = {
    x: innerBox.x,
    y: innerBox.y,
    width: stageWidth,
    height: innerBox.height,
  };

  const cameraBox = {
    x: innerBox.x + stageWidth + gap,
    y: innerBox.y,
    width: innerBox.width - stageWidth - gap,
    height: innerBox.height,
  };

  const screens =
    screenCount === 1
      ? [{ index: 0, ...stageBox }]
      : computeMeetingGridGeometry({
          count: screenCount,
          box: stageBox,
          gap,
          targetAspect: 16 / 9,
        });

  if (normalizedMode === 'speaker') {
    const cameras = computeMeetingGridGeometry({
      count: 1,
      box: cameraBox,
      gap: Math.max(8, Math.round(gap * 0.85)),
      targetAspect: 16 / 9,
    }).map((rect) => ({ ...rect, index: safeSpeakerIndex }));

    return {
      mode: 'presentation-speaker',
      screens,
      cameras,
    };
  }

  const cameras = computeMeetingGridGeometry({
    count: cameraCount,
    box: cameraBox,
    gap: Math.max(8, Math.round(gap * 0.85)),
    targetAspect: 16 / 9,
  });

  return {
    mode: 'presentation-grid',
    screens,
    cameras,
  };
}

function drawRoundedRectPath(ctx, x, y, width, height, radius) {
  const r = Math.min(Math.max(0, radius), width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}

export function getCameraLabel(tile) {
  const name = String(tile?.name || '').trim();
  return name || 'Participante';
}

function getInitials(name) {
  const parts = String(name || 'Participante')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'P';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

function drawBadge(ctx, text, x, y, { muted = false, maxWidth = 260, fontSize = 14, compact = false } = {}) {
  const label = String(text || '').trim();
  if (!label && !muted) return;

  ctx.save();
  ctx.font = `600 ${fontSize}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
  const padX = compact ? 8 : 10;
  const padY = compact ? 4 : 6;
  const dotSpace = muted ? (compact ? 13 : 16) : 0;
  let shown = label;
  while (shown.length > 3 && ctx.measureText(shown).width + padX * 2 + dotSpace > maxWidth) {
    shown = `${shown.slice(0, -4)}...`;
  }
  const textWidth = ctx.measureText(shown).width;
  const pillW = Math.min(maxWidth, Math.ceil(textWidth + padX * 2 + dotSpace));
  const pillH = fontSize + padY * 2;
  const topY = y - pillH;

  drawRoundedRectPath(ctx, x, topY, pillW, pillH, 8);
  ctx.fillStyle = 'rgba(10, 14, 22, 0.78)';
  ctx.fill();

  let textX = x + padX;
  if (muted) {
    const cx = x + padX + 4;
    const cy = topY + pillH / 2;
    ctx.beginPath();
    ctx.arc(cx, cy, 4, 0, Math.PI * 2);
    ctx.fillStyle = '#ef4444';
    ctx.fill();
    textX += dotSpace;
  }

  ctx.fillStyle = '#f8fafc';
  ctx.textBaseline = 'middle';
  ctx.fillText(shown, textX, topY + pillH / 2);
  ctx.restore();
}

function isVideoDrawable(video) {
  return Boolean(
    video &&
      typeof video.readyState === 'number' &&
      video.readyState >= 2 &&
      video.videoWidth > 0 &&
      video.videoHeight > 0
  );
}

function drawScreenTile(ctx, screen, rect) {
  const radius = 12;
  ctx.save();
  drawRoundedRectPath(ctx, rect.x, rect.y, rect.width, rect.height, radius);
  ctx.fillStyle = '#000000';
  ctx.fill();
  ctx.clip();

  if (isVideoDrawable(screen.video)) {
    const fit = computeFitRect(screen.video.videoWidth, screen.video.videoHeight, rect, 'contain');
    ctx.drawImage(
      screen.video,
      fit.sx,
      fit.sy,
      fit.sWidth,
      fit.sHeight,
      fit.dx,
      fit.dy,
      fit.dWidth,
      fit.dHeight
    );
  }

  ctx.restore();

  ctx.save();
  drawRoundedRectPath(ctx, rect.x, rect.y, rect.width, rect.height, radius);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.restore();

  const label = screen.label ? `Presentación · ${screen.label}` : 'Presentación';
  drawBadge(ctx, label, rect.x + 12, rect.y + rect.height - 12, {
    maxWidth: Math.max(120, rect.width - 24),
    fontSize: 15,
  });
}

function drawCameraTile(ctx, tile, rect) {
  const radius = Math.min(14, Math.max(8, Math.round(rect.width * 0.03)));
  ctx.save();
  drawRoundedRectPath(ctx, rect.x, rect.y, rect.width, rect.height, radius);
  ctx.fillStyle = '#111827';
  ctx.fill();
  ctx.clip();

  if (tile.cameraOn && isVideoDrawable(tile.video)) {
    const fit = computeFitRect(tile.video.videoWidth, tile.video.videoHeight, rect, 'cover');
    if (tile.mirror) {
      ctx.save();
      ctx.translate(rect.x + rect.width, rect.y);
      ctx.scale(-1, 1);
      ctx.drawImage(
        tile.video,
        fit.sx,
        fit.sy,
        fit.sWidth,
        fit.sHeight,
        0,
        0,
        fit.dWidth,
        fit.dHeight
      );
      ctx.restore();
    } else {
      ctx.drawImage(
        tile.video,
        fit.sx,
        fit.sy,
        fit.sWidth,
        fit.sHeight,
        fit.dx,
        fit.dy,
        fit.dWidth,
        fit.dHeight
      );
    }
  } else {
    ctx.fillStyle = '#141c2b';
    ctx.fillRect(rect.x, rect.y, rect.width, rect.height);

    const avatarRadius = Math.max(16, Math.min(54, Math.round(Math.min(rect.width, rect.height) * 0.21)));
    const cx = rect.x + rect.width / 2;
    const cy = rect.y + Math.round(rect.height * 0.43);

    const img = tile.avatarImg;
    const hasAvatar = Boolean(img && img.complete && img.naturalWidth > 0 && img.naturalHeight > 0);
    if (hasAvatar) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, avatarRadius, 0, Math.PI * 2);
      ctx.closePath();
      ctx.clip();
      ctx.drawImage(img, cx - avatarRadius, cy - avatarRadius, avatarRadius * 2, avatarRadius * 2);
      ctx.restore();
    } else {
      ctx.beginPath();
      ctx.arc(cx, cy, avatarRadius, 0, Math.PI * 2);
      ctx.fillStyle = tile.isLocal ? '#2563eb' : '#334155';
      ctx.fill();

      ctx.fillStyle = '#f8fafc';
      ctx.font = `700 ${Math.max(14, Math.round(avatarRadius * 0.72))}px system-ui, -apple-system, "Segoe UI", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(getInitials(tile.name), cx, cy + 1);
    }
  }

  ctx.restore();

  ctx.save();
  drawRoundedRectPath(ctx, rect.x, rect.y, rect.width, rect.height, radius);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.restore();

  const isCompact = rect.width <= 390;
  const fontSize = rect.width < 240 ? 11 : isCompact ? 12 : 14;
  const badgeInset = isCompact ? 8 : 10;
  const label = getCameraLabel(tile);
  drawBadge(ctx, label, rect.x + badgeInset, rect.y + rect.height - badgeInset, {
    muted: Boolean(tile.muted),
    maxWidth: Math.max(80, rect.width - badgeInset * 2),
    fontSize,
    compact: isCompact,
  });
}

export function createMeetingCompositor({
  width = 1920,
  height = 1080,
  fps = 30,
  layoutMode = 'grid',
  getSnapshot,
  onError = null,
}) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;

  const ctx = canvas.getContext('2d', { alpha: false });
  if (ctx) {
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'medium';
  }

  let activeLayoutMode = layoutMode === 'speaker' ? 'speaker' : 'grid';
  let running = false;
  let paused = false;
  let stream = null;
  let timerWorker = null;
  let fallbackTimerId = null;

  const renderFrame = () => {
    if (!ctx) return;

    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, width, height);

    let snapshot = { screens: [], cameras: [] };
    try {
      snapshot = (typeof getSnapshot === 'function' && getSnapshot()) || snapshot;
    } catch (err) {
      onError?.(err);
    }

    const screens = Array.isArray(snapshot.screens) ? snapshot.screens : [];
    const cameras = Array.isArray(snapshot.cameras) ? snapshot.cameras : [];

    if (screens.length === 0 && cameras.length === 0) {
      ctx.save();
      ctx.fillStyle = '#94a3b8';
      ctx.font = '600 26px system-ui, -apple-system, "Segoe UI", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('Reunión en curso · Esperando video...', width / 2, height / 2);
      ctx.restore();
      return;
    }

    const effectiveLayoutMode =
      snapshot.layoutMode === 'speaker' || snapshot.layoutMode === 'grid'
        ? snapshot.layoutMode
        : activeLayoutMode;
    const activeSpeakerIndex = Number.isInteger(snapshot.activeSpeakerIndex)
      ? snapshot.activeSpeakerIndex
      : 0;

    const layout = computeMeetingLayout({
      canvasWidth: width,
      canvasHeight: height,
      screenCount: screens.length,
      cameraCount: cameras.length,
      padding: 16,
      gap: 12,
      layoutMode: effectiveLayoutMode,
      activeSpeakerIndex,
    });

    layout.screens.forEach((rect, idx) => {
      const screenIndex = typeof rect.index === 'number' ? rect.index : idx;
      const screen = screens[screenIndex];
      if (screen) drawScreenTile(ctx, screen, rect);
    });

    layout.cameras.forEach((rect, idx) => {
      const camIndex = typeof rect.index === 'number' ? rect.index : idx;
      const cam = cameras[camIndex];
      if (cam) drawCameraTile(ctx, cam, rect);
    });
  };

  const startLoop = () => {
    stopLoop();
    try {
      timerWorker = new Worker(new URL('./timer.worker.js', import.meta.url));
      timerWorker.onmessage = () => {
        if (running && !paused) renderFrame();
      };
      timerWorker.onerror = () => {
        stopLoop();
        fallbackTimerId = setInterval(() => {
          if (running && !paused) renderFrame();
        }, Math.max(16, Math.round(1000 / fps)));
      };
      timerWorker.postMessage({ type: 'start', fps });
    } catch {
      fallbackTimerId = setInterval(() => {
        if (running && !paused) renderFrame();
      }, Math.max(16, Math.round(1000 / fps)));
    }
  };

  const stopLoop = () => {
    if (timerWorker) {
      try {
        timerWorker.postMessage({ type: 'stop' });
        timerWorker.terminate();
      } catch {
        // Ignorar
      }
      timerWorker = null;
    }
    if (fallbackTimerId !== null) {
      clearInterval(fallbackTimerId);
      fallbackTimerId = null;
    }
  };

  return {
    start() {
      running = true;
      paused = false;
      renderFrame();
      if (!stream) {
        stream = canvas.captureStream(fps);
      }
      startLoop();
      return stream;
    },
    pause() {
      paused = true;
    },
    resume() {
      paused = false;
      if (running) renderFrame();
    },
    setLayoutMode(nextMode) {
      activeLayoutMode = nextMode === 'speaker' ? 'speaker' : 'grid';
      if (running && !paused) renderFrame();
    },
    getLayoutMode() {
      return activeLayoutMode;
    },
    stop() {
      running = false;
      paused = false;
      stopLoop();
      if (stream) {
        stream.getTracks().forEach((track) => {
          try {
            track.stop();
          } catch {
            // Ignorar
          }
        });
        stream = null;
      }
    },
    getStream() {
      return stream;
    },
    isRunning() {
      return running;
    },
    renderOnce: renderFrame,
  };
}

export function createMeetingAudioMixer() {
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) {
    return null;
  }

  let audioCtx;
  try {
    audioCtx = new AudioCtx({ latencyHint: 'playback' });
  } catch {
    audioCtx = new AudioCtx();
  }

  const compressor = audioCtx.createDynamicsCompressor();
  compressor.threshold.value = -6;
  compressor.knee.value = 12;
  compressor.ratio.value = 4;
  compressor.attack.value = 0.003;
  compressor.release.value = 0.12;

  const masterGain = audioCtx.createGain();
  masterGain.gain.value = 1.0;

  const destination = audioCtx.createMediaStreamDestination();
  if ('channelCount' in destination) {
    destination.channelCount = 2;
    destination.channelCountMode = 'explicit';
  }
  compressor.connect(masterGain);
  masterGain.connect(destination);

  const attached = new Map();

  const detachTrack = (trackId) => {
    const entry = attached.get(trackId);
    if (!entry) return;
    try {
      entry.source.disconnect();
    } catch {
      // Ignorar
    }
    attached.delete(trackId);
  };

  return {
    async ensureResumed() {
      if (audioCtx.state === 'suspended') {
        try {
          await audioCtx.resume();
        } catch {
          // Ignorar
        }
      }
    },
    syncTracks(tracks) {
      const liveById = new Map();
      (Array.isArray(tracks) ? tracks : []).forEach((track) => {
        if (track && track.kind === 'audio' && track.readyState === 'live' && track.id) {
          liveById.set(track.id, track);
        }
      });

      for (const existingId of Array.from(attached.keys())) {
        const entry = attached.get(existingId);
        if (!liveById.has(existingId) || !entry || entry.track.readyState !== 'live') {
          detachTrack(existingId);
        }
      }

      for (const [trackId, track] of liveById.entries()) {
        if (attached.has(trackId)) continue;
        try {
          const singleStream = new MediaStream([track]);
          const source = audioCtx.createMediaStreamSource(singleStream);
          source.connect(compressor);
          attached.set(trackId, { track, source, singleStream });
          track.addEventListener?.('ended', () => detachTrack(trackId), { once: true });
        } catch {
          // Ignorar pistas inválidas o cerradas durante la transición
        }
      }
    },
    getStream() {
      return destination.stream;
    },
    getActiveTrackCount() {
      return attached.size;
    },
    close() {
      for (const trackId of Array.from(attached.keys())) {
        detachTrack(trackId);
      }
      try {
        compressor.disconnect();
        masterGain.disconnect();
      } catch {
        // Ignorar
      }
      if (audioCtx.state !== 'closed') {
        audioCtx.close().catch(() => {});
      }
    },
  };
}
