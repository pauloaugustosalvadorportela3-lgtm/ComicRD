import { tierForZoom } from "./config.js";

// ==========================================
// LEITOR VERTICAL — páginas empilhadas, com rolagem contínua
//
// - Só uma janela de páginas fica na memória: as visíveis e algumas ao redor.
//   As que saem da janela liberam a imagem, mas mantêm a altura (nada "pula").
// - Zoom pela largura da coluna (pinça, toque duplo, Ctrl+roda, botões);
//   com zoom, o arrastar é a rolagem nativa nos dois eixos.
// - A posição de leitura é preservada ao girar a tela ou esconder controles.
// ==========================================

const LOAD_BEHIND = 2;    // páginas carregadas antes das visíveis
const LOAD_AHEAD = 4;     // páginas carregadas depois das visíveis
const KEEP_BEHIND = 5;    // além disso, a imagem é descartada
const KEEP_AHEAD = 8;
const MAX_CONCURRENT = 2;

const MIN_ZOOM = 1;
const MAX_ZOOM = 4;
const DOUBLE_TAP_ZOOM = 2.5;
const DEFAULT_RATIO = "7 / 10"; // altura estimada enquanto a página não carregou
const READING_LINE = 0.25;      // a "página atual" é a que cruza este ponto da tela

const TAP_MAX_MOVE = 10;
const TAP_MAX_TIME = 350;
const DOUBLE_TAP_GAP = 280;

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

/**
 * fetchPage(index, tier) → Promise<Blob>   (tier 0, 1 ou 2: qualidade pedida pelo zoom)
 * supportsHiRes() → o arquivo aberto sabe refazer páginas em resolução maior (PDF)
 * onPageChange(index) → página atual mudou (índice a partir de 0)
 * onZoomChange(zoom), onTap() → avisos para o leitor
 */
