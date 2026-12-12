// ==========================================
// LEITOR — um só para CBZ, CBR, CB7 e PDF
// Página por página, zoom, gestos, modo mangá, retomada e tela cheia.
// ==========================================

import { debounce, formatFileSize, trapFocus } from "./utils.js";
import { createViewerGestures } from "./gestures.js";
import { createVerticalView } from "./vertical-view.js";
import { FORMAT_LABELS, openSource } from "./sources/index.js";
import {
  getLayoutMode,
  getReadingMode,
  setLayoutMode,
  setReadingMode
} from "./store.js";

const $ = id => document.getElementById(id);

const modal = $("readerModal");
const container = $("readerContainer");
const titleElement = $("readerTitle");
const subtitleElement = $("readerSubtitle");
const closeButton = $("readerClose");
const viewport = $("readerViewport");
const loadingElement = $("readerLoading");
const loadingText = $("readerLoadingText");
const errorElement = $("readerError");
const pageImage = $("readerImage");
const pageInput = $("pageInput");
const totalPagesLabel = $("pageTotal");
const progressWrap = $("readerProgressWrap");
const progressBar = $("readerProgress");
const previousButton = $("prevPage");
const nextButton = $("nextPage");
const zoomOutButton = $("zoomOut");
const zoomInButton = $("zoomIn");
const zoomLabel = $("zoomLevel");
const fullscreenButton = $("fullscreenBtn");
const settingsButton = $("settingsBtn");
const settingsModal = $("readingSettings");
const settingsApply = $("settingsApply");
const settingsCancel = $("settingsCancel");
const settingsOptions = [...document.querySelectorAll('input[name="readingMode"]')];
const layoutOptions = [...document.querySelectorAll('input[name="layoutMode"]')];
const verticalScroller = $("verticalScroller");
const verticalContent = $("verticalContent");

// ------------------------------------------
// Estado
// ------------------------------------------

let source = null;
let pageCount = 0;
let currentIndex = 0;
let openToken = 0;
let pageToken = 0;
let releaseFocusTrap = null;
let session = { onPageChange: null, onClose: null };
let mangaMode = getReadingMode() === "rtl";
let layoutMode = getLayoutMode(); // "horizontal" | "vertical"

const isVertical = () => layoutMode === "vertical";

// índice da página → Promise<endereço da imagem>
const pageCache = new Map();

// ------------------------------------------
// Zoom e gestos
// ------------------------------------------

let highResPageIndex = -1;

function applyTransform(zoom, translateX, translateY) {
  pageImage.style.transformOrigin = "0 0";
  pageImage.style.transform =
    `translate3d(${translateX}px, ${translateY}px, 0) scale(${zoom})`;

  zoomLabel.textContent = `${Math.round(zoom * 100)}%`;
  if (zoom > 3.5) rerenderCurrentPdfPage(zoom);
}

const gestures = createViewerGestures({
  viewport,
  isActive: () => !modal.hidden && !pageImage.hidden && !isVertical(),
  // offsetLeft/Top não mudam com o zoom: é a posição "sem transformação".
  getBase: () => ({
    left: pageImage.offsetLeft,
    top: pageImage.offsetTop,
    width: pageImage.offsetWidth,
    height: pageImage.offsetHeight
  }),
  apply: applyTransform,
  onSwipe: direction => {
    const advance = mangaMode ? direction < 0 : direction > 0;
    if (advance) goToNextPage();
    else goToPreviousPage();
  },
  onTap: ratio => {
    if (ratio >= 0.3 && ratio <= 0.7) {
      container.classList.toggle("immersive");
      return;
    }

    const rightSide = ratio > 0.7;
    const advance = mangaMode ? !rightSide : rightSide;

    if (advance) goToNextPage(true);
    else goToPreviousPage(true);
  }
});

// ------------------------------------------
// Leitor vertical
// ------------------------------------------

