/**
 * JISIC 2027 · Votación temática — backend en Google Apps Script (JavaScript).
 *
 * No necesita servidor propio: los votos se guardan en una Hoja de Google (SPREADSHEET_ID)
 * y la página (alojada en cualquier hosting estático) se comunica con este script.
 * Instrucciones: ver LEEME.md en esta misma carpeta.
 *
 * Hoja "Votos": id | fecha (ms) | opción | huella del token (hash, no el token)
 */

// ───────── Configuración ─────────
var OPENS  = new Date('2026-12-09T00:00:00-05:00');   // apertura
var CLOSES = new Date('2027-01-30T23:59:59-05:00');   // cierre (hora de Ecuador)
var MAX_VOTES_PER_MINUTE = 60;                        // freno global anti-inundación
var SPREADSHEET_ID = '13bDn2-9qUaw-69J6RLZ-QlI2aTT4zQLCl6aqa4cIs6Q';   // hoja de cálculo donde se guardan los votos
var SHEET_NAME = 'Votos';
var OPTIONS = [
  { id: 'a', label: 'El poder de crear con IA' },
  { id: 'b', label: 'Cuando las ideas cobran vida con IA' },
  { id: 'c', label: 'IA que construye, tecnologías que transforman' },
  { id: 'd', label: 'Uniendo talento, IA e Industria' }
];

// ───────── Puntos de entrada ─────────
function doGet(e) {
  var p = (e && e.parameter) || {};
  if (p.action === 'estado') return json_(state_(p.t));
  return json_({ error: 'not_found' });
}

function doPost(e) {
  var d;
  try { d = JSON.parse(e.postData.contents); } catch (err) { return json_({ ok: false, error: 'bad_request' }); }
  if (!d || d.action !== 'votar') return json_({ ok: false, error: 'bad_request' });
  return json_(vote_(d));
}

// ───────── Utilidades ─────────
function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

function windowStatus_() {
  var t = Date.now();
  return t < OPENS.getTime() ? 'upcoming' : (t > CLOSES.getTime() ? 'closed' : 'open');
}

function sheet_() {
  var ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  var sh = ss.getSheetByName(SHEET_NAME);
  if (!sh) sh = ss.insertSheet(SHEET_NAME);
  if (sh.getLastRow() === 0) sh.appendRow(['id', 'fecha_ms', 'opcion', 'huella_token']);
  return sh;
}

function salt_() {
  var props = PropertiesService.getScriptProperties();
  var s = props.getProperty('SALT');
  if (!s) { s = Utilities.getUuid() + Utilities.getUuid(); props.setProperty('SALT', s); }
  return s;
}

function hash_(value) {
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, salt_() + '|' + value);
  return bytes.map(function (b) { return ('0' + (b < 0 ? b + 256 : b).toString(16)).slice(-2); }).join('');
}

// Busca la fila de un token (hash). Devuelve el número de fila o 0.
function findToken_(sh, th) {
  var last = sh.getLastRow();
  if (last < 2) return 0;
  var f = sh.getRange(2, 4, last - 1, 1).createTextFinder(th).matchEntireCell(true).matchCase(true).findNext();
  return f ? f.getRow() : 0;
}

// ───────── Resultados (con caché de 10 s para soportar muchas visitas) ─────────
function aggregate_(force) {
  var cache = CacheService.getScriptCache();
  if (!force) {
    var hit = cache.get('agg');
    if (hit) return JSON.parse(hit);
  }
  var sh = sheet_(), last = sh.getLastRow();
  var rows = last >= 2 ? sh.getRange(2, 1, last - 1, 3).getValues() : [];
  var counts = {}, trend = {};
  OPTIONS.forEach(function (o) { counts[o.id] = 0; trend[o.id] = []; for (var i = 0; i < 24; i++) trend[o.id].push(0); });

  var hour = Math.floor(Date.now() / 3600000), baseMs = (hour - 23) * 3600000;
  rows.forEach(function (r) {
    var opt = r[2];
    if (counts[opt] === undefined) return;
    counts[opt]++;
    var idx = Math.floor((Number(r[1]) - baseMs) / 3600000);
    if (idx >= 0 && idx < 24) trend[opt][idx]++;
  });

  var total = rows.length;
  var data = {
    total: total,
    options: OPTIONS.map(function (o) {
      return { id: o.id, label: o.label, votes: counts[o.id], pct: total ? Math.round(1000 * counts[o.id] / total) / 10 : 0 };
    }),
    recent: rows.slice(-12).reverse().map(function (r) {
      return { id: r[0], opt: r[2], ts: new Date(Number(r[1])).toISOString() };
    }),
    trend: trend
  };
  cache.put('agg', JSON.stringify(data), 10);
  return data;
}

function state_(token, force) {
  var a = aggregate_(force);
  var my = null;
  if (token && String(token).length >= 16 && String(token).length <= 64) {
    var sh = sheet_(), row = findToken_(sh, hash_(String(token)));
    if (row) my = sh.getRange(row, 3).getValue();
  }
  return {
    status: windowStatus_(),
    opens_at: OPENS.toISOString(), closes_at: CLOSES.toISOString(), server_time: new Date().toISOString(),
    total: a.total, options: a.options, recent: a.recent, trend: a.trend, my_vote: my
  };
}

// ───────── Votar ─────────
function vote_(d) {
  var status = windowStatus_();
  if (status !== 'open') return { ok: false, error: status };

  var option = d.option, token = String(d.token || '');
  var valid = OPTIONS.some(function (o) { return o.id === option; });
  if (!valid || token.length < 16 || token.length > 64) return { ok: false, error: 'bad_request' };
  // anti-bot: campo trampa y tiempo mínimo en la página
  if (d.hp || (parseInt(d.dwell, 10) || 0) < 600) return { ok: false, error: 'bad_request' };

  var th = hash_(token), cache = CacheService.getScriptCache();

  // frenos: por token y global (por minuto)
  var tk = 'rl_' + th, n = Number(cache.get(tk) || 0);
  if (n >= 8) return { ok: false, error: 'rate_limited' };
  cache.put(tk, String(n + 1), 60);
  var minute = 'gm_' + Math.floor(Date.now() / 60000), g = Number(cache.get(minute) || 0);
  if (g >= MAX_VOTES_PER_MINUTE) return { ok: false, error: 'rate_limited' };
  cache.put(minute, String(g + 1), 90);

  var lock = LockService.getScriptLock();
  try { lock.waitLock(15000); } catch (e) { return { ok: false, error: 'busy' }; }
  try {
    var sh = sheet_();
    if (findToken_(sh, th)) {
      return { ok: false, error: 'already_voted', state: state_(token, true) };
    }
    sh.appendRow([sh.getLastRow(), Date.now(), option, th]);   // id = nº de fila - 1 + 1
  } finally {
    lock.releaseLock();
  }
  cache.remove('agg');
  return { ok: true, state: state_(token, true) };
}
