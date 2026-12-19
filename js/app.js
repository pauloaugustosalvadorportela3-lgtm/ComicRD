// ==========================================
// BIBLIOTECA — arquivos, coleções, busca, estatísticas e botão de adição
// ==========================================

import { APP_NAME } from "./config.js";
import {
  escapeHTML,
  formatFileSize,
  normalizeText,
  showToast,
  trapFocus
} from "./utils.js";
import {
  addBook,
  assignBooks,
  deleteBook,
  deleteCollection,
  getBookFile,
  listBooks,
  listCollections,
  saveCollection,
  updateBook
} from "./db.js";
import { getProgress, removeProgress, saveProgress } from "./store.js";
import { FORMAT_LABELS, openSource, sniffFormat } from "./sources/index.js";
import { handleBack, openReader } from "./reader.js";
import {
  formatDuration,
  formatDurationShort,
  getStatsSummary,
  notePage,
  pruneStats,
  startTracking,
  stopTracking
} from "./stats.js";

const $ = id => document.getElementById(id);

const ICONS = {
  book: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v17H6.5A2.5 2.5 0 0 1 4 17.5z"/><path d="M4 17.5A2.5 2.5 0 0 1 6.5 15H20M8 7h8M8 10h8"/></svg>`,
  folder: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7.5A2.5 2.5 0 0 1 5.5 5H10l2 2.5h6.5A2.5 2.5 0 0 1 21 10v7.5a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5Z"/></svg>`,
  pages: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h9l4 4v14H6z"/><path d="M15 3v5h4M9 13h7M9 17h7"/></svg>`,
  clock: `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>`,
  flame: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 22a7 7 0 0 0 7-7c0-3.5-2.4-5.5-4.5-8.5-.2 2.2-1.4 3.2-2.5 4.1C11.8 7.2 10 4.8 8 3 8 7.5 5 10 5 15a7 7 0 0 0 7 7Z"/><path d="M12 22a3.5 3.5 0 0 0 3.5-3.5c0-1.6-1-2.7-2.4-4.2-.2 1.2-.8 1.8-1.5 2.3-.4-1.4-1.1-2.4-2-3.3-.1 2-1.1 3.2-1.1 5.2A3.5 3.5 0 0 0 12 22Z"/></svg>`,
  edit: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m4 16.5-.8 4.3 4.3-.8L19.8 7.7a2.1 2.1 0 0 0-3-3Z"/><path d="m15.5 6 3 3"/></svg>`,
  image: `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/></svg>`,
  camera: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h3l1.5-2h7L17 7h3a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1Z"/><circle cx="12" cy="13" r="3.5"/></svg>`,
  trash: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M10 11v6m4-6v6M6 7l1 14h10l1-14M9 7V4h6v3"/></svg>`
};

const iconHTML = (name, className = "ui-icon") =>
  `<span class="${className}" aria-hidden="true">${ICONS[name] || ""}</span>`;

const grid = $("grid");
const emptyState = $("emptyState");
const noResults = $("noResults");
const toolbar = $("toolbar");
const searchDock = $("searchDock");
const statsPreview = $("statsPreview");
const statsPreviewCards = $("statsPreviewCards");
const searchInput = $("searchInput");
const sortSelect = $("sortSelect");
const fileInput = $("fileInput");
const dropOverlay = $("dropOverlay");
const chips = [...document.querySelectorAll(".chip")];

const collectionHeader = $("collectionHeader");
const collectionTitle = $("collectionTitleText");
const collectionCount = $("collectionCount");
const collectionSort = $("collectionSort");
const collectionSortRow = $("collectionSortRow");

let books = [];
let collections = [];
let filter = "all";
let query = "";
let currentCollectionId = null;
const coverUrls = new Map();
const collectionCoverUrls = new Map();

// ------------------------------------------
// Dados auxiliares
// ------------------------------------------