export function createVerticalView({
  scroller,
  content,
  fetchPage,
  supportsHiRes = () => false,
  onPageChange = () => {},
  onZoomChange = () => {},
  onTap = () => {}
}) {
  let pages = [];
  let active = false;
  let generation = 0;
  let inflight = 0;
  let wanted = [];
  let zoom = 1;
  let currentIndex = -1;
  let anchor = { index: 0, fraction: 0 };
  let frame = 0;
  let forceNotify = false;
  let lastSize = { width: 0, height: 0 };
  let desiredTier = 0;
  let tierTimer = null;

  // ------------------------------------------
  // Utilitários de posição
  // ------------------------------------------

  // Última página que começa antes de y (busca binária; offsetTop só cresce).
  function pageAt(y) {
    let low = 0;
    let high = pages.length - 1;

    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (pages[middle].el.offsetTop <= y) low = middle;
      else high = middle - 1;
    }

    return low;
  }

  const atBottom = () =>
    scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2;

  // ------------------------------------------
  // Carregar e descartar páginas
  // ------------------------------------------

  function inKeepRange(index, first, last) {
    return index >= first - KEEP_BEHIND && index <= last + KEEP_AHEAD;
  }

  function visibleRange() {
    const top = scroller.scrollTop;
    return [pageAt(top), pageAt(top + scroller.clientHeight)];
  }

  // Ajusta a altura da página sem deslocar o que a pessoa está vendo:
  // se a página está inteira acima da tela, a rolagem compensa a diferença.
  function setRatio(page, width, height) {
    const element = page.el;
    const oldHeight = element.offsetHeight;
    const oldBottom = element.offsetTop + oldHeight;

    element.style.aspectRatio = `${width} / ${height}`;

    const delta = element.offsetHeight - oldHeight;
    if (delta && oldBottom <= scroller.scrollTop + 1) {
      scroller.scrollTop += delta;
    }
  }

  function unloadPage(index) {
    const page = pages[index];
    if (!page || page.state !== "loaded") return;

    page.img?.remove();
    page.img = null;

    if (page.url) URL.revokeObjectURL(page.url);
    page.url = null;

    page.state = "idle";
    page.tier = 0;
    page.tierFailed = -1;
    page.el.classList.remove("is-loaded");
  }

  function showError(page) {
    page.state = "error";
    page.el.classList.add("has-error");
    page.el.setAttribute("role", "button");
    page.el.setAttribute("tabindex", "0");
    page.el.setAttribute("aria-label", `Página ${page.number} não carregou. Toque para tentar de novo.`);
  }

  async function loadPage(index) {
    const page = pages[index];
    const myGeneration = generation;

    page.state = "loading";
    inflight += 1;

    // Páginas na tela já nascem no nível de qualidade do zoom atual.
    const [firstVisible, lastVisible] = visibleRange();
    const tier = index >= firstVisible && index <= lastVisible ? desiredTier : 0;

    let url = null;

    try {
      const blob = await fetchPage(index, tier);
      if (myGeneration !== generation) return;

      url = URL.createObjectURL(blob);

      const image = new Image();
      image.decoding = "async";
      image.alt = `Página ${page.number}`;
      image.draggable = false;

      await new Promise((resolve, reject) => {
        image.onload = resolve;
        image.onerror = () => reject(new Error("imagem inválida"));
        image.src = url;
      });

      if (myGeneration !== generation) {
        URL.revokeObjectURL(url);
        return;
      }

      // A pessoa já rolou para longe enquanto carregava: descarta.
      const [first, last] = visibleRange();
      if (!inKeepRange(index, first, last)) {
        URL.revokeObjectURL(url);
        page.state = "idle";
        return;
      }

      page.url = url;
      page.img = image;
      page.tier = tier;
      setRatio(page, image.naturalWidth, image.naturalHeight);
      page.el.classList.remove("has-error");
      page.el.removeAttribute("role");
      page.el.removeAttribute("tabindex");
      page.el.removeAttribute("aria-label");
      page.el.appendChild(image);
      page.el.classList.add("is-loaded");
      page.state = "loaded";
    } catch (error) {
      if (myGeneration !== generation) return;
      if (url) URL.revokeObjectURL(url);

      console.warn(`Falha ao carregar a página ${page.number}:`, error);
      showError(page);
    } finally {
      if (myGeneration === generation) {
        inflight -= 1;
        pump();
      }
    }
  }

  // Refaz uma página já carregada em resolução maior e troca a imagem
  // (mesma proporção: o tamanho na tela não muda, só a nitidez).
  async function upgradePage(index, tier) {
    const page = pages[index];
    const myGeneration = generation;

    page.upgrading = true;
    inflight += 1;

    let url = null;

    try {
      const blob = await fetchPage(index, tier);
      if (myGeneration !== generation) return;

      url = URL.createObjectURL(blob);

      const image = new Image();
      image.decoding = "async";
      image.src = url;
      await image.decode();

      if (myGeneration !== generation || page.state !== "loaded" || !page.img) {
        URL.revokeObjectURL(url);
        return;
      }

      const previous = page.url;
      page.img.src = url;
      page.url = url;
      page.tier = tier;
      if (previous) URL.revokeObjectURL(previous);
    } catch (error) {
      if (url) URL.revokeObjectURL(url);
      if (myGeneration === generation) page.tierFailed = tier;
      console.warn(`Não foi possível refinar a página ${page.number}:`, error);
    } finally {
      if (myGeneration === generation) {
        page.upgrading = false;
        inflight -= 1;
        pump();
        schedule();
      }
    }
  }

  function pump() {
    while (inflight < MAX_CONCURRENT) {
      const next = wanted.find(index => pages[index]?.state === "idle");
      if (next === undefined) return;

      loadPage(next);
    }
  }

  // ------------------------------------------
  // Atualização a cada rolagem
  // ------------------------------------------

  // Volta para o ponto que estava sendo lido (usada depois de girar a tela
  // ou de esconder/mostrar os controles, quando a altura da área muda).
  function restoreFromAnchor() {
    const page = pages[anchor.index];
    if (!page) return;

    scroller.scrollTop =
      page.el.offsetTop +
      anchor.fraction * page.el.offsetHeight -
      scroller.clientHeight * READING_LINE;
  }

  const sizeChanged = () =>
    scroller.clientWidth !== lastSize.width || scroller.clientHeight !== lastSize.height;

  function rememberSize() {
    lastSize = { width: scroller.clientWidth, height: scroller.clientHeight };
  }

  function update() {
    frame = 0;
    if (!active || !pages.length) return;

    // O navegador mexe na rolagem quando a área muda de tamanho. Se for isso,
    // restaura pelo ponto guardado ANTES de recalcular qualquer coisa.
    if (sizeChanged()) {
      restoreFromAnchor();
      rememberSize();
    }

    const top = scroller.scrollTop;
    const [first, last] = visibleRange();
    const line = top + scroller.clientHeight * READING_LINE;

    const current = atBottom() ? pages.length - 1 : pageAt(line);
    const currentPage = pages[current].el;

    anchor = {
      index: current,
      fraction: clamp((line - currentPage.offsetTop) / Math.max(1, currentPage.offsetHeight), 0, 1)
    };

    // Ordem de prioridade: o que está na tela, depois o que vem a seguir,
    // depois o que ficou para trás.
    wanted = [];
    for (let i = first; i <= last; i++) wanted.push(i);
    for (let i = last + 1; i <= Math.min(pages.length - 1, last + LOAD_AHEAD); i++) wanted.push(i);
    for (let i = first - 1; i >= Math.max(0, first - LOAD_BEHIND); i--) wanted.push(i);

    for (let i = 0; i < pages.length; i++) {
      const page = pages[i];
      if (page.state !== "loaded") continue;

      // Páginas em alta resolução só ficam por perto da tela (memória).
      const farFromScreen = page.tier > 0 && (i < first - 1 || i > last + 1);

      if (!inKeepRange(i, first, last) || farFromScreen) unloadPage(i);
    }

    // Zoom alto: refaz as páginas visíveis em resolução maior.
    if (desiredTier > 0) {
      for (let i = first; i <= last && inflight < MAX_CONCURRENT; i++) {
        const page = pages[i];

        if (
          page.state === "loaded" && !page.upgrading &&
          page.tier < desiredTier && page.tierFailed < desiredTier
        ) {
          upgradePage(i, desiredTier);
        }
      }
    }

    pump();

    if (current !== currentIndex || forceNotify) {
      currentIndex = current;
      forceNotify = false;
      onPageChange(current);
    }
  }

  function schedule() {
    if (!active || frame) return;
    frame = requestAnimationFrame(update);
  }

  scroller.addEventListener("scroll", schedule, { passive: true });

  // ------------------------------------------
  // Zoom
  // ------------------------------------------

  function applyZoom() {
    content.style.width = zoom === 1 ? "" : `${zoom * 100}%`;
    onZoomChange(zoom);

    // Espera o zoom assentar antes de pedir páginas em resolução maior.
    clearTimeout(tierTimer);
    tierTimer = setTimeout(() => {
      desiredTier = supportsHiRes() ? tierForZoom(zoom) : 0;
      schedule();
    }, 250);
  }

  // Amplia mantendo o ponto (cx, cy) da tela parado.
  function setZoom(value, cx = scroller.clientWidth / 2, cy = scroller.clientHeight / 2) {
    if (!active) return;

    const next = clamp(value, MIN_ZOOM, MAX_ZOOM);
    if (Math.abs(next - zoom) < 0.001) return;

    const ratio = next / zoom;
    const focusX = scroller.scrollLeft + cx;
    const focusY = scroller.scrollTop + cy;

    zoom = next;
    applyZoom();

    // As alturas acompanham a largura (aspect-ratio), então tudo escala igual.
    scroller.scrollLeft = zoom === 1 ? 0 : focusX * ratio - cx;
    scroller.scrollTop = focusY * ratio - cy;

    schedule();
  }

  // Pinça com dois dedos (um dedo continua sendo rolagem nativa).
  let pinch = null;
  const touchDistance = (a, b) => Math.max(1, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY));

  scroller.addEventListener("touchstart", event => {
    if (event.touches.length === 2) {
      const [a, b] = event.touches;
      pinch = { distance: touchDistance(a, b), zoom };
    }
  }, { passive: true });

  scroller.addEventListener("touchmove", event => {
    if (!pinch || event.touches.length !== 2) return;

    event.preventDefault();

    const [a, b] = event.touches;
    const rect = scroller.getBoundingClientRect();

    setZoom(
      pinch.zoom * (touchDistance(a, b) / pinch.distance),
      (a.clientX + b.clientX) / 2 - rect.left,
      (a.clientY + b.clientY) / 2 - rect.top
    );
  }, { passive: false });

  const endPinch = event => {
    if (event.touches.length < 2) pinch = null;
  };

  scroller.addEventListener("touchend", endPinch, { passive: true });
  scroller.addEventListener("touchcancel", endPinch, { passive: true });

  scroller.addEventListener("wheel", event => {
    if (!active || !(event.ctrlKey || event.metaKey)) return;

    event.preventDefault();

    const rect = scroller.getBoundingClientRect();
    setZoom(
      zoom * Math.exp(-event.deltaY * 0.01),
      event.clientX - rect.left,
      event.clientY - rect.top
    );
  }, { passive: false });

  // ------------------------------------------
  // Toque simples (mostrar/esconder controles) e toque duplo (zoom)
  // ------------------------------------------

  const pointers = new Set();
  let down = null;
  let lastTap = { time: 0, x: 0, y: 0 };
  let tapTimer = null;

  scroller.addEventListener("pointerdown", event => {
    if (event.pointerType === "mouse" && event.button !== 0) return;

    pointers.add(event.pointerId);

    down = pointers.size === 1
      ? { id: event.pointerId, x: event.clientX, y: event.clientY, time: performance.now() }
      : null;
  });

  scroller.addEventListener("pointercancel", event => {
    pointers.delete(event.pointerId);
    down = null;
  });

  scroller.addEventListener("pointerup", event => {
    pointers.delete(event.pointerId);

    const start = down;
    down = null;

    if (!active || !start || start.id !== event.pointerId || pinch) return;

    const moved = Math.hypot(event.clientX - start.x, event.clientY - start.y);
    if (moved > TAP_MAX_MOVE || performance.now() - start.time > TAP_MAX_TIME) return;

    // Toque numa página que falhou: tenta carregar de novo.
    const failed = event.target.closest?.(".v-page.has-error");

    if (failed) {
      const page = pages[Number(failed.dataset.index)];
      if (page) {
        failed.classList.remove("has-error");
        page.state = "idle";
        schedule();
      }
      return;
    }

    const rect = scroller.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    const now = performance.now();

    if (now - lastTap.time < DOUBLE_TAP_GAP && Math.hypot(x - lastTap.x, y - lastTap.y) < 40) {
      clearTimeout(tapTimer);
      lastTap.time = 0;
      setZoom(zoom > 1.05 ? 1 : DOUBLE_TAP_ZOOM, x, y);
      return;
    }

    lastTap = { time: now, x, y };
    clearTimeout(tapTimer);
    tapTimer = setTimeout(() => {
      lastTap.time = 0;
      if (active) onTap();
    }, DOUBLE_TAP_GAP - 20);
  });

  // ------------------------------------------
  // Controle externo
  // ------------------------------------------

  function close() {
    generation += 1;
    active = false;
    inflight = 0;
    wanted = [];
    currentIndex = -1;

    cancelAnimationFrame(frame);
    frame = 0;
    clearTimeout(tapTimer);
    clearTimeout(tierTimer);
    desiredTier = 0;
    pointers.clear();
    pinch = null;
    down = null;

    for (const page of pages) {
      if (page.url) URL.revokeObjectURL(page.url);
    }

    pages = [];
    content.replaceChildren();
    zoom = 1;
    content.style.width = "";
    scroller.scrollTop = 0;
    scroller.scrollLeft = 0;
  }

  function open(count, startIndex = 0) {
    close();

    active = true;
    forceNotify = true;

    const elements = [];

    for (let i = 0; i < count; i++) {
      const element = document.createElement("div");
      element.className = "v-page";
      element.dataset.index = String(i);
      element.dataset.number = String(i + 1);
      element.style.aspectRatio = DEFAULT_RATIO;

      pages.push({
        el: element, img: null, url: null, state: "idle", number: i + 1,
        tier: 0, tierFailed: -1, upgrading: false
      });
      elements.push(element);
    }

    content.append(...elements);
    onZoomChange(1);
    rememberSize();

    goTo(startIndex);
  }

  function goTo(index) {
    if (!active || !pages.length) return;

    const target = pages[clamp(Math.floor(index), 0, pages.length - 1)];
    scroller.scrollTop = target.el.offsetTop;

    // Carrega já, sem esperar o evento de rolagem.
    cancelAnimationFrame(frame);
    frame = 0;
    update();
  }

  // Depois de girar a tela ou esconder/mostrar controles: volta para o mesmo ponto.
  function handleResize() {
    if (!active) return;

    if (sizeChanged()) {
      restoreFromAnchor();
      rememberSize();
    }

    schedule();
  }

  return {
    open,
    close,
    goTo,
    setZoom,
    handleResize,
    getZoom: () => zoom,
    getCurrentIndex: () => Math.max(0, currentIndex),
    isActive: () => active,
    // Só para diagnóstico/testes: quantas imagens estão na memória agora.
    loadedCount: () => pages.filter(page => page.state === "loaded").length
  };
}
