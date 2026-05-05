## Plan: Grabador web tipo OBS simple

Construir una version web-only con multiples fuentes (pantalla, camara, microfono) y controles basicos, usando WebRTC, MediaRecorder, Canvas y AudioContext para composicion y mezcla, manteniendo compatibilidad WebM VP8/VP9 y una UI clara.

**Steps**
1. Inventariar el flujo actual y definir el flujo de captura por fuente: `getDisplayMedia` para pantalla y `getUserMedia` para camara/microfono; decidir cuando crear composicion via `canvas.captureStream()` vs grabar stream directo. *depende de requisitos de combinacion*
2. Implementar selector de modo (pantalla solo, pantalla+microfono, pantalla+camara PIP, pantalla+camara+microfono, camara solo) y controles de calidad (fps, resolucion, bitrate). *bloquea pasos 3-6*
3. Captura de pantalla: constraints dinamicos segun calidad, habilitar audio del sistema cuando el navegador lo permita, y manejar `onended` del share para detener limpio.
4. Captura de camara/microfono: `getUserMedia` con seleccion de dispositivos; mantener streams separados para mezcla y overlay.
5. Composicion de video: si hay camara + pantalla, usar `canvas` y loop de render para PIP; grabar con `canvas.captureStream(fps)`.
6. Mezcla de audio: `AudioContext` para mezclar audio del sistema + microfono; enviar a `MediaStreamAudioDestinationNode` y adjuntar al stream final.
7. Grabacion: `MediaRecorder` WebM VP8/VP9, `pause/resume`, `dataavailable`, buffer de chunks, preview y boton guardar al detener.
8. UX/estado: timer, indicadores de fuente activa, mensajes de error/permiso, y limpieza de tracks/estado al detener.

**Relevant files**
- `c:/Proyecto vscode/Grabador-Pantalla/index.html` — Reestructurar UI, agregar selectores de modo/calidad, y reemplazar la logica de captura/mezcla/recording actual.

**Verification**
1. Probar todos los modos: pantalla solo, pantalla+microfono, pantalla+camara PIP, pantalla+camara+microfono, camara solo.
2. Validar pausa/reanudar, timer y preview con boton de guardar.
3. Verificar degradacion cuando no hay audio de sistema disponible (solo mic) y manejo de permisos denegados.
4. Confirmar limpieza de tracks y consistencia de la UI al detener.

**Decisions**
- Web-only, sin Electron.
- Formato preferido WebM (VP8/VP9) para compatibilidad.
- Descarga mediante preview + boton de guardar.
- Incluir controles de calidad y selector de camara/microfono.

**Further Considerations**
1. PIP: tamanio fijo vs configurable (recomiendo tamanio fijo con opcion de esquina).
2. Calidad: presets (baja/media/alta) vs controles avanzados (recomiendo presets para simplicidad).
3. Preview: reproductor local + boton guardar (recomendado).