function newId() {
  return globalThis.crypto?.randomUUID?.() ||
    `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function titleFromFileName(name) {
  return name
    .replace(/\.[^.]+$/, "")
    .replace(/[_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim() || name;
}

const compareNames = (a, b) =>
  a.localeCompare(b, "pt-BR", { numeric: true, sensitivity: "base" });

const booksOf = collectionId => books.filter(book => book.collectionId === collectionId);
const freeBooks = () => books.filter(book => !book.collectionId);
const findCollection = id => collections.find(collection => collection.id === id);

function progressOf(book) {
  const progress = getProgress(book.id);
  const total = progress?.total || book.pages || 0;

  if (!progress || !total) return { page: 0, total, ratio: 0, finished: false };

  return {
    page: progress.page,
    total,
    ratio: Math.min(1, progress.page / total),
    finished: progress.page >= total
  };
}

function coverUrl(book) {
  if (!book.cover) return "";

  if (!coverUrls.has(book.id)) {
    coverUrls.set(book.id, URL.createObjectURL(book.cover));
  }

  return coverUrls.get(book.id);
}

function collectionCoverUrl(collection) {
  if (!collection?.cover) return "";

  const cached = collectionCoverUrls.get(collection.id);
  if (cached?.blob === collection.cover) return cached.url;
  if (cached) URL.revokeObjectURL(cached.url);

  const url = URL.createObjectURL(collection.cover);
  collectionCoverUrls.set(collection.id, { blob: collection.cover, url });
  return url;
}

function releaseCollectionCoverUrl(id) {
  const cached = collectionCoverUrls.get(id);
  if (!cached) return;
  URL.revokeObjectURL(cached.url);
  collectionCoverUrls.delete(id);
}

// ------------------------------------------
// Filtros e busca
// ------------------------------------------

function bookMatchesFilter(book) {
  if (filter === "favorites") return Boolean(book.favorite);

  if (filter === "reading") {
    const { page, finished } = progressOf(book);
    return page > 0 && !finished;
  }

  return true;
}

const bookMatchesText = (book, text) =>
  !text || normalizeText(book.title).includes(text) ||
  normalizeText(book.fileName || "").includes(text);

// Uma coleção passa no filtro se tiver ao menos um arquivo que passe
// (em "Todos", todas passam, inclusive as vazias).
function collectionMatchesFilter(collection) {
  return filter === "all" || booksOf(collection.id).some(bookMatchesFilter);
}

function collectionLastRead(collection) {
  return Math.max(0, ...booksOf(collection.id).map(book => book.lastRead || 0));
}

function sortBooksGlobal(list) {
  const order = sortSelect.value;

  return list.sort((a, b) => {
    if (order === "name") return compareNames(a.title, b.title);
    if (order === "added") return b.addedAt - a.addedAt;
    return (b.lastRead || 0) - (a.lastRead || 0) || b.addedAt - a.addedAt;
  });
}

function sortCollectionsGlobal(list) {
  const order = sortSelect.value;

  return list.sort((a, b) => {
    if (order === "name") return compareNames(a.name, b.name);
    if (order === "added") return b.createdAt - a.createdAt;
    return collectionLastRead(b) - collectionLastRead(a) || b.createdAt - a.createdAt;
  });
}

// Ordenação própria de cada coleção.
function sortBooksInCollection(list, mode) {
  return list.sort((a, b) => {
    if (mode === "za") return compareNames(b.title, a.title);

    if (mode === "fav") {
      return Number(Boolean(b.favorite)) - Number(Boolean(a.favorite)) ||
        compareNames(a.title, b.title);
    }

    return compareNames(a.title, b.title);
  });
}

// Biblioteca principal: coleções + arquivos soltos.
// Com busca: coleção aparece se o NOME bate; um arquivo dentro de coleção
// aparece (uma vez só) se o nome dele bate e o nome da coleção não bateu.
function libraryItems() {
  const text = normalizeText(query);
  const visibleCollections = [];
  const visibleBooks = [];

  for (const collection of collections) {
    const nameMatches = text && normalizeText(collection.name).includes(text);

    if (!text || nameMatches) {
      if (collectionMatchesFilter(collection)) visibleCollections.push(collection);
      continue;
    }

    for (const book of booksOf(collection.id)) {
      if (bookMatchesText(book, text) && bookMatchesFilter(book)) {
        visibleBooks.push({ book, collection });
      }
    }
  }

  for (const book of freeBooks()) {
    if (bookMatchesText(book, text) && bookMatchesFilter(book)) {
      visibleBooks.push({ book, collection: null });
    }
  }

  const orderedBooks = sortBooksGlobal(visibleBooks.map(item => item.book))
    .map(book => visibleBooks.find(item => item.book === book));

  return { collections: sortCollectionsGlobal(visibleCollections), books: orderedBooks };
}

// ------------------------------------------
// Cartões
// ------------------------------------------

const DOTS_ICON = `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="12" cy="5" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="12" cy="19" r="2"/></svg>`;

const menuButtonHTML = label => `
  <button type="button" class="card-menu-btn" data-action="menu"
    aria-haspopup="menu" aria-expanded="false" aria-label="${label}">${DOTS_ICON}</button>`;

function bookCardHTML(book, { collection = null, insideCollection = false } = {}) {
  const title = escapeHTML(book.title);
  const label = FORMAT_LABELS[book.format] || "";
  const cover = coverUrl(book);
  const { page, total, ratio, finished } = progressOf(book);

  const progressText = finished
    ? "Concluído"
    : page > 0
      ? `Página ${page} de ${total}`
      : "Não iniciado";

  const meta = [formatFileSize(book.size), book.pages ? `${book.pages} páginas` : ""]
    .filter(Boolean)
    .join(" · ");

  const inCollectionTag = collection
    ? `<button class="in-collection" type="button" data-action="open-collection"
         data-collection-id="${escapeHTML(collection.id)}"
         title="Abrir a coleção ${escapeHTML(collection.name)}">
         Em: ${escapeHTML(collection.name)}
       </button>`
    : "";

  const removeButton = insideCollection
    ? `<button type="button" data-action="uncollect" class="muted">Tirar da coleção</button>`
    : "";

  return `
    <article class="card file-card" data-id="${escapeHTML(book.id)}">
      <button class="card-open" type="button" data-action="open"
        aria-label="Ler ${title}">
        <span class="cover">
          ${cover
            ? `<img src="${cover}" alt="" loading="lazy" draggable="false">`
            : `<span class="cover-placeholder">${escapeHTML(label)}</span>`}
          <span class="badge">${escapeHTML(label)}</span>
        </span>
      </button>

      <button class="fav-btn" type="button" data-action="favorite"
        aria-pressed="${Boolean(book.favorite)}"
        aria-label="${book.favorite ? "Remover dos favoritos" : "Adicionar aos favoritos"}">
        ${book.favorite ? "★" : "☆"}
      </button>

      <div class="card-body">
        <h3 class="card-title" title="${title}">${iconHTML("book", "card-title-icon")}<span class="card-title-text">${title}</span></h3>
        ${inCollectionTag}
        <p class="card-meta">${escapeHTML(meta)}</p>
        <div class="progress-line" aria-hidden="true">
          <span style="width:${Math.round(ratio * 100)}%"></span>
        </div>
        <p class="card-progress">${progressText}</p>
        <div class="card-actions">
          <div class="card-action-pair">
            <button type="button" data-action="rename" class="act-rename">Renomear</button>
            <button type="button" data-action="delete" class="act-delete">Excluir</button>
          </div>
          ${removeButton}
          ${menuButtonHTML(`Mais opções de ${title}`)}
        </div>
      </div>
    </article>`;
}

function collectionCardHTML(collection) {
  const items = sortBooksInCollection(booksOf(collection.id), "fav");
  const name = escapeHTML(collection.name);
  const covers = items.map(coverUrl).filter(Boolean).slice(0, 4);
  const count = items.length;
  const customCover = collectionCoverUrl(collection);

  const tiles = covers.length
    ? covers.map(url => `<img src="${url}" alt="" loading="lazy" draggable="false">`).join("")
    : `<span class="cover-placeholder">${count ? "COLEÇÃO" : "VAZIA"}</span>`;

  const coverMarkup = customCover
    ? `<span class="cover collection-cover"><img src="${customCover}" alt="" loading="lazy" draggable="false"><span class="badge">COLEÇÃO</span></span>`
    : `<span class="cover mosaic mosaic-${Math.max(1, covers.length)}">
          ${tiles}
          <span class="badge">COLEÇÃO</span>
        </span>`;

  return `
    <article class="card collection-card" data-collection-id="${escapeHTML(collection.id)}">
      <button class="card-open" type="button" data-action="open-collection"
        aria-label="Abrir a coleção ${name}">
        ${coverMarkup}
      </button>

      <div class="card-body">
        <h3 class="card-title" title="${name}">${iconHTML("folder", "card-title-icon")}<span class="card-title-text">${name}</span></h3>
        <div class="card-foot">
          <p class="card-meta">${count} ${count === 1 ? "arquivo" : "arquivos"}</p>
          ${menuButtonHTML(`Mais opções da coleção ${name}`)}
        </div>
      </div>
    </article>`;
}

// ------------------------------------------
// Desenho da tela
// ------------------------------------------

function renderLibrary() {
  const { collections: cols, books: items } = libraryItems();
  const parts = [];

  if (cols.length) {
    if (items.length) parts.push(`<h2 class="section-title">${iconHTML("folder", "section-title-icon")}Coleções</h2>`);
    parts.push(...cols.map(collectionCardHTML));
  }

  if (items.length) {
    if (cols.length) parts.push(`<h2 class="section-title">${iconHTML("book", "section-title-icon")}Arquivos</h2>`);
    parts.push(...items.map(item => bookCardHTML(item.book, { collection: item.collection })));
  }

  grid.innerHTML = parts.join("");

  const hasAnything = books.length > 0 || collections.length > 0;

  emptyState.hidden = hasAnything;
  noResults.hidden = !hasAnything || cols.length + items.length > 0;
}

function renderCollection(collection) {
  const text = normalizeText(query);

  const items = sortBooksInCollection(
    booksOf(collection.id).filter(book => bookMatchesText(book, text) && bookMatchesFilter(book)),
    collection.sort || "az"
  );

  const total = booksOf(collection.id).length;

  collectionTitle.textContent = collection.name;
  collectionCount.textContent = `${total} ${total === 1 ? "arquivo" : "arquivos"}`;
  collectionSort.value = collection.sort || "az";

  grid.innerHTML = items
    .map(book => bookCardHTML(book, { insideCollection: true }))
    .join("");

  emptyState.hidden = true;

  if (!items.length) {
    noResults.textContent = total
      ? "Nenhum arquivo desta coleção corresponde à busca."
      : "Esta coleção está vazia. Use o botão + para adicionar arquivos.";
    noResults.hidden = false;
  } else {
    noResults.hidden = true;
  }
}

function render() {
  const collection = currentCollectionId ? findCollection(currentCollectionId) : null;

  if (currentCollectionId && !collection) currentCollectionId = null;

  const hasAnything = books.length > 0 || collections.length > 0;

  noResults.textContent = "Nenhum título encontrado.";
  toolbar.hidden = !hasAnything;
  searchDock.hidden = !hasAnything;
  statsPreview.hidden = !hasAnything || Boolean(collection);
  collectionHeader.hidden = !collection;
  collectionSortRow.hidden = !collection;
  sortSelect.hidden = Boolean(collection);
  searchInput.placeholder = collection
    ? "Buscar nesta coleção"
    : "Buscar arquivos e coleções";

  if (collection) renderCollection(collection);
  else renderLibrary();

  updateFabForView();
  if (hasAnything && !collection) refreshStatsPreview();

  // Libera URLs temporárias de capas cujos registros foram removidos.
  for (const [id, url] of coverUrls) {
    if (!books.some(book => book.id === id)) {
      URL.revokeObjectURL(url);
      coverUrls.delete(id);
    }
  }
  for (const id of collectionCoverUrls.keys()) {
    if (!collections.some(collection => collection.id === id)) releaseCollectionCoverUrl(id);
  }
}

// ------------------------------------------
// Navegação entre biblioteca e coleção
// ------------------------------------------

function openCollection(id) {
  if (!findCollection(id)) return;

  query = "";
  searchInput.value = "";
  currentCollectionId = id;
  history.pushState({ collection: id }, "");
  render();
  window.scrollTo({ top: 0 });
}

function leaveCollection() {
  if (!currentCollectionId) return false;

  if (history.state?.collection) {
    history.back(); // o "popstate" cuida do resto
  } else {
    currentCollectionId = null;
    render();
  }

  return true;
}

window.addEventListener("popstate", event => {
  closeCardMenu({ restoreFocus: false });

  const id = event.state?.collection || null;

  currentCollectionId = id && findCollection(id) ? id : null;
  query = "";
  searchInput.value = "";
  render();
});

$("collectionBack").addEventListener("click", leaveCollection);

// ------------------------------------------
// Adicionar arquivos
// ------------------------------------------

async function makeCover(source) {
  try {
    const blob = await source.getPage(0, { width: 480, height: 720 });
    const bitmap = await createImageBitmap(blob);
    const scale = Math.min(1, 360 / bitmap.width);

    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close?.();

    return await new Promise(resolve => canvas.toBlob(resolve, "image/jpeg", 0.8));
  } catch (error) {
    console.warn("Não foi possível criar a capa:", error);
    return null;
  }
}

let adding = false;
let importTarget = null; // coleção que vai receber os próximos arquivos importados

// collectionId: se informado, os arquivos importados já entram nessa coleção.
async function addFiles(fileList, collectionId = null) {
  const files = [...fileList];
  if (!files.length || adding) return;

  const target = collectionId && findCollection(collectionId) ? collectionId : null;

  adding = true;
  document.body.classList.add("busy");
  navigator.storage?.persist?.().catch(() => {});

  let added = 0;
  let duplicates = 0;
  let moved = 0;
  const failures = [];

  for (const [position, file] of files.entries()) {
    showToast(`Adicionando ${position + 1} de ${files.length}: ${file.name}`, 60000);

    try {
      const format = await sniffFormat(file);

      if (!format) {
        failures.push(`${file.name} (formato não reconhecido)`);
        continue;
      }

      const signature = `${file.name}|${file.size}|${file.lastModified}`;

      const existing = books.find(book => book.signature === signature);

      if (existing) {
        if (target && !existing.collectionId) {
          // Já estava na biblioteca, solto: só entra na coleção (sem duplicar o arquivo).
          await assignBooks([existing.id], target);
          existing.collectionId = target;
          moved += 1;
          render();
        } else if (target && existing.collectionId && existing.collectionId !== target) {
          failures.push(`${file.name} (já está na coleção “${findCollection(existing.collectionId)?.name}”)`);
        } else {
          duplicates += 1;
        }

        continue;
      }

      const source = await openSource(file);
      const cover = await makeCover(source);
      const pages = source.pageCount;
      source.destroy();

      const book = {
        id: newId(),
        title: titleFromFileName(file.name),
        fileName: file.name,
        size: file.size,
        format,
        pages,
        signature,
        addedAt: Date.now(),
        lastRead: 0,
        favorite: false,
        collectionId: target,
        cover
      };

      await addBook(book, file);
      books.push(book);
      added += 1;
      render();
    } catch (error) {
      console.error("Erro ao adicionar arquivo:", error);

      const reason = error?.name === "QuotaExceededError"
        ? "sem espaço no dispositivo"
        : error.message;

      failures.push(`${file.name} (${reason})`);
    }
  }

  adding = false;
  document.body.classList.remove("busy");

  const parts = [];
  if (added) {
    parts.push(
      `${added} adicionado${added > 1 ? "s" : ""}` +
      (target ? ` à coleção “${findCollection(target)?.name}”` : "")
    );
  }
  if (moved) parts.push(`${moved} já existia${moved > 1 ? "m" : ""} na biblioteca e entrou na coleção`);
  if (duplicates) parts.push(`${duplicates} já existia${duplicates > 1 ? "m" : ""}`);
  if (failures.length) parts.push(`falhou: ${failures.join("; ")}`);

  showToast(parts.join(" · ") || "Nada foi adicionado.", failures.length ? 6000 : 3000);
}

// ------------------------------------------
// Ações dos arquivos
// ------------------------------------------

async function openBook(book) {
  let blob;

  try {
    blob = await getBookFile(book.id);
  } catch (error) {
    console.error(error);
  }

  if (!blob) {
    showToast("Não encontrei o arquivo no dispositivo. Adicione-o novamente.");
    return;
  }

  const file = new File([blob], book.fileName, { type: blob.type });
  const saved = getProgress(book.id);

  // Se já terminou, recomeça do início; senão, continua de onde parou.
  const startPage = saved && saved.page < (saved.total || Infinity) ? saved.page : 1;

  startTracking();

  openReader({
    file,
    title: book.title,
    startPage,
    onPageChange: (page, total) => {
      saveProgress(book.id, page, total);
      notePage(book.id, page - 1);
    },
    onClose: () => {
      stopTracking();
      book.lastRead = Date.now();
      updateBook(book.id, { lastRead: book.lastRead }).catch(() => {});
      render();
    }
  });
}

async function toggleFavorite(book) {
  book.favorite = !book.favorite;
  await updateBook(book.id, { favorite: book.favorite }).catch(() => {});
  render();
}

async function renameBook(book) {
  const name = window.prompt("Novo título:", book.title);
  if (name === null) return;

  const title = name.trim();
  if (!title) return;

  book.title = title;
  await updateBook(book.id, { title }).catch(() => {});
  render();
}

async function removeBook(book) {
  if (!window.confirm(`Excluir "${book.title}" da biblioteca?`)) return;

  try {
    await deleteBook(book.id);
  } catch (error) {
    showToast("Não foi possível excluir. Tente novamente.");
    return;
  }

  removeProgress(book.id);
  books = books.filter(item => item.id !== book.id);
  render();
}

async function removeFromCollection(book) {
  try {
    await assignBooks([book.id], null);
  } catch (error) {
    showToast("Não foi possível tirar o arquivo da coleção.");
    return;
  }

  book.collectionId = null;
  render();
  showToast("O arquivo voltou para a biblioteca.");
}

grid.addEventListener("click", event => {
  const button = event.target.closest("[data-action]");
  if (!button) return;

  const action = button.dataset.action;

  if (action === "menu") {
    openMenuForCard(button.closest(".card"), { el: button });
    return;
  }

  if (action === "open-collection") {
    const id = button.closest("[data-collection-id]")?.dataset.collectionId;
    if (id) openCollection(id);
    return;
  }

  const card = button.closest(".card");
  const book = books.find(item => item.id === card?.dataset.id);
  if (!book) return;

  const actions = {
    open: openBook,
    favorite: toggleFavorite,
    rename: renameBook,
    delete: removeBook,
    uncollect: removeFromCollection
  };

  actions[action]?.(book);
});

// ------------------------------------------
// Coleções: criar, adicionar arquivos, renomear, ordenar, excluir
// ------------------------------------------

const collectionModal = $("collectionModal");
const collectionForm = $("collectionForm");
const collectionNameField = $("collectionNameField");
const collectionNameInput = $("collectionName");
const collectionError = $("collectionError");
const collectionModalTitle = $("collectionModalTitle");
const collectionSubmit = $("collectionSubmit");
const pickerLegend = $("pickerLegend");
const pickerSearch = $("pickerSearch");
const pickerList = $("pickerList");
const pickerEmpty = $("pickerEmpty");
const collectionCoverEditor = $("collectionCoverEditor");
const collectionCoverPreview = $("collectionCoverPreview");
const collectionCoverPreviewImage = $("collectionCoverPreviewImage");
const collectionCoverGalleryInput = $("collectionCoverGalleryInput");
const collectionCoverCameraInput = $("collectionCoverCameraInput");
let collectionCoverFile = null;
let collectionCoverPreviewUrl = "";
let coverSelectionTarget = null; // { type: "create" } ou { type: "collection", id }
let collectionDialog = null; // { mode: "create" | "add", collectionId, preselect? }
let releaseDialogFocus = null;

function lockScroll(locked) {
  document.body.classList.toggle("modal-open", locked);
}

function nameIsTaken(name, ignoreId = null) {
  const wanted = normalizeText(name);

  return collections.some(collection =>
    collection.id !== ignoreId && normalizeText(collection.name) === wanted
  );
}

function renderPicker() {
  const text = normalizeText(pickerSearch.value);
  const available = freeBooks();

  // Arquivo escolhido no menu ⋮ para "Criar coleção": aparece mesmo que já esteja em outra coleção.
  const preselected = collectionDialog?.preselect
    ? books.find(book => book.id === collectionDialog.preselect)
    : null;

  if (preselected && preselected.collectionId) available.push(preselected);

  const shown = available
    .filter(book => !text || normalizeText(book.title).includes(text))
    .sort((a, b) => compareNames(a.title, b.title));

  const checked = new Set(
    [...pickerList.querySelectorAll("input:checked")].map(input => input.value)
  );

  pickerList.innerHTML = shown.map(book => {
    const cover = coverUrl(book);

    return `
      <label class="pick">
        <input type="checkbox" value="${escapeHTML(book.id)}" ${checked.has(book.id) ? "checked" : ""}>
        ${cover
          ? `<img src="${cover}" alt="" draggable="false">`
          : `<span class="pick-cover"></span>`}
        <span class="pick-title">${escapeHTML(book.title)}</span>
        <span class="pick-format">${escapeHTML(FORMAT_LABELS[book.format] || "")}</span>
      </label>`;
  }).join("");

  pickerEmpty.hidden = shown.length > 0;

  if (!shown.length) {
    pickerEmpty.textContent = available.length
      ? "Nenhum arquivo encontrado."
      : "Não há arquivos livres: todos já estão em coleções, ou a biblioteca está vazia.";
  }
}

function clearCollectionCoverPreview() {
  if (collectionCoverPreviewUrl) URL.revokeObjectURL(collectionCoverPreviewUrl);
  collectionCoverPreviewUrl = "";
  collectionCoverFile = null;
  collectionCoverPreviewImage.removeAttribute("src");
  collectionCoverPreview.hidden = true;
}

function showCollectionCoverPreview(file) {
  if (collectionCoverPreviewUrl) URL.revokeObjectURL(collectionCoverPreviewUrl);
  collectionCoverPreviewUrl = URL.createObjectURL(file);
  collectionCoverPreviewImage.src = collectionCoverPreviewUrl;
  collectionCoverPreview.hidden = false;
}

function requestCoverImage(source, target) {
  coverSelectionTarget = target;
  const input = source === "camera" ? collectionCoverCameraInput : collectionCoverGalleryInput;
  input.value = "";
  input.click();
}

async function saveSelectedCollectionCover(file, target) {
  if (!file || !target) return;
  // Alguns provedores Android entregam a imagem sem MIME; o input já filtra image/*.
  if (file.type && !file.type.startsWith("image/")) {
    showToast("Escolha um arquivo de imagem válido.");
    return;
  }

  if (target.type === "create") {
    collectionCoverFile = file;
    showCollectionCoverPreview(file);
    return;
  }

  const collection = findCollection(target.id);
  if (!collection) {
    showToast("Esta coleção não está mais disponível.");
    return;
  }

  try {
    const updated = { ...collection, cover: file };
    await saveCollection(updated);
    Object.assign(collection, updated);
    releaseCollectionCoverUrl(collection.id);
    render();
    showToast("Capa da coleção atualizada.");
  } catch (error) {
    console.error("Não foi possível salvar a capa da coleção:", error);
    showToast("Não foi possível salvar a capa. Tente novamente.");
  }
}

function removeSelectedCollectionCover() {
  clearCollectionCoverPreview();
}

collectionCoverGalleryInput.addEventListener("change", async () => {
  const target = coverSelectionTarget;
  coverSelectionTarget = null;
  const file = collectionCoverGalleryInput.files?.[0];
  if (file) await saveSelectedCollectionCover(file, target);
});

collectionCoverCameraInput.addEventListener("change", async () => {
  const target = coverSelectionTarget;
  coverSelectionTarget = null;
  const file = collectionCoverCameraInput.files?.[0];
  if (file) await saveSelectedCollectionCover(file, target);
});

for (const input of [collectionCoverGalleryInput, collectionCoverCameraInput]) {
  input.addEventListener("cancel", () => { coverSelectionTarget = null; });
}

collectionCoverEditor.addEventListener("click", event => {
  const button = event.target.closest("[data-cover-source]");
  if (!button || !collectionDialog || collectionDialog.mode !== "create") return;
  requestCoverImage(button.dataset.coverSource, { type: "create" });
});

$("collectionCoverRemove").addEventListener("click", removeSelectedCollectionCover);

function openCollectionDialog(dialog) {
  collectionDialog = dialog;

  const adding = dialog.mode === "add";
  const target = adding ? findCollection(dialog.collectionId) : null;

  collectionModalTitle.textContent = adding
    ? `Adicionar à coleção “${target?.name || ""}”`
    : "Nova coleção";
  collectionSubmit.textContent = adding ? "ADICIONAR" : "CRIAR";
  pickerLegend.textContent = adding ? "Escolha os arquivos" : "Arquivos da coleção (opcional)";
  collectionNameField.hidden = adding;
  collectionNameInput.value = "";
  collectionError.hidden = true;
  clearCollectionCoverPreview();
  collectionCoverEditor.hidden = adding;
  pickerSearch.value = "";
  pickerList.innerHTML = "";

  renderPicker();

  if (dialog.preselect) {
    const box = [...pickerList.querySelectorAll("input")].find(input => input.value === dialog.preselect);
    if (box) box.checked = true;
  }

  collectionModal.hidden = false;
  lockScroll(true);

  releaseDialogFocus?.();
  releaseDialogFocus = trapFocus(
    collectionForm,
    adding ? pickerSearch : collectionNameInput
  );
}

function closeCollectionDialog() {
  if (collectionModal.hidden) return false;

  collectionModal.hidden = true;
  collectionDialog = null;
  clearCollectionCoverPreview();
  coverSelectionTarget = null;
  releaseDialogFocus?.();
  releaseDialogFocus = null;
  lockScroll(false);
  return true;
}

function showFormError(message) {
  collectionError.textContent = message;
  collectionError.hidden = false;
}

collectionForm.addEventListener("submit", async event => {
  event.preventDefault();
  if (!collectionDialog) return;

  const ids = [...pickerList.querySelectorAll("input:checked")].map(input => input.value);

  // Só aceita arquivos que continuam livres (evita duplicar ou apontar para algo que sumiu).
  const validIds = ids.filter(id => {
    const book = books.find(item => item.id === id);
    return book && (!book.collectionId || (collectionDialog.mode === "create" && id === collectionDialog.preselect));
  });

  collectionSubmit.disabled = true;

  try {
    if (collectionDialog.mode === "add") {
      if (!validIds.length) {
        showFormError("Escolha ao menos um arquivo.");
        return;
      }

      const id = collectionDialog.collectionId;
      await assignBooks(validIds, id);
      validIds.forEach(bookId => {
        books.find(book => book.id === bookId).collectionId = id;
      });

      closeCollectionDialog();
      render();
      showToast(`${validIds.length} ${validIds.length === 1 ? "arquivo adicionado" : "arquivos adicionados"} à coleção.`);
      return;
    }

    const name = collectionNameInput.value.replace(/\s+/g, " ").trim();

    if (!name) {
      showFormError("Dê um nome para a coleção.");
      collectionNameInput.focus();
      return;
    }

    if (nameIsTaken(name)) {
      showFormError("Já existe uma coleção com esse nome.");
      collectionNameInput.focus();
      return;
    }

    const collection = { id: newId(), name, createdAt: Date.now(), sort: "az" };
    if (collectionCoverFile) collection.cover = collectionCoverFile;

    await saveCollection(collection, validIds);
    collections.push(collection);
    validIds.forEach(bookId => {
      books.find(book => book.id === bookId).collectionId = collection.id;
    });

    closeCollectionDialog();
    render();
    showToast(`Coleção “${name}” criada.`);
  } catch (error) {
    console.error("Erro ao salvar a coleção:", error);
    showFormError("Não foi possível salvar. Tente novamente.");
  } finally {
    collectionSubmit.disabled = false;
  }
});

$("collectionCancel").addEventListener("click", closeCollectionDialog);
collectionModal.addEventListener("click", event => {
  if (event.target === collectionModal) closeCollectionDialog();
});
pickerSearch.addEventListener("input", renderPicker);

// Renomear / excluir coleção (usados pelo menu ⋮ do cabeçalho e dos cards)
async function renameCollection(collection) {
  if (!collection) return;

  const input = window.prompt("Novo nome da coleção:", collection.name);
  if (input === null) return;

  const name = input.replace(/\s+/g, " ").trim();
  if (!name || name === collection.name) return;

  if (nameIsTaken(name, collection.id)) {
    showToast("Já existe uma coleção com esse nome.");
    return;
  }

  try {
    await saveCollection({ ...collection, name });
    collection.name = name;
    render();
  } catch (error) {
    showToast("Não foi possível renomear a coleção.");
  }
}

async function removeCollection(collection) {
  if (!collection) return;

  const count = booksOf(collection.id).length;
  const note = count
    ? `\n\nOs ${count} arquivo${count > 1 ? "s" : ""} continuam na biblioteca.`
    : "";

  if (!window.confirm(`Excluir a coleção "${collection.name}"?${note}`)) return;

  try {
    await deleteCollection(collection.id);
  } catch (error) {
    showToast("Não foi possível excluir a coleção.");
    return;
  }

  books.filter(book => book.collectionId === collection.id)
    .forEach(book => { book.collectionId = null; });
  collections = collections.filter(item => item.id !== collection.id);

  leaveCollection();
  render();
  showToast("Coleção excluída. Os arquivos foram mantidos.");
}

// Ordenação individual (e salva) de cada coleção
collectionSort.addEventListener("change", async () => {
  const collection = findCollection(currentCollectionId);
  if (!collection) return;

  collection.sort = collectionSort.value;
  render();

  try {
    await saveCollection({ ...collection });
  } catch (error) {
    showToast("Não foi possível salvar a ordenação.");
  }
});

// ------------------------------------------
// Menus ⋮ e pressão longa
// ------------------------------------------

const menuBackdrop = document.createElement("div");
menuBackdrop.className = "popup-backdrop";
menuBackdrop.hidden = true;

const popupMenu = document.createElement("div");
popupMenu.className = "popup-menu";
popupMenu.setAttribute("role", "menu");
popupMenu.hidden = true;

document.body.append(menuBackdrop, popupMenu);

let menuView = null;      // { title?, back?, items: [{ label, run, keepOpen, danger, disabled, note }] }
let menuAnchor = null;    // { el } (botão ⋮) ou { x, y } (pressão longa)
let menuOpenedAt = 0;
let menuTrigger = null;   // botão ⋮ que abriu o menu (recebe o foco ao fechar)

const isCardMenuOpen = () => !popupMenu.hidden;

function placeCardMenu() {
  if (!isCardMenuOpen() || !menuAnchor) return;

  const margin = 8;
  const viewWidth = document.documentElement.clientWidth;
  const viewHeight = window.innerHeight;

  popupMenu.style.left = "0px";
  popupMenu.style.top = "0px";

  const { width, height } = popupMenu.getBoundingClientRect();
  let left;
  let top;

  if (menuAnchor.el?.isConnected) {
    const rect = menuAnchor.el.getBoundingClientRect();
    left = rect.right - width;
    top = rect.bottom + 6;
    if (top + height > viewHeight - margin) top = rect.top - height - 6;
  } else {
    left = (menuAnchor.x ?? viewWidth / 2) - width / 2;
    top = (menuAnchor.y ?? viewHeight / 2) + 10;
    if (top + height > viewHeight - margin) top = (menuAnchor.y ?? viewHeight / 2) - height - 10;
  }

  // Nunca deixa o menu sair da tela.
  left = Math.max(margin, Math.min(left, viewWidth - width - margin));
  top = Math.max(margin, Math.min(top, viewHeight - height - margin));

  popupMenu.style.left = `${Math.round(left)}px`;
  popupMenu.style.top = `${Math.round(top)}px`;
}

function renderCardMenu(view, { focusFirst = false } = {}) {
  menuView = view;

  const head = view.title
    ? `<div class="popup-menu-head">
         <button type="button" class="popup-menu-back" data-menu-back aria-label="Voltar">‹</button>
         <span>${escapeHTML(view.title)}</span>
       </div>`
    : "";

  popupMenu.innerHTML = head + `<div class="popup-menu-list">${view.items.map((item, index) => `
    <button type="button" role="menuitem" class="popup-menu-item${item.danger ? " is-danger" : ""}"
      data-menu-index="${index}" ${item.disabled ? "disabled" : ""}>
      ${item.icon ? iconHTML(item.icon, "popup-menu-icon") : ""}
      <span class="popup-menu-label">${escapeHTML(item.label)}</span>
      ${item.note ? `<span class="popup-menu-note">${escapeHTML(item.note)}</span>` : ""}
      ${item.keepOpen && !item.disabled ? `<span class="popup-menu-arrow" aria-hidden="true">›</span>` : ""}
    </button>`).join("")}</div>`;

  placeCardMenu();

  if (focusFirst) {
    popupMenu.querySelector(".popup-menu-item:not(:disabled)")?.focus({ preventScroll: true });
  }
}

function openCardMenuView(view, anchor) {
  closeCardMenu({ restoreFocus: false });

  menuAnchor = anchor;
  menuTrigger = anchor.el || null;
  menuOpenedAt = Date.now();

  menuBackdrop.hidden = false;
  popupMenu.hidden = false;
  menuTrigger?.setAttribute("aria-expanded", "true");

  // Foco no primeiro item só quando o menu abre pelo botão (teclado/leitor de tela);
  // na pressão longa o foco não importa e evita rolagem.
  renderCardMenu(view, { focusFirst: Boolean(anchor.el) });
}

function closeCardMenu({ restoreFocus = true } = {}) {
  if (popupMenu.hidden) return false;

  popupMenu.hidden = true;
  menuBackdrop.hidden = true;
  popupMenu.innerHTML = "";
  menuView = null;

  menuTrigger?.setAttribute("aria-expanded", "false");
  if (restoreFocus && menuTrigger?.isConnected) menuTrigger.focus({ preventScroll: true });

  menuTrigger = null;
  menuAnchor = null;
  return true;
}

popupMenu.addEventListener("click", event => {
  event.stopPropagation();

  if (event.target.closest("[data-menu-back]")) {
    menuView?.back?.();
    return;
  }

  const button = event.target.closest("[data-menu-index]");
  const item = button && menuView?.items[Number(button.dataset.menuIndex)];
  if (!item || item.disabled) return;

  if (item.keepOpen) {
    item.run();
    return;
  }

  closeCardMenu({ restoreFocus: false });
  item.run();
});

// Toque fora do menu fecha. A pequena folga evita fechar no mesmo gesto que abriu (pressão longa).
menuBackdrop.addEventListener("click", () => {
  if (Date.now() - menuOpenedAt < 350) return;
  closeCardMenu();
});

menuBackdrop.addEventListener("contextmenu", event => event.preventDefault());
window.addEventListener("resize", () => placeCardMenu());
window.addEventListener("orientationchange", () => closeCardMenu({ restoreFocus: false }));

// --- Conteúdo dos menus

function addBookToCollection(book, collectionId) {
  const target = findCollection(collectionId);
  if (!target || book.collectionId === collectionId) return;

  assignBooks([book.id], collectionId)
    .then(() => {
      book.collectionId = collectionId;
      render();
      showToast(`“${book.title}” foi para a coleção “${target.name}”.`);
    })
    .catch(error => {
      console.error(error);
      showToast("Não foi possível adicionar o arquivo à coleção.");
    });
}

function bookMenuView(book) {
  return {
    items: [
      {
        label: "Criar coleção",
        run: () => openCollectionDialog({ mode: "create", preselect: book.id })
      },
      {
        label: "Adicionar à coleção",
        keepOpen: true,
        run: () => {
          renderCardMenu(addToCollectionView(book), { focusFirst: true });
        }
      }
    ]
  };
}

function addToCollectionView(book) {
  const list = [...collections].sort((a, b) => compareNames(a.name, b.name));

  const items = list.length
    ? list.map(collection => ({
        label: collection.name,
        note: collection.id === book.collectionId ? "atual" : "",
        disabled: collection.id === book.collectionId,
        run: () => addBookToCollection(book, collection.id)
      }))
    : [{ label: "Nenhuma coleção criada", disabled: true, run: () => {} }];

  return {
    title: "Adicionar à coleção",
    back: () => renderCardMenu(bookMenuView(book), { focusFirst: true }),
    items
  };
}

function collectionCoverMenuView(collection) {
  const items = [
    { label: "Escolher da galeria", icon: "image", run: () => requestCoverImage("gallery", { type: "collection", id: collection.id }) },
    { label: "Tirar foto", icon: "camera", run: () => requestCoverImage("camera", { type: "collection", id: collection.id }) }
  ];

  if (collection.cover) {
    items.push({ label: "Usar capa automática", icon: "folder", run: () => removeCollectionCover(collection) });
  }

  return {
    title: "Editar capa",
    back: () => renderCardMenu(collectionMenuView(collection), { focusFirst: true }),
    items
  };
}

async function removeCollectionCover(collection) {
  const current = findCollection(collection.id);
  if (!current?.cover) return;

  try {
    const updated = { ...current };
    delete updated.cover;
    await saveCollection(updated);
    Object.assign(current, updated);
    delete current.cover;
    releaseCollectionCoverUrl(current.id);
    render();
    showToast("Capa automática restaurada.");
  } catch (error) {
    console.error("Não foi possível remover a capa:", error);
    showToast("Não foi possível restaurar a capa automática.");
  }
}

function collectionMenuView(collection) {
  return {
    items: [
      { label: "Renomear coleção", icon: "edit", run: () => renameCollection(collection) },
      { label: "Editar capa", icon: "image", keepOpen: true, run: () => renderCardMenu(collectionCoverMenuView(collection), { focusFirst: true }) },
      { label: "Excluir coleção", icon: "trash", danger: true, run: () => removeCollection(collection) }
    ]
  };
}

function openMenuForCard(card, anchor) {
  if (!card) return;

  if (card.dataset.collectionId) {
    const collection = findCollection(card.dataset.collectionId);
    if (collection) openCardMenuView(collectionMenuView(collection), anchor);
    return;
  }

  const book = books.find(item => item.id === card.dataset.id);
  if (book) openCardMenuView(bookMenuView(book), anchor);
}

$("collectionMenuBtn").addEventListener("click", event => {
  const collection = findCollection(currentCollectionId);
  if (collection) openCardMenuView(collectionMenuView(collection), { el: event.currentTarget });
});

// --- Pressão longa (mais de 1 segundo) nos cards

const LONG_PRESS_MS = 1000;
const LONG_PRESS_TOLERANCE = 10; // px que o dedo pode se mover antes de virar rolagem

let pressTimer = null;
let pressOrigin = null;
let pressCard = null;
let swallowClick = false;

function cancelPress() {
  clearTimeout(pressTimer);
  pressTimer = null;
  pressOrigin = null;
  pressCard?.classList.remove("is-pressing");
  pressCard = null;
}

grid.addEventListener("pointerdown", event => {
  swallowClick = false;
  cancelPress();

  if (!event.isPrimary || event.button > 0) return;

  const card = event.target.closest(".card");
  if (!card) return;

  // Botões próprios do card (favorito, ações, ⋮, "Em: coleção") mantêm o toque normal.
  if (event.target.closest(".fav-btn, .card-actions, .in-collection, .card-menu-btn")) return;

  pressCard = card;
  pressOrigin = { x: event.clientX, y: event.clientY };
  card.classList.add("is-pressing");

  pressTimer = setTimeout(() => {
    const origin = pressOrigin;
    const target = pressCard;

    pressTimer = null;
    cancelPress();
    if (!origin || !target?.isConnected) return;

    // O "click" que o navegador gera ao soltar o dedo não pode abrir o arquivo/coleção.
    swallowClick = true;
    navigator.vibrate?.(15);
    openMenuForCard(target, { x: origin.x, y: origin.y });
  }, LONG_PRESS_MS);
});

grid.addEventListener("pointermove", event => {
  if (!pressOrigin) return;

  if (Math.hypot(event.clientX - pressOrigin.x, event.clientY - pressOrigin.y) > LONG_PRESS_TOLERANCE) {
    cancelPress();
  }
});

grid.addEventListener("pointerleave", cancelPress);

["pointerup", "pointercancel"].forEach(type => {
  window.addEventListener(type, () => {
    cancelPress();
    // O click vem logo após o pointerup; depois disso a trava é liberada.
    if (swallowClick) setTimeout(() => { swallowClick = false; }, 450);
  });
});

window.addEventListener("scroll", cancelPress, { passive: true });

// No Android, segurar o dedo dispara o menu de contexto do navegador (copiar/salvar imagem).
grid.addEventListener("contextmenu", event => {
  if (event.target.closest(".card")) event.preventDefault();
});

grid.addEventListener("dragstart", event => event.preventDefault());

// Captura antes do clique normal da grade.
grid.addEventListener("click", event => {
  if (!swallowClick) return;

  swallowClick = false;
  event.preventDefault();
  event.stopPropagation();
}, true);

// ------------------------------------------
// Busca, filtros e ordem
// ------------------------------------------

searchInput.addEventListener("input", () => {
  query = searchInput.value;
  render();
});

sortSelect.addEventListener("change", render);

chips.forEach(chip => {
  chip.addEventListener("click", () => {
    filter = chip.dataset.filter;
    chips.forEach(item => {
      item.classList.toggle("is-active", item === chip);
      item.setAttribute("aria-pressed", String(item === chip));
    });
    render();
  });
});

// ------------------------------------------
// Botão flutuante (+)
// ------------------------------------------

const fabButton = $("fabButton");
const fabMenu = $("fabMenu");
const fabBackdrop = $("fabBackdrop");

function setFabOpen(open) {
  fabMenu.hidden = !open;
  fabBackdrop.hidden = !open;
  fabButton.setAttribute("aria-expanded", String(open));
  fabButton.classList.toggle("is-open", open);
  fabButton.setAttribute("aria-label", open
    ? "Fechar menu"
    : currentCollectionId ? "Adicionar à coleção" : "Adicionar");

  // Reinicia a animação de entrada a cada abertura.
  fabMenu.classList.remove("is-entering");
  if (open) {
    void fabMenu.offsetWidth;
    fabMenu.classList.add("is-entering");
  }
}

const isFabOpen = () => !fabMenu.hidden;

// Na biblioteca: adicionar arquivo / criar coleção.
// Dentro de uma coleção: só colocar arquivos nela (da biblioteca ou do dispositivo).
function updateFabForView() {
  const inCollection = Boolean(currentCollectionId && findCollection(currentCollectionId));

  fabMenu.querySelectorAll("[data-context]").forEach(item => {
    item.hidden = item.dataset.context !== (inCollection ? "collection" : "library");
  });

  const libraryItem = fabMenu.querySelector('[data-fab="add-from-library"]');
  const free = freeBooks().length;

  libraryItem.disabled = free === 0;
  $("fabLibraryLabel").textContent = free
    ? `Adicionar da biblioteca (${free})`
    : "Nenhum arquivo livre na biblioteca";

  fabButton.setAttribute("aria-label", isFabOpen()
    ? "Fechar menu"
    : inCollection ? "Adicionar à coleção" : "Adicionar");
  fabMenu.setAttribute("aria-label", inCollection ? "Adicionar à coleção" : "Adicionar");
}

fabButton.addEventListener("click", () => {
  const opening = !isFabOpen();
  if (opening) updateFabForView();
  setFabOpen(opening);
  if (opening) fabMenu.querySelector(".fab-item:not([hidden]):not(:disabled)")?.focus({ preventScroll: true });
});

fabBackdrop.addEventListener("click", () => setFabOpen(false));

fabMenu.addEventListener("click", event => {
  const item = event.target.closest("[data-fab]");
  if (!item) return;

  setFabOpen(false);

  switch (item.dataset.fab) {
    case "add-file":
      importTarget = null;
      fileInput.click();
      break;

    case "import-device":
      importTarget = currentCollectionId;
      fileInput.click();
      break;

    case "add-from-library":
      if (currentCollectionId) {
        openCollectionDialog({ mode: "add", collectionId: currentCollectionId });
      }
      break;

    default:
      openCollectionDialog({ mode: "create" });
  }
});

document.querySelectorAll("[data-add]").forEach(button => {
  button.addEventListener("click", () => {
    importTarget = null;
    fileInput.click();
  });
});

fileInput.addEventListener("change", () => {
  const target = importTarget;
  importTarget = null;

  addFiles(fileInput.files, target).finally(() => { fileInput.value = ""; });
});

// ------------------------------------------
// Arrastar e soltar (computador)
// ------------------------------------------

let dragDepth = 0;
const hasFiles = event => [...(event.dataTransfer?.types || [])].includes("Files");

window.addEventListener("dragenter", event => {
  if (!hasFiles(event)) return;
  event.preventDefault();
  dragDepth += 1;
  dropOverlay.hidden = false;
});

window.addEventListener("dragover", event => {
  if (hasFiles(event)) event.preventDefault();
});

window.addEventListener("dragleave", event => {
  if (!hasFiles(event)) return;
  dragDepth = Math.max(0, dragDepth - 1);
  if (!dragDepth) dropOverlay.hidden = true;
});

window.addEventListener("drop", event => {
  if (!hasFiles(event)) return;
  event.preventDefault();
  dragDepth = 0;
  dropOverlay.hidden = true;
  // Soltar arquivos dentro de uma coleção importa direto para ela.
  addFiles(event.dataTransfer.files, currentCollectionId);
});

// ------------------------------------------
// Configurações do aplicativo: tema claro/escuro
// ------------------------------------------

const appSettingsModal = $("appSettingsModal");
const themeSelect = $("themeSelect");
const paletteSelect = $("paletteSelect");
let releaseAppSettingsFocus = null;
const THEME_KEY = `${APP_NAME.toLowerCase()}_theme`;
const PALETTE_KEY = `${APP_NAME.toLowerCase()}_palette`;
const PALETTES = new Set(["mint", "ocean", "violet", "amber", "rose"]);

function applyTheme(theme, persist = true) {
  const normalized = theme === "light" ? "light" : "dark";
  document.body.dataset.theme = normalized;
  themeSelect.value = normalized;
  const meta = $("themeColorMeta");
  if (meta) meta.content = normalized === "light" ? "#f3f6f8" : "#08121e";
  if (persist) {
    try { localStorage.setItem(THEME_KEY, normalized); } catch (_) {}
  }
}

function applyPalette(palette, persist = true) {
  const normalized = PALETTES.has(palette) ? palette : "mint";
  document.body.dataset.palette = normalized;
  paletteSelect.value = normalized;
  if (persist) {
    try { localStorage.setItem(PALETTE_KEY, normalized); } catch (_) {}
  }
}

function openAppSettings() {
  appSettingsModal.hidden = false;
  lockScroll(true);
  releaseAppSettingsFocus?.();
  releaseAppSettingsFocus = trapFocus(appSettingsModal.querySelector(".dialog"), $("appSettingsClose"));
}

function closeAppSettings() {
  if (appSettingsModal.hidden) return false;
  appSettingsModal.hidden = true;
  releaseAppSettingsFocus?.();
  releaseAppSettingsFocus = null;
  lockScroll(false);
  return true;
}

try { applyTheme(localStorage.getItem(THEME_KEY) || "dark", false); }
catch (_) { applyTheme("dark", false); }
$("appSettingsBtn").addEventListener("click", openAppSettings);
$("appSettingsClose").addEventListener("click", closeAppSettings);
appSettingsModal.addEventListener("click", event => {
  if (event.target === appSettingsModal) closeAppSettings();
});
themeSelect.addEventListener("change", () => applyTheme(themeSelect.value));
try { applyPalette(localStorage.getItem(PALETTE_KEY) || "mint", false); }
catch (_) { applyPalette("mint", false); }
paletteSelect.addEventListener("change", () => applyPalette(paletteSelect.value));

// ------------------------------------------
// Estatísticas
// ------------------------------------------

const statsModal = $("statsModal");
const statsBody = $("statsBody");
let releaseStatsFocus = null;

function barChart(days, key, formatValue, modifier) {
  const max = Math.max(1, ...days.map(day => day[key]));

  return `
    <div class="bar-chart ${modifier}" role="img"
      aria-label="${days.map(day => `${day.label}: ${formatValue(day[key])}`).join(", ")}">
      ${days.map(day => `
        <div class="bar-col ${day.isToday ? "is-today" : ""}">
          <span class="bar-value">${formatValue(day[key])}</span>
          <span class="bar-track">
            <span class="bar-fill" style="height:${Math.round((day[key] / max) * 100)}%"></span>
          </span>
          <span class="bar-label">${escapeHTML(day.label)}</span>
        </div>`).join("")}
    </div>`;
}

function statsCardsHTML(summary) {
  const streakLabel = summary.streak === 1
    ? "dia consecutivo de leitura"
    : "dias consecutivos de leitura";

  return `
      <div class="stat-card">
        ${iconHTML("pages", "stat-icon")}
        <span class="stat-value">${summary.today.pages}</span>
        <span class="stat-label">${summary.today.pages === 1 ? "página lida hoje" : "páginas lidas hoje"}</span>
      </div>
      <div class="stat-card">
        ${iconHTML("clock", "stat-icon")}
        <span class="stat-value">${escapeHTML(formatDuration(summary.today.seconds))}</span>
        <span class="stat-label">de leitura hoje</span>
      </div>
      <div class="stat-card stat-streak">
        ${iconHTML("flame", "stat-icon")}
        <span class="stat-value">${summary.streak}</span>
        <span class="stat-label">${summary.streak ? escapeHTML(streakLabel) : "dias seguidos de leitura"}</span>
      </div>`;
}

function statsHTML(summary) {
  return `
    <div class="stat-cards">${statsCardsHTML(summary)}</div>

    <h4 class="stats-heading">Últimos 7 dias</h4>
    <p class="stats-totals">
      <strong>${summary.weekPages}</strong> ${summary.weekPages === 1 ? "página" : "páginas"} ·
      <strong>${escapeHTML(formatDuration(summary.weekSeconds))}</strong> de leitura
    </p>

    <p class="chart-title">Páginas por dia</p>
    ${barChart(summary.days, "pages", value => String(value), "chart-pages")}

    <p class="chart-title">Tempo por dia</p>
    ${barChart(summary.days, "seconds", formatDurationShort, "chart-time")}

    <p class="stats-note">${summary.hasAnyRecord
      ? "Contamos páginas que ficaram na tela e o tempo com o app aberto e em uso."
      : "Ainda não há leituras registradas. As estatísticas começam a contar a partir de agora."}</p>`;
}

let statsPreviewRequest = 0;

async function refreshStatsPreview() {
  const request = ++statsPreviewRequest;
  try {
    const summary = await getStatsSummary();
    if (request !== statsPreviewRequest || statsPreview.hidden) return;
    statsPreviewCards.innerHTML = statsCardsHTML(summary);
  } catch (error) {
    console.warn("Não foi possível atualizar o resumo das estatísticas:", error);
  }
}

async function openStats() {
  statsBody.innerHTML = `<p class="stats-note">Carregando…</p>`;
  statsModal.hidden = false;
  lockScroll(true);

  releaseStatsFocus?.();
  releaseStatsFocus = trapFocus(statsModal.querySelector(".dialog"), $("statsClose"));

  try {
    statsBody.innerHTML = statsHTML(await getStatsSummary());
  } catch (error) {
    console.error("Erro ao ler as estatísticas:", error);
    statsBody.innerHTML = `<p class="stats-note">Não foi possível carregar as estatísticas.</p>`;
  }
}

function closeStats() {
  if (statsModal.hidden) return false;

  statsModal.hidden = true;
  releaseStatsFocus?.();
  releaseStatsFocus = null;
  lockScroll(false);
  return true;
}

$("statsBtn").addEventListener("click", openStats);
$("statsClose").addEventListener("click", closeStats);
statsModal.addEventListener("click", event => {
  if (event.target === statsModal) closeStats();
});

// ------------------------------------------
// Esc e botão "voltar" do Android
// ------------------------------------------

// Fecha a camada mais alta que estiver aberta. Devolve true se fechou algo.
function closeTopLayer() {
  if (closeCardMenu()) return true;

  if (isFabOpen()) {
    setFabOpen(false);
    fabButton.focus({ preventScroll: true });
    return true;
  }

  return closeAppSettings() || closeStats() || closeCollectionDialog() || leaveCollection();
}

document.addEventListener("keydown", event => {
  if (event.key !== "Escape" || event.defaultPrevented) return;

  // Com o leitor aberto, quem trata o Esc é o próprio leitor.
  if (document.body.classList.contains("reader-open")) return;

  if (closeTopLayer()) event.preventDefault();
});

const capacitorApp = window.Capacitor?.Plugins?.App;

capacitorApp?.addListener?.("backButton", () => {
  if (handleBack() || closeTopLayer()) return;
  capacitorApp.exitApp?.();
});

if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
  navigator.serviceWorker.register("./sw.js").catch(error => {
    console.warn("Service worker não registrado:", error);
  });
}

// ------------------------------------------
// Início
// ------------------------------------------

async function start() {
  document.title = `${APP_NAME} — Seus quadrinhos e mangás`;

  try {
    [books, collections] = await Promise.all([listBooks(), listCollections()]);

    // Integridade: arquivo apontando para uma coleção que não existe volta
    // para a biblioteca principal (nada é apagado).
    const known = new Set(collections.map(collection => collection.id));
    const broken = books.filter(book => book.collectionId && !known.has(book.collectionId));

    if (broken.length) {
      await assignBooks(broken.map(book => book.id), null);
      broken.forEach(book => { book.collectionId = null; });
    }

    pruneStats();
  } catch (error) {
    console.error("Erro ao abrir a biblioteca:", error);
    showToast("Não foi possível abrir a biblioteca neste navegador.", 6000);
  }

  render();
}

start();
