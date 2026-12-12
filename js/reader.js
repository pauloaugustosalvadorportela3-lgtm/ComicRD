// ==========================================
// LEITOR — um só para CBZ, CBR, CB7 e PDF
// Página por página, zoom, gestos, modo mangá, retomada e tela cheia.
// ==========================================

import { debounce, formatFileSize, trapFocus } from "./utils.js";
import { createViewerGestures } from "./gestures.js";
import { FORMAT_LABELS, openSource } from "./sources/index.js";
import { getReadingMode, setReadingMode } from "./store.js";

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

// índice da página → Promise<endereço da imagem>
const pageCache = new Map();

// ------------------------------------------
// Zoom e gestos
// ------------------------------------------

function applyTransform(zoom, translateX, translateY) {
  pageImage.style.transformOrigin = "0 0";
  pageImage.style.transform =
    `translate3d(${translateX}px, ${translateY}px, 0) scale(${zoom})`;

  zoomLabel.textContent = `${Math.round(zoom * 100)}%`;
}

const gestures = createViewerGestures({
  viewport,
  isActive: () => !modal.hidden && !pageImage.hidden,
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

    if (advance) goToNextPage();
    else goToPreviousPage();
  }
});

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
  previousButton.textContent = mangaMode ? "›" : "‹";
  nextButton.textContent = mangaMode ? "‹" : "›";
  progressWrap.classList.toggle("is-rtl", mangaMode);
  settingsButton.classList.toggle("is-active", mangaMode);
  settingsButton.setAttribute("aria-pressed", String(mangaMode));
}

function openSettings() {
  settingsOptions.forEach(option => {
    option.checked = option.value === (mangaMode ? "rtl" : "ltr");
  });
  settingsModal.hidden = false;
}

function closeSettings() {
  settingsModal.hidden = true;
}

// ------------------------------------------
// Cache de páginas
// ------------------------------------------

// Pixels reais da área de leitura (o PDF usa isso para escolher a resolução).
function renderTarget() {
  const ratio = Math.min(window.devicePixelRatio || 1, 2);

  return {
    width: Math.round(viewport.clientWidth * ratio),
    height: Math.round(viewport.clientHeight * ratio)
  };
}

function getPageURL(index) {
  if (pageCache.has(index)) return pageCache.get(index);

  const activeSource = source;

  const promise = activeSource.getPage(index, renderTarget()).then(blob => {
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

function goToNextPage() {
  if (gestures.getZoom() > 1.05) return;
  if (currentIndex < pageCount - 1) showPage(currentIndex + 1, 1);
}

function goToPreviousPage() {
  if (gestures.getZoom() > 1.05) return;
  if (currentIndex > 0) showPage(currentIndex - 1, -1);
}

function goToPage(page) {
  if (!pageCount) return;

  const index = Math.min(pageCount - 1, Math.max(0, Math.floor(page) - 1));
  showPage(index, index >= currentIndex ? 1 : -1);
}

// ------------------------------------------
// Abrir e fechar
// ------------------------------------------

function resetState() {
  openToken += 1;
  pageToken += 1;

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

    await showPage(startIndex, 1);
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

zoomOutButton.addEventListener("click", () => {
  gestures.setZoom(gestures.getZoom() - 0.5);
});

zoomInButton.addEventListener("click", () => {
  gestures.setZoom(gestures.getZoom() + 0.5);
});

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
  if (!selected) return;

  mangaMode = selected.value === "rtl";
  setReadingMode(selected.value);
  updateReadingModeControls();
  closeSettings();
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
    if (!settingsModal.hidden) closeSettings();
    else closeReader();
    return;
  }

  // Não rouba as teclas enquanto a pessoa digita o número da página.
  if (event.target === pageInput || !settingsModal.hidden) return;

  const forward = mangaMode ? "ArrowLeft" : "ArrowRight";
  const backward = mangaMode ? "ArrowRight" : "ArrowLeft";

  if (event.key === forward || event.key === "PageDown" || event.key === " ") {
    event.preventDefault();
    goToNextPage();
  } else if (event.key === backward || event.key === "PageUp") {
    event.preventDefault();
    goToPreviousPage();
  } else if (event.key === "Home") {
    goToPage(1);
  } else if (event.key === "End") {
    goToPage(pageCount);
  } else if (event.key === "+" || event.key === "=") {
    gestures.setZoom(gestures.getZoom() + 0.5);
  } else if (event.key === "-") {
    gestures.setZoom(gestures.getZoom() - 0.5);
  } else if (event.key.toLowerCase() === "f") {
    toggleFullscreen();
  }
});

// Reencaixa a página ao girar o celular, entrar em tela cheia
// ou esconder/mostrar os controles.
new ResizeObserver(debounce(() => {
  if (modal.hidden || !pageImage.naturalWidth) return;

  fitImage();
  gestures.reset();
}, 120)).observe(viewport);