const verticalView = createVerticalView({
  scroller: verticalScroller,
  content: verticalContent,
  fetchPage: (index, zoom) => source
    ? source.getPage(index, { ...verticalTarget(), zoom })
    : Promise.reject(new Error("arquivo fechado")),
  onPageChange: index => {
    currentIndex = index;
    updateControls();
    session.onPageChange?.(index + 1, pageCount);
  },
  onZoomChange: zoom => {
    zoomLabel.textContent = `${Math.round(zoom * 100)}%`;
  },
  onTap: () => container.classList.toggle("immersive")
});

// No modo vertical a página ocupa a largura toda; a altura é livre.
function verticalTarget() {
  const ratio = Math.min(window.devicePixelRatio || 1, 2);

  return {
    width: Math.round(verticalScroller.clientWidth * ratio),
    height: 8192
  };
}

// ------------------------------------------
// Interface
// ------------------------------------------

function setLoading(message) {
  loadingText.textContent = message;
  loadingElement.hidden = false;
  pageImage.hidden = true;
}

function showError(message) {
  loadingElement.hidden = true;
  pageImage.hidden = true;
  errorElement.textContent = message;
  errorElement.hidden = false;
}

function hideError() {
  errorElement.textContent = "";
  errorElement.hidden = true;
}

function updateControls() {
  const shown = pageCount ? currentIndex + 1 : 0;

  pageInput.value = String(shown);
  pageInput.max = String(pageCount || 1);
  totalPagesLabel.textContent = String(pageCount);
  progressBar.style.width = pageCount ? `${(shown / pageCount) * 100}%` : "0%";

  previousButton.disabled = shown <= 1;
  nextButton.disabled = shown >= pageCount;
}

function updateReadingModeControls() {
  const rtl = mangaMode && !isVertical();

  previousButton.textContent = isVertical() ? "↑" : (rtl ? "›" : "‹");
  nextButton.textContent = isVertical() ? "↓" : (rtl ? "‹" : "›");
  progressWrap.classList.toggle("is-rtl", rtl);

  const customized = mangaMode || isVertical();
  settingsButton.classList.toggle("is-active", customized);
  settingsButton.setAttribute("aria-pressed", String(customized));
}

function openSettings() {
  settingsButton.classList.add("is-open");
  settingsOptions.forEach(option => {
    option.checked = option.value === (mangaMode ? "rtl" : "ltr");
  });
  layoutOptions.forEach(option => {
    option.checked = option.value === layoutMode;
  });
  settingsModal.hidden = false;
}

function closeSettings() {
  settingsModal.hidden = true;
  settingsButton.classList.remove("is-open");
}

// ------------------------------------------
// Cache de páginas
// ------------------------------------------

// Pixels reais da área de leitura (o PDF usa isso para escolher a resolução).
function renderTarget(zoom = 1) {
  const ratio = Math.min(window.devicePixelRatio || 1, 2);

  return {
    width: Math.round(viewport.clientWidth * ratio),
    height: Math.round(viewport.clientHeight * ratio),
    zoom
  };
}

function getPageURL(index, qualityZoom = 1) {
  if (pageCache.has(index)) return pageCache.get(index);

  const activeSource = source;

  const promise = activeSource.getPage(index, renderTarget(qualityZoom)).then(blob => {
    const url = URL.createObjectURL(blob);

    // O arquivo foi fechado enquanto a página carregava.
    if (activeSource !== source) {
      URL.revokeObjectURL(url);
      throw new Error("cancelado");
    }

    return url;
  });

  pageCache.set(index, promise);
  promise.catch(() => {
    if (pageCache.get(index) === promise) pageCache.delete(index);
  });

  return promise;
}

// Acima de 350%, o PDF é redesenhado em resolução maior para recuperar nitidez.
async function rerenderCurrentPdfPage(zoom) {
  if (!source || source.format !== "pdf" || highResPageIndex === currentIndex) return;

  const index = currentIndex;
  const token = pageToken;
  highResPageIndex = index;

  const previous = pageCache.get(index);
  pageCache.delete(index);
  previous?.then(url => URL.revokeObjectURL(url), () => {});

  try {
    const url = await getPageURL(index, Math.max(3.5, zoom));
    if (token !== pageToken || index !== currentIndex) return;

    pageImage.src = url;
    if (typeof pageImage.decode === "function") await pageImage.decode();
    if (token !== pageToken || index !== currentIndex) return;

    fitImage();
    const transform = gestures.getTransform();
    pageImage.style.transform = `translate3d(${transform.translateX}px, ${transform.translateY}px, 0) scale(${transform.zoom})`;
  } catch (error) {
    if (highResPageIndex === index) highResPageIndex = -1;
    console.warn("Não foi possível aumentar a resolução da página:", error);
  }
}

