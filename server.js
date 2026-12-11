/*
 * 지하철 앱 서버
 *  - public/ 정적 파일 제공
 *  - 서울 열린데이터광장 실시간 지하철 API 프록시 (API 키를 브라우저에 노출하지 않음)
 *
 * 실행: SEOUL_API_KEY=발급받은키 node server.js
 *   (키가 없으면 실시간 API는 비활성화되고, 앱은 시간표 기반 예상 위치를 보여줍니다)
 */
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = Number(process.env.PORT) || 3000;
const API_KEY = (process.env.SEOUL_API_KEY || '').trim();
const API_BASE = process.env.SEOUL_API_BASE || 'http://swopenapi.seoul.go.kr/api/subway';
const PUBLIC_DIR = path.join(__dirname, 'public');
const CACHE_MS = 10_000;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
};

const cache = new Map();

async function seoulApi(service, arg, rows) {
  const url = `${API_BASE}/${encodeURIComponent(API_KEY)}/json/${service}/0/${rows}/${encodeURIComponent(arg)}`;
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.data;

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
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
      data = { ok: false, error: (err && (err.message || err.code)) || `HTTP ${res.status}` };
    }
    cache.set(url, { at: Date.now(), data });
    return data;
  } finally {
    clearTimeout(timer);
  }
}

function sendJson(res, status, obj) {
  res.writeHead(status, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

async function handleApi(req, res, url) {
  if (url.pathname === '/api/status') {
    return sendJson(res, 200, { realtime: Boolean(API_KEY) });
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
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
    res.end(buf);
  });
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname.startsWith('/api/')) return handleApi(req, res, url);
  return serveStatic(req, res, url);
});

if (require.main === module) {
  server.listen(PORT, () => {
    console.log(`지하철 앱: http://localhost:${PORT}`);
    console.log(API_KEY ? '실시간 API: 사용' : '실시간 API: 미사용 (SEOUL_API_KEY 미설정 → 예상 위치 표시)');
  });
}

module.exports = { server };
