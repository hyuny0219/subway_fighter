/*
 * 지하철 앱 서버
 *  - public/ 정적 파일 제공
 *  - 서울 열린데이터광장 실시간 지하철 API 프록시 (API 키를 브라우저에 노출하지 않음)
 *
 * 실행: SEOUL_API_KEY=발급받은키 node server.js
 *   (키가 없으면 실시간 API는 비활성화되고, 앱은 시간표 기반 예상 위치를 보여줍니다)
 *
 * 공식 시간표: SEOUL_OPENAPI_KEY=일반인증키 (서울 열린데이터광장 일반 인증키, openapi.seoul.go.kr:8088)
 *   - SearchSTNBySubwayLineInfo  : 역 코드 조회
 *   - SearchSTNTimeTableByIDService : 역 코드별 열차 시간표
 */
// .env 파일이 있으면 읽기 (Node 20.12+/21.7+). 예: SEOUL_API_KEY=..., SEOUL_OPENAPI_KEY=...
try {
  process.loadEnvFile();
} catch {
  /* .env 없음 */
}
const http = require('http');
const os = require('os');
const fs = require('fs');
const path = require('path');

const PORT = Number(process.env.PORT) || 3000;
const API_KEY = (process.env.SEOUL_API_KEY || '').trim();
const API_BASE = process.env.SEOUL_API_BASE || 'http://swopenapi.seoul.go.kr/api/subway';
const OPENAPI_KEY = (process.env.SEOUL_OPENAPI_KEY || '').trim();
const OPENAPI_BASE = process.env.SEOUL_OPENAPI_BASE || 'http://openapi.seoul.go.kr:8088';
const { CITIES } = require('./public/data.js');
const PUBLIC_DIR = path.join(__dirname, 'public');
const MIN_FRESH_MS = 30_000; // 같은 요청은 최소 30초간 캐시 공유

/*
 * 실시간 지하철 API 는 인증키당 하루 1,000회 제한이 있다.
 * 남은 호출 수를 남은 운행 시간(05:00~24:00, KST)에 고르게 나눠 쓰도록 간격을 조절하고,
 * 간격이 안 됐으면 마지막으로 받은 데이터를 재사용한다. 한도를 다 쓰면 앱은 예상 정보로 전환된다.
 */
const DAILY_LIMIT = Number(process.env.SEOUL_API_DAILY_LIMIT) || 1000;
const RESERVE = Math.min(20, Math.floor(DAILY_LIMIT * 0.02)); // 오류 재시도 등 예비분
const kstNow = () => new Date(Date.now() + 9 * 3600 * 1000);
const usage = { day: kstNow().toISOString().slice(0, 10), count: 0, lastCall: 0 };

function resetUsageIfNewDay() {
  const day = kstNow().toISOString().slice(0, 10);
  if (day !== usage.day) Object.assign(usage, { day, count: 0, lastCall: 0 });
}
/** 지금 실제 API 를 불러도 되는 최소 간격(ms) */
function pacingGapMs() {
  const d = kstNow();
  const sec = d.getUTCHours() * 3600 + d.getUTCMinutes() * 60 + d.getUTCSeconds();
  const activeLeft = Math.max(3600, 24 * 3600 - Math.max(sec, 5 * 3600)); // 남은 운행 시간(초)
  const left = Math.max(1, DAILY_LIMIT - RESERVE - usage.count);
  return (activeLeft / left) * 1000;
}
function usageInfo() {
  resetUsageIfNewDay();
  return { day: usage.day, count: usage.count, limit: DAILY_LIMIT, gapSec: Math.round(pacingGapMs() / 1000) };
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
  '.txt': 'text/plain; charset=utf-8',
};

const cache = new Map();

async function seoulApi(service, arg, rows) {
  resetUsageIfNewDay();
  const url = `${API_BASE}/${encodeURIComponent(API_KEY)}/json/${service}/0/${rows}/${encodeURIComponent(arg)}`;
  const hit = cache.get(url);
  const now = Date.now();
  const withMeta = (h, extra) => ({ ...h.data, at: h.at, ...extra });
  if (hit && now - hit.at < MIN_FRESH_MS) return withMeta(hit);

  if (usage.count >= DAILY_LIMIT) {
    const quota = { quota: true, usage: usageInfo() };
    if (hit && hit.data.ok) return withMeta(hit, { stale: true, ...quota });
    return { ok: false, error: `오늘 실시간 API 호출 한도(${DAILY_LIMIT}회)를 모두 사용했습니다. 자정(KST)에 초기화됩니다.`, ...quota };
  }
  // 호출 간격 조절: 이미 받은 데이터가 있으면 재사용 (처음 보는 역/노선은 바로 호출)
  if (hit && now - usage.lastCall < pacingGapMs()) return withMeta(hit, { stale: true });

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
  usage.count++;
  usage.lastCall = now;
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    const body = await res.json();
    const listKey = service === 'realtimePosition' ? 'realtimePositionList' : 'realtimeArrivalList';
    const err = body.errorMessage || body;
    let data;
    if (Array.isArray(body[listKey])) {
      data = { ok: true, items: body[listKey] };
    } else if (err && err.code === 'INFO-200') {
      data = { ok: true, items: [] }; // 해당 데이터 없음 (운행 종료 등)
    } else {
      const msg = (err && (err.message || err.code)) || `HTTP ${res.status}`;
      data = { ok: false, error: msg };
      if (/초과|한도|limit/i.test(msg)) {
        usage.count = DAILY_LIMIT; // 서버 쪽에서 이미 한도 초과 → 오늘은 더 부르지 않음
        data.quota = true;
      }
    }
    if (data.ok || !hit) cache.set(url, { at: now, data });
    else return withMeta(hit, { stale: true, error: data.error, quota: data.quota });
    return { ...data, at: now };
  } finally {
    clearTimeout(timer);
  }
}