// Mantém na memória só a página atual e as vizinhas.
function trimCache(keepIndex) {
  for (const [index, promise] of pageCache) {
    if (Math.abs(index - keepIndex) <= 1) continue;

    pageCache.delete(index);
    promise.then(url => URL.revokeObjectURL(url), () => {});
  }
}

function clearCache() {
  for (const promise of pageCache.values()) {
    promise.then(url => URL.revokeObjectURL(url), () => {});
  }

  pageCache.clear();
}

async function prefetch(index) {
  if (index < 0 || index >= pageCount || pageCache.has(index)) return;

  try {
    await getPageURL(index);
  } catch (_) {
    // a página será tentada de novo quando for aberta
  }
}

// ------------------------------------------
// Mostrar página
// ------------------------------------------

function fitImage() {
  if (!pageImage.naturalWidth || !pageImage.naturalHeight) return;

  const availableWidth = Math.max(1, viewport.clientWidth - 16);
  const availableHeight = Math.max(1, viewport.clientHeight - 16);

  const scale = Math.min(
    availableWidth / pageImage.naturalWidth,
    availableHeight / pageImage.naturalHeight
  );

  pageImage.style.width = `${Math.round(pageImage.naturalWidth * scale)}px`;
  pageImage.style.height = `${Math.round(pageImage.naturalHeight * scale)}px`;
}

async function showPage(index, direction = 0) {
  if (!source || index < 0 || index >= pageCount) return;

  currentIndex = index;
  highResPageIndex = -1;
  pageToken += 1;
  const token = pageToken;

  hideError();
  updateControls();
  setLoading(`Carregando página ${index + 1} de ${pageCount}...`);
  gestures.reset();

  try {
    const url = await getPageURL(index);
    if (token !== pageToken) return;

    pageImage.src = url;
    pageImage.alt = `Página ${index + 1}`;

    if (typeof pageImage.decode === "function") {
      await pageImage.decode();
    } else if (!pageImage.complete) {
      await new Promise((resolve, reject) => {
        pageImage.onload = resolve;
        pageImage.onerror = reject;
      });
    }

    if (token !== pageToken) return;

    fitImage();

    pageImage.classList.remove("enter-from-left", "enter-from-right");
    void pageImage.offsetWidth; // reinicia a animação

    const visual = mangaMode ? -direction : direction;
    pageImage.classList.add(visual >= 0 ? "enter-from-right" : "enter-from-left");

    pageImage.hidden = false;
    loadingElement.hidden = true;

    trimCache(index);
    session.onPageChange?.(index + 1, pageCount);

    prefetch(index + (direction < 0 ? -1 : 1));
  } catch (error) {
    if (token !== pageToken || error.message === "cancelado") return;

    console.error("Erro ao mostrar a página:", error);
    showError("Não foi possível exibir esta página. Tente outra ou reabra o arquivo.");
  }
}

// ------------------------------------------
// Navegação
// ------------------------------------------

function goToNextPage(fromEdgeTap = false) {
  if (isVertical()) {
    if (currentIndex < pageCount - 1) verticalView.goTo(currentIndex + 1);
    return;
  }

  if (!fromEdgeTap && gestures.getZoom() > 1.05) return;
  if (currentIndex < pageCount - 1) showPage(currentIndex + 1, 1);
}

function goToPreviousPage(fromEdgeTap = false) {
  if (isVertical()) {
    if (currentIndex > 0) verticalView.goTo(currentIndex - 1);
    return;
  }

  if (!fromEdgeTap && gestures.getZoom() > 1.05) return;
  if (currentIndex > 0) showPage(currentIndex - 1, -1);
}

