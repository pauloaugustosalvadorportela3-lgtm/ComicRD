// ==========================================
// LEITOR — um só para CBZ, CBR, CB7 e PDF
// Página por página, zoom, gestos, modo mangá, retomada e tela cheia.
// ==========================================

import { debounce, formatFileSize, trapFocus } from "./utils.js";
import { createViewerGestures } from "./gestures.js";
import { createVerticalView } from "./vertical-view.js";
import { FORMAT_LABELS, openSource } from "./sources/index.js";
import { TIER_BOOST, tierForZoom } from "./config.js";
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
const viewport = $("readerViewport");
const loadingElement = $("readerLoading");
const loadingText = $("readerLoadingText");
const errorElement = $("readerError");
const pageImage = $("readerImage");
const detailImage = $("readerDetail");
const thumbnailPanel = $("readerThumbnails");
const thumbnailTrack = $("thumbnailTrack");
const thumbnailPage = $("thumbnailPage");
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
let thumbnailUrls = new Map();
let thumbnailRequest = 0;

const isVertical = () => layoutMode === "vertical";

// índice da página → Promise<endereço da imagem>
const pageCache = new Map();

// ------------------------------------------
// Zoom e gestos
// ------------------------------------------

let currentTransform = "";

function applyTransform(zoom, translateX, translateY) {
  currentTransform = `translate3d(${translateX}px, ${translateY}px, 0) scale(${zoom})`;

  pageImage.style.transformOrigin = "0 0";
  pageImage.style.transform = currentTransform;

  // A camada de detalhe acompanha a página, então nunca fica desalinhada.
  if (!detailImage.hidden) detailImage.style.transform = currentTransform;


  if (source?.supportsHiRes) improveQualityLater();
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
      if (container.classList.contains("immersive")) showReaderChrome();
      else hideReaderChrome();
      return;
    }

    const rightSide = ratio > 0.7;
    const advance = mangaMode ? !rightSide : rightSide;

    if (advance) goToNextPage();
    else goToPreviousPage();
  }
});

// ------------------------------------------
// Leitor vertical
// ------------------------------------------

