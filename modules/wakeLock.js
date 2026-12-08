/**
 * Controlador de Screen Wake Lock para evitar que la pantalla/equipo se suspenda
 * durante grabaciones largas, con re-adquisición al volver a la pestaña.
 */
export function createWakeLockController({ isActive } = {}) {
  let sentinel = null;
  let requestPending = false;
  let releasePending = false;
  let generation = 0;
  let destroyed = false;

  const isSupported = () =>
    typeof navigator !== "undefined" && typeof navigator?.wakeLock?.request === "function";

  const shouldHold = () => {
    if (destroyed || !isSupported()) return false;
    if (typeof document !== "undefined" && document.visibilityState !== "visible") {
      return false;
    }
    return Boolean(typeof isActive === "function" ? isActive() : false);
  };

  async function request() {
    if (sentinel || requestPending || releasePending || !shouldHold()) return false;
    requestPending = true;
    const currentGen = generation;

    try {
      const acquired = await navigator.wakeLock.request("screen");
      sentinel = acquired;
      acquired.addEventListener?.("release", () => {
        if (sentinel === acquired) {
          sentinel = null;
        }
        if (shouldHold()) {
          sync();
        }
      });

      if (currentGen !== generation || !shouldHold() || acquired.released) {
        await release();
        return false;
      }
      return true;
    } catch {
      return false;
    } finally {
      requestPending = false;
      if (currentGen !== generation && shouldHold()) {
        sync();
      }
    }
  }

  async function release() {
    generation += 1;
    const activeSentinel = sentinel;
    if (releasePending || !activeSentinel) return;

    releasePending = true;
    try {
      await activeSentinel.release();
    } catch {
      // Ignorar si ya fue liberado por el navegador
    } finally {
      if (sentinel === activeSentinel) {
        sentinel = null;
      }
      releasePending = false;
      if (shouldHold()) {
        sync();
      }
    }
  }

  function sync() {
    return shouldHold() ? request() : release();
  }

  const onVisibilityChange = () => {
    sync();
  };

  const onPageHide = () => {
    release();
  };

  if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
    document.addEventListener("visibilitychange", onVisibilityChange);
  }
  if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
    window.addEventListener("pagehide", onPageHide);
  }

  function destroy() {
    destroyed = true;
    if (typeof document !== "undefined" && typeof document.removeEventListener === "function") {
      document.removeEventListener("visibilitychange", onVisibilityChange);
    }
    if (typeof window !== "undefined" && typeof window.removeEventListener === "function") {
      window.removeEventListener("pagehide", onPageHide);
    }
    return release();
  }

  return {
    isSupported,
    isHeld: () => Boolean(sentinel && !sentinel.released),
    sync,
    release,
    destroy,
  };
}
