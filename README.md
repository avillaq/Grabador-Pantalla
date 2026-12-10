<div align="center">
  <img src="assets/favicon.svg" width="84" alt="Grabador Estudio logo">

  # Grabador Estudio
  *Grabador web de pantalla, cámara y audio en MP4 y WebM directo en tu navegador*

  [![Demo](https://img.shields.io/badge/demo-grabador--pantalla.vercel.app-aff33e?style=flat-square&labelColor=0f172a)](https://grabador-pantalla.vercel.app/)
  [![License](https://img.shields.io/badge/License-MIT-blue?style=flat-square&labelColor=0f172a)](LICENSE)

</div>

Grabador Estudio captura pantalla, ventana o pestaña junto con cámara web, audio del sistema y micrófono sin depender de servidores externos ni extensiones. Todo el procesamiento se ejecuta localmente en el navegador.

## Características

- **Flujo de estudio en dos pasos:** selecciona la pantalla para ajustar el encuadre y el audio antes de grabar, con cuenta regresiva cancelable (3-2-1), conservando la fuente lista al detener para encadenar tomas.
- **6 modos de captura:** solo pantalla, pantalla + micrófono, pantalla + cámara, pantalla + cámara + micrófono, cámara + micrófono y solo cámara.
- **Diseño de cámara en vivo:** 4 esquinas, modo libre arrastrable sobre la vista previa y vista lateral lado a lado, con formas 16:9, cuadrada, circular y original, 3 tamaños y espejo horizontal.
- **Audio mezclado y vúmetro en tiempo real:** combina audio del sistema y micrófono mediante un compresor anti-clipping, con silencio en vivo y medidor de nivel en `AudioWorklet`.
- **Controles adaptativos y tema claro/oscuro:** botones contextuales según el estado de grabación y preferencias persistentes en `localStorage`.

## Calidades de exportación

Soporta exportación en **MP4** (H.264 / VP9 + AAC / Opus) y **WebM** (VP9 / VP8 + Opus):

| Perfil | Resolución | FPS | Bitrate de video | Bitrate de audio |
| :--- | :--- | :--- | :--- | :--- |
| Baja | 1280 × 720 | 24 fps | 3 Mbps | 128 kbps |
| Media | 1920 × 1080 | 30 fps | 7.5 Mbps | 160 kbps |
| Alta fluida | 1920 × 1080 | 60 fps | 12 Mbps | 192 kbps |
| Muy alta (2K) | 2560 × 1440 | 30 fps | 14 Mbps | 192 kbps |
| Ultra (4K) | 3840 × 2160 | 30 fps | 22 Mbps | 192 kbps |

> [!TIP]
> Cuando la cámara acompaña a la pantalla, su captura se limita automáticamente a `720p @ 30 fps` para evitar sobrecarga al componer escenas en 2K o 4K; en modos de solo cámara alcanza hasta `1080p`.

## Arquitectura

La aplicación usa módulos ES nativos sin bundler ni paso de compilación:

- **Pipeline dual de grabación:** prioriza `WebCodecs` (`VideoEncoder`, `AudioEncoder` y `MediaStreamTrackProcessor`) con `mp4-muxer` y `webm-muxer` locales en `vendor/`, alineando timestamps entre pistas y descontando pausas. Si el navegador no soporta WebCodecs, usa `MediaRecorder` como respaldo y corrige la duración en archivos WebM.
- **Composición sin throttling en segundo plano:** la mezcla en `<canvas>` usa un Web Worker dedicado como reloj para evitar la caída de FPS de `requestAnimationFrame` al cambiar de pestaña.
- **Wake Lock automático:** solicita `Screen Wake Lock` durante la grabación activa y lo libera al pausar o detener.

## Desarrollo local

Requiere Node.js (v20+) y un navegador moderno con soporte de `getDisplayMedia`.

```bash
# Iniciar servidor estático local en http://localhost:4173
npm run dev

# Ejecutar pruebas unitarias
npm test
```

> [!IMPORTANT]
> Las APIs de captura (`getDisplayMedia`, `getUserMedia`), `WebCodecs` y `AudioWorklet` requieren un contexto seguro (`https://` o `http://localhost`).