/* ---------- 공식 시간표 (서울 열린데이터광장 일반 API) ---------- */
const capitalLines = CITIES.find((c) => c.id === 'capital').lines;
const lineById = Object.fromEntries(capitalLines.map((l) => [l.id, l]));
const normName = (s) => String(s || '').replace(/\(.*?\)/g, '').replace(/\s/g, '').replace(/역$/, '');

// 열린데이터 LINE_NUM → 앱 노선 id
function lineIdFromLineNum(lineNum) {
  const v = String(lineNum || '').replace(/\s/g, '');
  const m = v.match(/^0?(\d)호선$/);
  if (m) return 's' + m[1];
  const table = [
    [/경의|중앙/, 'gj'], [/공항/, 'ar'], [/경춘/, 'gc'], [/신분당/, 'sbd'], [/수인|분당/, 'sb'],
    [/우이/, 'ui'], [/서해/, 'sh'], [/신림/, 'sl'], [/GTX-?A/i, 'gtxa'], [/인천2/, 'ic2'], [/인천/, 'ic1'],
  ];
  const hit = table.find(([re]) => re.test(v));
  return hit ? hit[1] : null;
}

async function openApi(pathPart) {
  const url = `${OPENAPI_BASE}/${encodeURIComponent(OPENAPI_KEY)}/json/${pathPart}`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 10000);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function resultOf(body, service) {
  const box = body && body[service];
  const result = (box && box.RESULT) || (body && body.RESULT) || {};
  return { rows: (box && box.row) || [], total: (box && box.list_total_count) || 0, code: result.CODE, message: result.MESSAGE };
}

// 역 코드표: 노선 id → 역 이름 → STATION_CD[]
let stationCodes = null; // { at, map }
let stationCodesLoading = null;
async function getStationCodes() {
  if (stationCodes && Date.now() - stationCodes.at < 24 * 3600 * 1000) return stationCodes.map;
  if (stationCodesLoading) return stationCodesLoading;
  stationCodesLoading = (async () => {
    const map = {};
    let start = 1;
    for (let page = 0; page < 5; page++) {
      const body = await openApi(`SearchSTNBySubwayLineInfo/${start}/${start + 999}/`);
      const r = resultOf(body, 'SearchSTNBySubwayLineInfo');
      if (!r.rows.length) {
        if (page === 0) throw new Error(r.message || r.code || '역 코드 조회 실패');
        break;
      }
      for (const row of r.rows) {
        const id = lineIdFromLineNum(row.LINE_NUM);
        if (!id) continue;
        const nm = normName(row.STATION_NM);
        ((map[id] = map[id] || {})[nm] = map[id][nm] || []).push(String(row.STATION_CD));
      }
      start += 1000;
      if (start > r.total) break;
    }
    stationCodes = { at: Date.now(), map };
    return map;
  })().finally(() => {
    stationCodesLoading = null;
  });
  return stationCodesLoading;
}

const WEEK_TAG = { weekday: '1', sat: '2', sun: '3' };
const ttCache = new Map();
const TT_CACHE_MS = 6 * 3600 * 1000;

const hhmm = (s) => (s && s !== '00:00:00' ? String(s).slice(0, 5) : null);

