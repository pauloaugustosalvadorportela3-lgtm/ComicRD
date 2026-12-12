// ==========================================
// GESTOS DO LEITOR
// Pinça e roda do mouse para zoom, arrastar quando ampliado,
// deslizar para virar página, toque nas bordas e toque duplo.
// ==========================================

const MIN_ZOOM = 1;
const MAX_ZOOM = 5;
const DOUBLE_TAP_ZOOM = 2.5;

const TAP_MAX_MOVE = 10;       // px
const TAP_MAX_TIME = 350;      // ms
const DOUBLE_TAP_GAP = 280;    // ms
const SWIPE_MIN_DISTANCE = 50; // px
const SWIPE_MAX_TIME = 700;    // ms

/**
 * getBase() devolve onde a imagem fica SEM transformação, relativo à área de
 * leitura: { left, top, width, height }.
 * apply(zoom, translateX, translateY) aplica a transformação na imagem.
 * onSwipe(direction): 1 = deslizou para a esquerda (avançar no modo padrão),
 *                    -1 = deslizou para a direita.
 * onTap(ratio): posição horizontal do toque, de 0 (esquerda) a 1 (direita).
 */
export function createViewerGestures({
  viewport,
  isActive,
  getBase,
  apply,
  onSwipe,
  onTap
}) {
  let zoom = 1;
  let translateX = 0;
  let translateY = 0;

  const pointers = new Map();
  let gesture = null;
  let lastTap = { time: 0, x: 0, y: 0 };
  let tapTimer = null;

  viewport.style.touchAction = "none";

  const clampZoom = value => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, value));

  // Mantém a imagem dentro da área visível (ou centralizada, se couber).
  function constrain() {
    if (zoom <= 1.001) {
      zoom = 1;
      translateX = 0;
      translateY = 0;
      return;
    }

    const base = getBase();
    const viewWidth = viewport.clientWidth;
    const viewHeight = viewport.clientHeight;
    const scaledWidth = base.width * zoom;
    const scaledHeight = base.height * zoom;

    translateX = scaledWidth <= viewWidth
      ? (viewWidth - scaledWidth) / 2 - base.left
      : Math.min(-base.left, Math.max(viewWidth - scaledWidth - base.left, translateX));

    translateY = scaledHeight <= viewHeight
      ? (viewHeight - scaledHeight) / 2 - base.top
      : Math.min(-base.top, Math.max(viewHeight - scaledHeight - base.top, translateY));
  }

  function commit() {
    constrain();
    apply(zoom, translateX, translateY);
  }

  // Amplia mantendo o ponto (cx, cy) da tela parado.
  function zoomAt(nextZoom, cx, cy) {
    const target = clampZoom(nextZoom);

    if (target <= 1.001) {
      zoom = 1;
      commit();
      return;
    }

    const base = getBase();
    const pointX = (cx - base.left - translateX) / zoom;
    const pointY = (cy - base.top - translateY) / zoom;

    zoom = target;
    translateX = cx - base.left - pointX * zoom;
    translateY = cy - base.top - pointY * zoom;
    commit();
  }

  function localPoint(event) {
    const rect = viewport.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  function startSingle(point) {
    gesture = {
      type: "single",
      startX: point.x,
      startY: point.y,
      startTime: performance.now(),
      moved: false,
      originX: translateX,
      originY: translateY
    };
  }

  function startPinch() {
    const [a, b] = [...pointers.values()];
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const base = getBase();

    gesture = {
      type: "pinch",
      startDistance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
      startZoom: zoom,
      anchorX: (mid.x - base.left - translateX) / zoom,
      anchorY: (mid.y - base.top - translateY) / zoom
    };
  }

  function handleTap(x, y) {
    const now = performance.now();

    const isDoubleTap =
      now - lastTap.time < DOUBLE_TAP_GAP &&
      Math.hypot(x - lastTap.x, y - lastTap.y) < 40;

    if (isDoubleTap) {
      clearTimeout(tapTimer);
      lastTap.time = 0;

      if (zoom > 1.05) {
        zoom = 1;
        commit();
      } else {
        zoomAt(DOUBLE_TAP_ZOOM, x, y);
      }

      return;
    }

    lastTap = { time: now, x, y };
    clearTimeout(tapTimer);

    // Espera um instante para saber se vem um segundo toque.
    tapTimer = setTimeout(() => {
      lastTap.time = 0;
      if (isActive()) onTap(x / Math.max(1, viewport.clientWidth));
    }, DOUBLE_TAP_GAP - 20);
  }

  viewport.addEventListener("pointerdown", event => {
    if (!isActive()) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    if (pointers.size >= 2) return;

    viewport.setPointerCapture?.(event.pointerId);
    pointers.set(event.pointerId, localPoint(event));

    if (pointers.size === 1) startSingle(pointers.get(event.pointerId));
    else startPinch();
  });

  viewport.addEventListener("pointermove", event => {
    if (!pointers.has(event.pointerId) || !gesture) return;

    const point = localPoint(event);
    pointers.set(event.pointerId, point);

    if (gesture.type === "pinch" && pointers.size >= 2) {
      const [a, b] = [...pointers.values()];
      const distance = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const base = getBase();

      zoom = clampZoom(gesture.startZoom * (distance / gesture.startDistance));
      translateX = mid.x - base.left - gesture.anchorX * zoom;
      translateY = mid.y - base.top - gesture.anchorY * zoom;
      commit();
      return;
    }

    if (gesture.type === "single") {
      const dx = point.x - gesture.startX;
      const dy = point.y - gesture.startY;

      if (!gesture.moved && Math.hypot(dx, dy) > TAP_MAX_MOVE) {
        gesture.moved = true;
      }

      if (gesture.moved && zoom > 1.001) {
        translateX = gesture.originX + dx;
        translateY = gesture.originY + dy;
        commit();
      }
    }
  });

  function release(event) {
    if (!pointers.has(event.pointerId)) return;

    const point = event.type === "pointerup" ? localPoint(event) : null;
    pointers.delete(event.pointerId);

    if (gesture?.type === "pinch") {
      if (pointers.size === 1) {
        // Soltou um dedo: o outro continua arrastando, sem virar toque.
        startSingle([...pointers.values()][0]);
        gesture.moved = true;
        gesture.originX = translateX;
        gesture.originY = translateY;
      } else if (pointers.size === 0) {
        gesture = null;
      }

      return;
    }

    if (gesture?.type !== "single" || pointers.size > 0) return;

    const finished = gesture;
    gesture = null;

    if (!point) return;

    const dx = point.x - finished.startX;
    const dy = point.y - finished.startY;
    const elapsed = performance.now() - finished.startTime;

    if (!finished.moved && elapsed < TAP_MAX_TIME) {
      handleTap(point.x, point.y);
      return;
    }

    if (
      finished.moved &&
      zoom <= 1.001 &&
      elapsed < SWIPE_MAX_TIME &&
      Math.abs(dx) >= SWIPE_MIN_DISTANCE &&
      Math.abs(dx) > Math.abs(dy) * 1.5
    ) {
      onSwipe(dx < 0 ? 1 : -1);
    }
  }

  viewport.addEventListener("pointerup", release);
  viewport.addEventListener("pointercancel", release);

  // Ctrl/⌘ + roda = zoom; roda simples arrasta a página quando ampliada.
  viewport.addEventListener("wheel", event => {
    if (!isActive()) return;
    event.preventDefault();

    if (event.ctrlKey || event.metaKey) {
      const point = localPoint(event);
      zoomAt(zoom * Math.exp(-event.deltaY * 0.01), point.x, point.y);
    } else if (zoom > 1.001) {
      translateX -= event.deltaX;
      translateY -= event.deltaY;
      commit();
    }
  }, { passive: false });

  viewport.addEventListener("contextmenu", event => event.preventDefault());

  return {
    getZoom: () => zoom,
    getTransform: () => ({ zoom, translateX, translateY }),

    // Zoom pelos botões + e −, ao redor do centro da área de leitura.
    setZoom(value) {
      zoomAt(value, viewport.clientWidth / 2, viewport.clientHeight / 2);
    },

    reset() {
      clearTimeout(tapTimer);
      pointers.clear();
      gesture = null;
      zoom = 1;
      translateX = 0;
      translateY = 0;
      apply(1, 0, 0);
    }
  };
}