function goToPage(page) {
  if (!pageCount) return;

  const index = Math.min(pageCount - 1, Math.max(0, Math.floor(page) - 1));

  if (isVertical()) {
    verticalView.goTo(index);
    return;
  }

  showPage(index, index >= currentIndex ? 1 : -1);
}

// ------------------------------------------
// Iniciar / trocar de modo (a página atual é sempre preservada)
// ------------------------------------------

async function startReading(index) {
  pageToken += 1; // cancela carregamentos do modo horizontal em andamento
  currentIndex = index;

  const vertical = isVertical();

  verticalScroller.hidden = !vertical;
  viewport.style.touchAction = vertical ? "auto" : "none";
  container.classList.toggle("layout-vertical", vertical);
  updateReadingModeControls();

  gestures.reset();

  if (vertical) {
    clearCache();
    pageImage.removeAttribute("src");
    pageImage.hidden = true;
    loadingElement.hidden = true;
    hideError();

    verticalView.open(pageCount, index);
  } else {
    verticalView.close();
    await showPage(index, 1);
  }

  updateControls();
}

// ------------------------------------------
// Abrir e fechar
// ------------------------------------------

function resetState() {
  openToken += 1;
  pageToken += 1;

  verticalView.close();
  verticalScroller.hidden = true;

  source?.destroy();
  source = null;
  pageCount = 0;
  currentIndex = 0;

  clearCache();

  pageImage.removeAttribute("src");
  pageImage.hidden = true;
  pageImage.style.width = "";
  pageImage.style.height = "";
  pageImage.classList.remove("enter-from-left", "enter-from-right");

  gestures.reset();
  hideError();
  updateControls();
}

export function isReaderOpen() {
  return !modal.hidden;
}

export function closeReader() {
  if (modal.hidden) return;

  const { onClose } = session;
  session = { onPageChange: null, onClose: null };

  resetState();
  closeSettings();

  releaseFocusTrap?.();
  releaseFocusTrap = null;

  if (document.fullscreenElement) {
    document.exitFullscreen().catch(() => {});
  }

  modal.hidden = true;
  container.classList.remove("immersive");
  document.body.classList.remove("reader-open");

  onClose?.();
}

// Botão "voltar" do Android: fecha primeiro as configurações, depois o leitor.
export function handleBack() {
  if (!settingsModal.hidden) {
    closeSettings();
    return true;
  }

  if (!modal.hidden) {
    closeReader();
    return true;
  }

  return false;
}

export async function openReader({
  file,
  title,
  startPage = 1,
  onPageChange = null,
  onClose = null
}) {
  if (!file) return;

  resetState();
  const myOpen = openToken;

  session = { onPageChange, onClose };
  mangaMode = getReadingMode() === "rtl";
  layoutMode = getLayoutMode();
  updateReadingModeControls();

  titleElement.textContent = title || file.name || "Leitor";
  subtitleElement.textContent = formatFileSize(file.size) || file.name;

  modal.hidden = false;
  container.classList.remove("immersive");
  document.body.classList.add("reader-open");

  releaseFocusTrap?.();
  releaseFocusTrap = trapFocus(container, closeButton);

  setLoading("Preparando o arquivo...");
  updateControls();

  try {
    const opened = await openSource(file, {
      onStatus: message => {
        if (myOpen === openToken) setLoading(message);
      }
    });

    if (myOpen !== openToken) {
      opened.destroy();
      return;
    }

    source = opened;
    pageCount = opened.pageCount;

    const sizeText = formatFileSize(file.size);
    subtitleElement.textContent = [
      FORMAT_LABELS[opened.format],
      `${pageCount} páginas`,
      sizeText
    ].filter(Boolean).join(" · ");

    const startIndex = Math.min(
      pageCount - 1,
      Math.max(0, Math.floor(Number(startPage) || 1) - 1)
    );

    await startReading(startIndex);
  } catch (error) {
    if (myOpen !== openToken) return;

    console.error("Erro ao abrir o arquivo:", error);
    showError(error.message || "Não foi possível abrir este arquivo.");
  }
}

// ------------------------------------------
// Controles
// ------------------------------------------