async function officialTimetable(lineId, station, day) {
  const line = lineById[lineId];
  if (!line) return { ok: false, error: '수도권 노선만 공식 시간표를 지원합니다.' };
  const week = WEEK_TAG[day];
  if (!week) return { ok: false, error: 'day 는 weekday|sat|sun 중 하나' };
  const key = `${lineId}|${station}|${day}`;
  const hit = ttCache.get(key);
  if (hit && Date.now() - hit.at < TT_CACHE_MS) return hit.data;

  const codes = ((await getStationCodes())[lineId] || {})[normName(station)];
  if (!codes || !codes.length) return { ok: true, available: false, reason: '공식 시간표 제공 대상 역이 아닙니다.' };

  const dirs = [];
  for (const tag of ['1', '2']) {
    const trains = [];
    for (const cd of codes) {
      const body = await openApi(`SearchSTNTimeTableByIDService/1/1000/${cd}/${week}/${tag}/`);
      const r = resultOf(body, 'SearchSTNTimeTableByIDService');
      if (!r.rows.length && r.code && r.code !== 'INFO-200' && r.code !== 'INFO-000') throw new Error(r.message || r.code);
      for (const row of r.rows) {
        const dest = row.SUBWAYENAME || '';
        const t = hhmm(row.LEFTTIME) || hhmm(row.ARRIVETIME);
        if (!t || normName(dest) === normName(station)) continue; // 이 역 종착(도착만) 열차 제외
        const ex = String(row.EXPRESS_YN || '').toUpperCase();
        trains.push({ t, dest, origin: row.SUBWAYSNAME || '', trainNo: row.TRAIN_NO || '', express: ex !== '' && ex !== 'G' && ex !== 'N' });
      }
    }
    const val = (s) => {
      const [h, m] = s.split(':').map(Number);
      const v = h * 60 + m;
      return v < 180 ? v + 1440 : v;
    };
    trains.sort((a, b) => val(a.t) - val(b.t));
    if (trains.length) dirs.push({ tag, trains });
  }
  const data = { ok: true, available: dirs.length > 0, codes, dirs, reason: dirs.length ? undefined : '해당 요일 시간표 데이터가 없습니다.' };
  ttCache.set(key, { at: Date.now(), data });
  return data;
}

function sendJson(res, status, obj) {
  res.writeHead(status, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

async function handleApi(req, res, url) {
  if (url.pathname === '/api/status') {
    return sendJson(res, 200, { realtime: Boolean(API_KEY), timetable: Boolean(OPENAPI_KEY), usage: API_KEY ? usageInfo() : null });
  }
  if (url.pathname === '/api/timetable') {
    if (!OPENAPI_KEY) return sendJson(res, 503, { ok: false, error: 'SEOUL_OPENAPI_KEY 가 설정되지 않았습니다.' });
    const p = url.searchParams;
    try {
      return sendJson(res, 200, await officialTimetable(p.get('line'), p.get('station') || '', p.get('day') || 'weekday'));
    } catch (e) {
      return sendJson(res, 502, { ok: false, error: '공식 시간표 API 호출 실패: ' + (e.name === 'AbortError' ? '시간 초과' : e.message) });
    }
  }
  if (!API_KEY) {
    return sendJson(res, 503, { ok: false, error: 'SEOUL_API_KEY 가 설정되지 않았습니다.' });
  }
  try {
    if (url.pathname === '/api/position') {
      const line = url.searchParams.get('line');
      if (!line) return sendJson(res, 400, { ok: false, error: 'line 파라미터가 필요합니다.' });
      return sendJson(res, 200, await seoulApi('realtimePosition', line, 300));
    }
    if (url.pathname === '/api/arrival') {
      const station = url.searchParams.get('station');
      if (!station) return sendJson(res, 400, { ok: false, error: 'station 파라미터가 필요합니다.' });
      return sendJson(res, 200, await seoulApi('realtimeStationArrival', station, 50));
    }
  } catch (e) {
    return sendJson(res, 502, { ok: false, error: '실시간 API 호출 실패: ' + (e.name === 'AbortError' ? '시간 초과' : e.message) });
  }
  return sendJson(res, 404, { ok: false, error: 'not found' });
}

function serveStatic(req, res, url) {
  let rel = decodeURIComponent(url.pathname);
  if (rel.endsWith('/')) rel += 'index.html';
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    return res.end();
  }
  fs.readFile(file, (err, buf) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Not found');
    }
    const headers = { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' };
    // 서비스 워커는 항상 최신 버전을 받도록
    if (rel === '/sw.js') headers['Cache-Control'] = 'no-cache';
    res.writeHead(200, headers);
    res.end(buf);
  });
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname.startsWith('/api/')) return handleApi(req, res, url);
  return serveStatic(req, res, url);
});

if (require.main === module) {
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`지하철 앱: http://localhost:${PORT}`);
    // 같은 Wi-Fi 의 휴대폰에서 접속할 주소
    for (const list of Object.values(os.networkInterfaces())) {
      for (const a of list || []) {
        if (a.family === 'IPv4' && !a.internal) console.log(`  휴대폰(같은 Wi-Fi): http://${a.address}:${PORT}`);
      }
    }
    console.log(API_KEY ? `실시간 API: 사용 (하루 ${DAILY_LIMIT}회 한도 내에서 자동 간격 조절)` : '실시간 API: 미사용 (SEOUL_API_KEY 미설정 → 예상 위치 표시)');
    console.log(OPENAPI_KEY ? '공식 시간표 API: 사용' : '공식 시간표 API: 미사용 (SEOUL_OPENAPI_KEY 미설정 → 예상 시간표 표시)');
  });
}

module.exports = { server, lineIdFromLineNum, _usage: usage, _seoulApi: seoulApi };
