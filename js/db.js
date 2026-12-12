// ==========================================
// BIBLIOTECA LOCAL (IndexedDB)
// "books" guarda os dados e a capa; "files" guarda o arquivo em si.
// ==========================================

import { STORAGE_PREFIX } from "./config.js";

const DB_NAME = `${STORAGE_PREFIX}-library`;
let dbPromise = null;

function openDB() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, 1);

      request.onupgradeneeded = () => {
        const db = request.result;
        db.createObjectStore("books", { keyPath: "id" });
        db.createObjectStore("files");
      };

      request.onsuccess = () => resolve(request.result);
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
