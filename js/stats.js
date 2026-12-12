// ==========================================
// ESTATÍSTICAS DE LEITURA
// Registro automático enquanto o leitor está aberto. Só conta:
//  - tempo com o app visível e com interação recente (sem segundo plano/inativo);
//  - páginas que ficaram na tela por um instante, uma vez por dia e por arquivo.
// Nada é estimado de leituras anteriores ao registro.
// ==========================================

import { addStats, listStats, putStats } from "./db.js";

const IDLE_LIMIT_MS = 120_000; // sem toque/tecla/rolagem por 2 min: para de contar
const DWELL_MS = 800;          // página precisa ficar na tela este tempo
const FLUSH_EVERY_MS = 10_000; // grava no banco a cada 10 s
const MAX_TICK_MS = 2_000;     // um "salto" de relógio (aparelho dormindo) não vira tempo lido

const ACTIVITY_EVENTS = ["pointerdown", "pointermove", "keydown", "wheel", "touchstart", "scroll"];

export function localDateKey(date = new Date()) {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

// ------------------------------------------
// Registro
// ------------------------------------------

let tracking = false;
let tickTimer = null;
let dwellTimer = null;
let lastTick = 0;
let lastActivity = 0;
let lastFlush = 0;
let pending = null; // { date, ms, keys:Set }
let writeQueue = Promise.resolve();

function ensurePending(today) {
  if (pending && pending.date !== today) flush(true);
  if (!pending) pending = { date: today, ms: 0, keys: new Set() };
  return pending;
}

function flush(force = false) {
  if (!pending) return writeQueue;

  const seconds = Math.floor(pending.ms / 1000);
  const keys = [...pending.keys];

  if (!seconds && !keys.length) {
    if (force) pending = null;
    return writeQueue;
  }

  const { date } = pending;
  const remainder = pending.ms - seconds * 1000;

  pending = force || remainder === 0
    ? null
    : { date, ms: remainder, keys: new Set() };

  writeQueue = writeQueue
    .then(() => addStats(date, seconds, keys))
    .catch(error => console.warn("Não foi possível salvar as estatísticas:", error));

  lastFlush = performance.now();
  return writeQueue;
}

function markActivity() {
  lastActivity = performance.now();
}

function tick() {
  const now = performance.now();
  const elapsed = Math.min(now - lastTick, MAX_TICK_MS);
  lastTick = now;

  const visible = document.visibilityState === "visible";
  const interacting = now - lastActivity < IDLE_LIMIT_MS;

  if (visible && interacting) {
    ensurePending(localDateKey()).ms += elapsed;
  }

  if (now - lastFlush >= FLUSH_EVERY_MS) flush();
}

function handleVisibility() {
  if (document.visibilityState === "hidden") flush(true);
  else {
    lastTick = performance.now();
    markActivity();
  }
}

document.addEventListener("visibilitychange", handleVisibility);
window.addEventListener("pagehide", () => flush(true));

export function startTracking() {
  if (tracking) return;
  tracking = true;

  lastTick = performance.now();
  lastFlush = lastTick;
  lastActivity = lastTick;

  ACTIVITY_EVENTS.forEach(name => {
    window.addEventListener(name, markActivity, { capture: true, passive: true });
  });

  tickTimer = setInterval(tick, 1000);
}

// Chame quando uma página passa a ser mostrada (índice começando em 0).
export function notePage(bookId, index) {
  if (!tracking) return;

  markActivity();
  clearTimeout(dwellTimer);

  dwellTimer = setTimeout(() => {
    if (document.visibilityState !== "visible") return;
    ensurePending(localDateKey()).keys.add(`${bookId}:${index}`);
  }, DWELL_MS);
}

export function stopTracking() {
  if (!tracking) return writeQueue;
  tracking = false;

  clearInterval(tickTimer);
  clearTimeout(dwellTimer);

  ACTIVITY_EVENTS.forEach(name => {
    window.removeEventListener(name, markActivity, { capture: true });
  });

  return flush(true);
}

// ------------------------------------------
// Consulta
// ------------------------------------------

// Guarda só os números dos dias que já passaram (a lista de páginas
// vistas só serve para não contar a mesma página duas vezes no dia).
export async function pruneStats() {
  try {
    const today = localDateKey();
    const records = await listStats();

    for (const record of records) {
      if (record.date !== today && record.seen) {
        await putStats({ date: record.date, pages: record.pages, seconds: record.seconds });
      }
    }
  } catch (error) {
    console.warn("Não foi possível compactar as estatísticas:", error);
  }
}

export async function getStatsSummary() {
  await flush(true);

  const records = await listStats();
  const byDate = new Map(records.map(record => [record.date, record]));
  const now = new Date();

  const days = [];

  for (let offset = 6; offset >= 0; offset--) {
    const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset);
    const key = localDateKey(date);
    const record = byDate.get(key);

    days.push({
      key,
      label: date.toLocaleDateString("pt-BR", { weekday: "short" }).replace(".", ""),
      pages: record?.pages || 0,
      seconds: record?.seconds || 0,
      isToday: offset === 0
    });
  }

  const isActive = date => (byDate.get(localDateKey(date))?.pages || 0) > 0;

  // Sequência: dias seguidos com leitura. Se hoje ainda não leu,
  // a sequência de ontem continua valendo até o fim do dia.
  let cursor = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (!isActive(cursor)) cursor.setDate(cursor.getDate() - 1);

  let streak = 0;

  while (isActive(cursor)) {
    streak += 1;
    cursor.setDate(cursor.getDate() - 1);
  }

  const today = days[days.length - 1];

  return {
    today: { pages: today.pages, seconds: today.seconds },
    streak,
    days,
    weekPages: days.reduce((sum, day) => sum + day.pages, 0),
    weekSeconds: days.reduce((sum, day) => sum + day.seconds, 0),
    hasAnyRecord: records.some(record => record.pages > 0 || record.seconds > 0)
  };
}

export function formatDuration(totalSeconds) {
  const seconds = Math.max(0, Math.round(totalSeconds));

  if (seconds < 60) return `${seconds} s`;

  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min`;

  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours} h ${rest} min` : `${hours} h`;
}

// Versão curta para os rótulos dos gráficos.
export function formatDurationShort(totalSeconds) {
  const seconds = Math.max(0, Math.round(totalSeconds));

  if (seconds === 0) return "0";
  if (seconds < 60) return `${seconds}s`;

  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m`;

  return `${Math.floor(minutes / 60)}h${String(minutes % 60).padStart(2, "0")}`;
}