closeButton.addEventListener("click", closeReader);
previousButton.addEventListener("click", goToPreviousPage);
nextButton.addEventListener("click", goToNextPage);

function stepZoom(delta) {
  if (isVertical()) verticalView.setZoom(verticalView.getZoom() + delta);
  else gestures.setZoom(gestures.getZoom() + delta);
}

zoomOutButton.addEventListener("click", () => stepZoom(-0.5));
zoomInButton.addEventListener("click", () => stepZoom(0.5));

pageInput.addEventListener("change", () => {
  const requested = Number(pageInput.value);
  if (Number.isFinite(requested)) goToPage(requested);
  else updateControls();
});

settingsButton.addEventListener("click", openSettings);
settingsCancel.addEventListener("click", closeSettings);
settingsModal.addEventListener("click", event => {
  if (event.target === settingsModal) closeSettings();
});

settingsApply.addEventListener("click", () => {
  const selected = settingsOptions.find(option => option.checked);
  const selectedLayout = layoutOptions.find(option => option.checked);

  if (selected) {
    mangaMode = selected.value === "rtl";
    setReadingMode(selected.value);
  }

  const layoutChanged = selectedLayout && selectedLayout.value !== layoutMode;

  if (selectedLayout) {
    layoutMode = selectedLayout.value;
    setLayoutMode(layoutMode);
  }

  updateReadingModeControls();
  closeSettings();

  // Troca de modo: continua na mesma página, sem mexer no progresso salvo.
  if (layoutChanged && source) startReading(currentIndex);
});

async function toggleFullscreen() {
  try {
    if (!document.fullscreenElement) await container.requestFullscreen();
    else await document.exitFullscreen();
  } catch (error) {
    console.warn("Tela cheia não disponível:", error);
  }
}

fullscreenButton.addEventListener("click", toggleFullscreen);

document.addEventListener("keydown", event => {
  if (modal.hidden) return;

  if (event.key === "Escape") {
    event.preventDefault(); // avisa a biblioteca que o Esc já foi usado aqui
    if (!settingsModal.hidden) closeSettings();
    else closeReader();
    return;
  }

  // Não rouba as teclas enquanto a pessoa digita o número da página.
  if (event.target === pageInput || !settingsModal.hidden) return;

  if (isVertical()) {
    const step = verticalScroller.clientHeight * 0.9;

    if (event.key === "ArrowDown") {
      event.preventDefault();
      verticalScroller.scrollBy({ top: 80 });
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      verticalScroller.scrollBy({ top: -80 });
    } else if (event.key === "ArrowRight") {
      verticalScroller.scrollBy({ left: 80 });
    } else if (event.key === "ArrowLeft") {
      verticalScroller.scrollBy({ left: -80 });
    } else if (event.key === "PageDown" || event.key === " ") {
      event.preventDefault();
      verticalScroller.scrollBy({ top: step });
    } else if (event.key === "PageUp") {
      event.preventDefault();
      verticalScroller.scrollBy({ top: -step });
    }
  } else {
    const forward = mangaMode ? "ArrowLeft" : "ArrowRight";
    const backward = mangaMode ? "ArrowRight" : "ArrowLeft";

    if (event.key === forward || event.key === "PageDown" || event.key === " ") {
      event.preventDefault();
      goToNextPage();
    } else if (event.key === backward || event.key === "PageUp") {
      event.preventDefault();
      goToPreviousPage();
    }
  }

  if (event.key === "Home") {
    goToPage(1);
  } else if (event.key === "End") {
    goToPage(pageCount);
  } else if (event.key === "+" || event.key === "=") {
    stepZoom(0.5);
  } else if (event.key === "-") {
    stepZoom(-0.5);
  } else if (event.key.toLowerCase() === "f") {
    toggleFullscreen();
  }
});

// Reencaixa a página ao girar o celular, entrar em tela cheia
// ou esconder/mostrar os controles.
new ResizeObserver(debounce(() => {
  if (modal.hidden) return;

  if (isVertical()) {
    verticalView.handleResize();
    return;
  }

  if (!pageImage.naturalWidth) return;

  fitImage();
  gestures.reset();
}, 120)).observe(viewport);
