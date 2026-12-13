/*
 * 지하철 앱 서버 (로컬 개발·자체 서버용. GitHub Pages 배포 시에는 worker/ 의 Cloudflare Worker 가 같은 역할)
 *  - public/ 정적 파일 제공
 *  - 서울 열린데이터광장 지하철 API 프록시 (API 키를 브라우저에 노출하지 않음) — 로직은 api/core.mjs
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
const PUBLIC_DIR = path.join(__dirname, 'public');

// API 중계 로직은 Cloudflare Worker 와 공용 (api/core.mjs)
const apiReady = import('./api/core.mjs').then((core) => ({
  core,
  api: core.createApi({
    apiKey: process.env.SEOUL_API_KEY,
    apiBase: process.env.SEOUL_API_BASE,
    openApiKey: process.env.SEOUL_OPENAPI_KEY,
    openApiBase: process.env.SEOUL_OPENAPI_BASE,
    dailyLimit: process.env.SEOUL_API_DAILY_LIMIT,
    skKey: process.env.SK_OPEN_API_KEY,
    skBase: process.env.SK_OPEN_API_BASE,
    skMonthlyLimit: process.env.SK_MONTHLY_LIMIT,
    skRealtime: process.env.SK_REALTIME,
  }),
}));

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

async function handleApi(req, res, url) {
  const { api } = await apiReady;
  const { status, body } = await api.handle(url.pathname, url.searchParams);
  res.writeHead(status, {
    'Content-Type': MIME['.json'],
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*', // GitHub Pages 등 다른 주소의 화면에서도 쓸 수 있게
  });
  res.end(JSON.stringify(body));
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
  server.listen(PORT, '0.0.0.0', async () => {
    const { api } = await apiReady;
    console.log(`지하철 앱: http://localhost:${PORT}`);
    // 같은 Wi-Fi 의 휴대폰에서 접속할 주소
    for (const list of Object.values(os.networkInterfaces())) {
      for (const a of list || []) {
        if (a.family === 'IPv4' && !a.internal) console.log(`  휴대폰(같은 Wi-Fi): http://${a.address}:${PORT}`);
      }
    }
    console.log(api.hasRealtime ? `실시간 API: 사용 (하루 ${api.DAILY_LIMIT}회 한도 내에서 자동 간격 조절)` : '실시간 API: 미사용 (SEOUL_API_KEY 미설정 → 예상 위치 표시)');
    console.log(api.hasCongestion ? '칸별 혼잡도(SK) API: 사용' : '칸별 혼잡도(SK) API: 미사용 (SK_OPEN_API_KEY 미설정 → 추정 혼잡도 표시)');
    console.log(api.hasTimetable ? '공식 시간표 API: 사용' : '공식 시간표 API: 미사용 (SEOUL_OPENAPI_KEY 미설정 → 예상 시간표 표시)');
  });
}

module.exports = { server, apiReady };