const verticalView = createVerticalView({
  scroller: verticalScroller,
  content: verticalContent,
  fetchPage: (index, tier = 0) => source
    ? source.getPage(index, { ...verticalTarget(), boost: Math.min(TIER_BOOST[tier], 4) })
    : Promise.reject(new Error("arquivo fechado")),
  supportsHiRes: () => Boolean(source?.supportsHiRes),
  onPageChange: index => {
    currentIndex = index;
    updateControls();
    session.onPageChange?.(index + 1, pageCount);
  },
  onZoomChange: zoom => {
    },
  onTap: () => {
    if (container.classList.contains("immersive")) showReaderChrome();
    else hideReaderChrome();
  }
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
// Qualidade do PDF ao ampliar (leitor horizontal)
//   > 200%: a página inteira é refeita em resolução maior
//   > 350%: a parte visível é refeita na resolução exata da tela,
//           e de novo sempre que o zoom ou a posição mudarem
// ------------------------------------------

let hiRes = { index: -1, url: null };
let detail = null; // { index, url, x, y, width, height, zoom } em frações da página
let upgradeSeq = 0;
let detailSeq = 0;
let upgrading = false;

function hideDetail() {
  detailSeq += 1;

  if (detail?.url) URL.revokeObjectURL(detail.url);
  detail = null;

  detailImage.hidden = true;
  detailImage.removeAttribute("src");
}

// Descarta qualquer versão ampliada (ao trocar de página, fechar, etc.).
function dropQuality() {
  upgradeSeq += 1;
  upgrading = false;

  if (hiRes.url) URL.revokeObjectURL(hiRes.url);
  hiRes = { index: -1, url: null };

  hideDetail();
}

async function loadImage(url) {
  const image = new Image();
  image.decoding = "async";
  image.src = url;
  await image.decode();
}

async function upgradeFullPage() {
  const index = currentIndex;

  if (upgrading || hiRes.index === index) return;

  upgrading = true;
  const seq = upgradeSeq;
  let url = null;

  try {
    const blob = await source.getPage(index, { ...renderTarget(), boost: TIER_BOOST[1] });
    url = URL.createObjectURL(blob);
    await loadImage(url);

    if (seq !== upgradeSeq || index !== currentIndex || isVertical()) {
      URL.revokeObjectURL(url);
      return;
    }

    // Mesma proporção, então o tamanho na tela não muda: só ganha nitidez.
    const previous = hiRes.url;
    pageImage.src = url;
    hiRes = { index, url };
    if (previous) URL.revokeObjectURL(previous);
  } catch (error) {
    if (url) URL.revokeObjectURL(url);
    console.warn("Não foi possível refinar a página:", error);
  } finally {
    if (seq === upgradeSeq) upgrading = false;
  }
}

// Volta à imagem leve quando o zoom retorna ao normal (libera memória).
async function restoreBasePage() {
  if (!hiRes.url) return;

  const index = hiRes.index;

  try {
    const baseUrl = await getPageURL(index);
    if (index !== currentIndex || gestures.getZoom() > 1.05) return;

    pageImage.src = baseUrl;
    URL.revokeObjectURL(hiRes.url);
    hiRes = { index: -1, url: null };
  } catch (_) {
    // mantém a versão ampliada
  }
}

function pageGeometry() {
  const { zoom, translateX, translateY } = gestures.getTransform();
  const left = pageImage.offsetLeft;
  const top = pageImage.offsetTop;
  const width = pageImage.offsetWidth;
  const height = pageImage.offsetHeight;

  return {
    zoom,
    left,
    top,
    width,
    height,
    // posição e tamanho da página na tela, com o zoom atual
    screenLeft: left + translateX,
    screenTop: top + translateY,
    screenWidth: width * zoom,
    screenHeight: height * zoom
  };
}

// Parte da página que aparece na tela (em frações de 0 a 1), com folga opcional.
function visibleFractions(geometry, margin = 0) {
  const marginX = viewport.clientWidth * margin;
  const marginY = viewport.clientHeight * margin;

  const x0 = Math.max(geometry.screenLeft, -marginX);
  const y0 = Math.max(geometry.screenTop, -marginY);
  const x1 = Math.min(geometry.screenLeft + geometry.screenWidth, viewport.clientWidth + marginX);
  const y1 = Math.min(geometry.screenTop + geometry.screenHeight, viewport.clientHeight + marginY);

  if (x1 - x0 < 8 || y1 - y0 < 8) return null;

  return {
    x: (x0 - geometry.screenLeft) / geometry.screenWidth,
    y: (y0 - geometry.screenTop) / geometry.screenHeight,
    width: (x1 - x0) / geometry.screenWidth,
    height: (y1 - y0) / geometry.screenHeight,
    pixelsWide: x1 - x0,
    pixelsHigh: y1 - y0
  };
}

function detailCovers(visible, zoom) {
  if (!detail || detail.index !== currentIndex) return false;

  const slack = 0.002;

  return (
    detail.zoom >= zoom * 0.9 &&
    detail.x <= visible.x + slack &&
    detail.y <= visible.y + slack &&
    detail.x + detail.width >= visible.x + visible.width - slack &&
    detail.y + detail.height >= visible.y + visible.height - slack
  );
}

async function renderDetail() {
  const index = currentIndex;
  const geometry = pageGeometry();
  const visible = visibleFractions(geometry);

  if (!visible || detailCovers(visible, geometry.zoom)) return;

  // Pede um pouco além da tela para pequenos movimentos já virem nítidos.
  const region = visibleFractions(geometry, 0.15);
  const ratio = Math.min(window.devicePixelRatio || 1, 3);
  const seq = ++detailSeq;
  let url = null;

  try {
    const blob = await source.getRegion(index, {
      x: region.x,
      y: region.y,
      width: region.width,
      height: region.height,
      pixelWidth: region.pixelsWide * ratio,
      pixelHeight: region.pixelsHigh * ratio
    });

    url = URL.createObjectURL(blob);
    await loadImage(url);

    if (
      seq !== detailSeq || index !== currentIndex || isVertical() ||
      tierForZoom(gestures.getZoom()) < 2
    ) {
      URL.revokeObjectURL(url);
      return;
    }

    const base = pageGeometry();
    const previous = detail?.url;

    // Posição em coordenadas "sem zoom"; a mesma transformação da página
    // (com origem no canto da página) a mantém alinhada.
    detailImage.src = url;
    detailImage.style.left = `${base.left + region.x * base.width}px`;
    detailImage.style.top = `${base.top + region.y * base.height}px`;
    detailImage.style.width = `${region.width * base.width}px`;
    detailImage.style.height = `${region.height * base.height}px`;
    detailImage.style.transformOrigin =
      `${-region.x * base.width}px ${-region.y * base.height}px`;
    detailImage.style.transform = currentTransform;
    detailImage.hidden = false;

    detail = {
      index,
      url,
      x: region.x,
      y: region.y,
      width: region.width,
      height: region.height,
      zoom: base.zoom
    };

    if (previous) URL.revokeObjectURL(previous);
  } catch (error) {
    if (url) URL.revokeObjectURL(url);
    console.warn("Não foi possível refinar a região visível:", error);
  }
}

async function improveQuality() {
  if (!source?.supportsHiRes || isVertical() || modal.hidden || pageImage.hidden) return;

  const zoom = gestures.getZoom();
  const tier = tierForZoom(zoom);

  if (tier === 0) {
    hideDetail();
    if (zoom <= 1.05) restoreBasePage();
    return;
  }

  upgradeFullPage();

  if (tier === 2 && source.supportsRegion) await renderDetail();
  else hideDetail();
}

const improveQualityLater = debounce(improveQuality, 220);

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

function clearThumbnails() {
  thumbnailRequest += 1;
  for (const url of thumbnailUrls.values()) URL.revokeObjectURL(url);
  thumbnailUrls.clear();
  thumbnailTrack.replaceChildren();
}

function hideThumbnails() {
  thumbnailPanel.hidden = true;
}

function showReaderChrome() {
  container.classList.remove("immersive");
  showThumbnails();
}

function hideReaderChrome() {
  hideThumbnails();
  container.classList.add("immersive");
}

function stepZoom(delta) {
  if (isVertical()) verticalView.setZoom(verticalView.getZoom() + delta);
  else gestures.setZoom(gestures.getZoom() + delta);
}

async function renderThumbnails() {
  if (!source || !pageCount || thumbnailPanel.hidden) return;
  const request = ++thumbnailRequest;
  const first = Math.max(0, currentIndex - 2);
  const last = Math.min(pageCount - 1, currentIndex + 2);
  const wanted = [];
  for (let i = first; i <= last; i++) wanted.push(i);

  for (const [index, url] of thumbnailUrls) {
    if (!wanted.includes(index)) {
      URL.revokeObjectURL(url);
      thumbnailUrls.delete(index);
    }
  }

  thumbnailTrack.replaceChildren();
  for (const index of wanted) {
    const item = document.createElement("button");
    item.type = "button";
    item.className = "reader-thumbnail" + (index === currentIndex ? " is-current" : "");
    item.setAttribute("aria-label", `Ir para a página ${index + 1}`);
    item.addEventListener("pointerdown", event => event.stopPropagation());
    item.addEventListener("click", event => {
      event.stopPropagation();
      goToPage(index + 1);
    });

    const image = document.createElement("img");
    image.alt = `Página ${index + 1}`;
    image.loading = "lazy";
    item.append(image);
    const number = document.createElement("span");
    number.textContent = String(index + 1);
    item.append(number);
    thumbnailTrack.append(item);

    if (thumbnailUrls.has(index)) {
      image.src = thumbnailUrls.get(index);
    } else {
      try {
        const blob = await source.getPage(index, { width: 180, height: 260, boost: 0.5 });
        if (request !== thumbnailRequest || thumbnailPanel.hidden) return;
        const url = URL.createObjectURL(blob);
        thumbnailUrls.set(index, url);
        image.src = url;
      } catch (error) {
        item.classList.add("thumbnail-unavailable");
      }
    }
  }
  thumbnailPage.textContent = `Página: ${currentIndex + 1} de ${pageCount}`;
}

function showThumbnails() {
  if (!source || !pageCount) return;
  container.classList.remove("immersive");
  thumbnailPanel.hidden = false;
  renderThumbnails();
}

function updateControls() {
  const shown = pageCount ? currentIndex + 1 : 0;
  thumbnailPage.textContent = `Página: ${shown} de ${pageCount}`;
  if (!thumbnailPanel.hidden) renderThumbnails();
}

function updateReadingModeControls() {
  const rtl = mangaMode && !isVertical();

  const customized = mangaMode || isVertical();
  settingsButton.classList.toggle("is-active", customized);
  settingsButton.setAttribute("aria-pressed", String(customized));
}

function openSettings() {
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
  dropQuality();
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
  if (isVertical()) {
    if (currentIndex < pageCount - 1) verticalView.goTo(currentIndex + 1);
    return;
  }

  if (currentIndex < pageCount - 1) showPage(currentIndex + 1, 1);
}

function goToPreviousPage() {
  if (isVertical()) {
    if (currentIndex > 0) verticalView.goTo(currentIndex - 1);
    return;
  }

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

  dropQuality();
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
  dropQuality();

  source?.destroy();
  source = null;
  pageCount = 0;
  currentIndex = 0;
  clearThumbnails();
  hideThumbnails();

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
  clearThumbnails();
  hideThumbnails();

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
  releaseFocusTrap = trapFocus(container, settingsButton);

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
// Navegação por miniaturas e configurações
// ------------------------------------------

let overlayTouchStart = null;
viewport.addEventListener("pointerdown", event => {
  overlayTouchStart = { x: event.clientX, y: event.clientY, time: performance.now() };
}, true);
viewport.addEventListener("pointerup", event => {
  if (!overlayTouchStart) return;
  const start = overlayTouchStart;
  overlayTouchStart = null;
  const dx = event.clientX - start.x;
  const dy = event.clientY - start.y;
  if (performance.now() - start.time > 900 || Math.abs(dy) < 55 || Math.abs(dy) < Math.abs(dx) * 1.25) return;
  // O gesto de deslizar de baixo para cima não deve abrir a faixa de miniaturas.
  // Mantém o gesto de deslizar para baixo para ocultar os controles.
  if (dy > 0) hideReaderChrome();
}, true);
viewport.addEventListener("pointercancel", () => { overlayTouchStart = null; }, true);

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


document.addEventListener("keydown", event => {
  if (modal.hidden) return;

  if (event.key === "Escape") {
    event.preventDefault(); // avisa a biblioteca que o Esc já foi usado aqui
    if (!settingsModal.hidden) closeSettings();
    else closeReader();
    return;
  }

  if (!settingsModal.hidden) return;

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
