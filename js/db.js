// ==========================================
// BIBLIOTECA LOCAL (IndexedDB)
//   books        dados do arquivo + capa (+ collectionId, se estiver numa coleção)
//   files        o arquivo em si (nunca é copiado ao mover para uma coleção)
//   collections  nome e ordenação de cada coleção
//   stats        estatísticas de leitura, um registro por dia
//
// Versão 2 só ACRESCENTA lojas novas; nada do que existia na versão 1
// (livros, arquivos, capas, favoritos) é alterado ou apagado.
// ==========================================

import { STORAGE_PREFIX } from "./config.js";

const DB_NAME = `${STORAGE_PREFIX}-library`;
const DB_VERSION = 2;
let dbPromise = null;

function openDB() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = () => {
        const db = request.result;

        if (!db.objectStoreNames.contains("books")) {
          db.createObjectStore("books", { keyPath: "id" });
        }

        if (!db.objectStoreNames.contains("files")) {
          db.createObjectStore("files");
        }

        if (!db.objectStoreNames.contains("collections")) {
          db.createObjectStore("collections", { keyPath: "id" });
        }

        if (!db.objectStoreNames.contains("stats")) {
          db.createObjectStore("stats", { keyPath: "date" });
        }
      };

      request.onsuccess = () => {
        const db = request.result;

        // Outra aba pediu uma versão mais nova: libera o banco para ela.
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };

        resolve(db);
      };

      request.onerror = () => {
        dbPromise = null;
        reject(request.error);
      };
    });
  }

  return dbPromise;
}

async function withTransaction(storeNames, mode, work) {
  const db = await openDB();

  return new Promise((resolve, reject) => {
    const transaction = db.transaction(storeNames, mode);
    const stores = storeNames.map(name => transaction.objectStore(name));
    let result;

    transaction.oncomplete = () => resolve(result);
    transaction.onabort = () => reject(
      transaction.error || new Error("Erro no armazenamento local.")
    );

    const outcome = work(...stores);

    if (outcome && typeof outcome === "object" && "onsuccess" in outcome) {
      outcome.onsuccess = () => { result = outcome.result; };
    } else {
      result = outcome;
    }
  });
}

// ------------------------------------------
// Arquivos
// ------------------------------------------

export function listBooks() {
  return withTransaction(["books"], "readonly", books => books.getAll());
}

export function addBook(book, file) {
  return withTransaction(["books", "files"], "readwrite", (books, files) => {
    books.put(book);
    files.put(file, book.id);
  });
}

export function getBookFile(id) {
  return withTransaction(["files"], "readonly", files => files.get(id));
}

export function updateBook(id, patch) {
  return withTransaction(["books"], "readwrite", books => {
    const request = books.get(id);

    request.onsuccess = () => {
      if (request.result) books.put({ ...request.result, ...patch });
    };
  });
}

export function deleteBook(id) {
  return withTransaction(["books", "files"], "readwrite", (books, files) => {
    books.delete(id);
    files.delete(id);
  });
}

// ------------------------------------------
// Coleções
// Um arquivo pertence a no máximo uma coleção (book.collectionId), então
// não existe lista paralela que possa duplicar ou ficar quebrada.
// ------------------------------------------

export function listCollections() {
  return withTransaction(["collections"], "readonly", store => store.getAll());
}

// Cria ou atualiza a coleção e (opcionalmente) coloca arquivos nela,
// tudo na mesma transação: ou grava tudo, ou nada.
export function saveCollection(collection, bookIds = []) {
  return withTransaction(["collections", "books"], "readwrite", (collections, books) => {
    collections.put(collection);

    for (const id of bookIds) {
      const request = books.get(id);

      request.onsuccess = () => {
        if (request.result) {
          books.put({ ...request.result, collectionId: collection.id });
        }
      };
    }
  });
}

// collectionId = null tira os arquivos da coleção (o arquivo em si não é tocado).
export function assignBooks(bookIds, collectionId) {
  return withTransaction(["collections", "books"], "readwrite", (collections, books) => {
    const apply = () => {
      for (const id of bookIds) {
        const request = books.get(id);

        request.onsuccess = () => {
          if (request.result) {
            books.put({ ...request.result, collectionId });
          }
        };
      }
    };

    if (collectionId === null) {
      apply();
      return;
    }

    // Só associa se a coleção realmente existe (evita referência quebrada).
    const check = collections.get(collectionId);
    check.onsuccess = () => { if (check.result) apply(); };
  });
}

// Apaga só a coleção; os arquivos voltam para a biblioteca principal.
export function deleteCollection(id) {
  return withTransaction(["collections", "books"], "readwrite", (collections, books) => {
    collections.delete(id);

    const cursorRequest = books.openCursor();

    cursorRequest.onsuccess = () => {
      const cursor = cursorRequest.result;
      if (!cursor) return;

      if (cursor.value.collectionId === id) {
        cursor.update({ ...cursor.value, collectionId: null });
      }

      cursor.continue();
    };
  });
}

// ------------------------------------------
// Estatísticas (um registro por dia: { date, pages, seconds, seen })
// ------------------------------------------

export function listStats() {
  return withTransaction(["stats"], "readonly", store => store.getAll());
}

// Soma segundos e páginas de forma atômica. "pageKeys" identifica cada página
// (livro + índice): a mesma página no mesmo dia nunca conta duas vezes.
export function addStats(date, seconds, pageKeys) {
  return withTransaction(["stats"], "readwrite", store => {
    const request = store.get(date);

    request.onsuccess = () => {
      const record = request.result || { date, pages: 0, seconds: 0, seen: [] };
      const seen = new Set(record.seen || []);

      for (const key of pageKeys) seen.add(key);

      store.put({
        date,
        seconds: (record.seconds || 0) + seconds,
        pages: record.seen ? seen.size : (record.pages || 0) + pageKeys.length,
        seen: [...seen]
      });
    };
  });
}

export function putStats(record) {
  return withTransaction(["stats"], "readwrite", store => store.put(record));
}
