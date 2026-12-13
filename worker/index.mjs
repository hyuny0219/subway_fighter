/*
 * Cloudflare Worker — GitHub Pages 에 올린 화면을 위한 서울시 지하철 API 중계
 * 서울시 API 키는 Worker 비밀값(secret)으로만 보관되고 브라우저에는 노출되지 않는다.
 *
 * 비밀값:  SEOUL_API_KEY (실시간 지하철), SEOUL_OPENAPI_KEY (일반 인증키), SK_OPEN_API_KEY (칸별 혼잡도, 선택)
 * 변수:    ALLOWED_ORIGINS (쉼표 구분, 예: https://hyuny0219.github.io), SEOUL_API_DAILY_LIMIT
 * KV:      USAGE — 하루 호출 수 집계 (여러 서버에 나뉘어 실행돼도 한도를 함께 셈)
 */
import { createApi, memoryStore } from '../api/core.mjs';

const CACHE_HOST = 'https://subway-fighter-cache.internal/';

/** 1차: 메모리, 2차: Cloudflare 데이터센터 캐시(Cache API, 가능한 경우), 호출 수: KV */
function workerStore(env) {
  const mem = memoryStore();
  const cache = typeof caches !== 'undefined' ? caches.default : null;
  const kv = env.USAGE || null;
  return {
    async get(key) {
      const v = await mem.get(key);
      if (v || !cache) return v;
      try {
        const res = await cache.match(CACHE_HOST + encodeURIComponent(key));
        if (!res) return null;
        const { value, exp } = await res.json();
        if (exp < Date.now()) return null;
        await mem.put(key, value, Math.max(1, (exp - Date.now()) / 1000));
        return value;
      } catch {
        return null;
      }
    },
    async put(key, value, ttlSec) {
      await mem.put(key, value, ttlSec);
      if (!cache) return;
      try {
        const body = JSON.stringify({ value, exp: Date.now() + ttlSec * 1000 });
        await cache.put(CACHE_HOST + encodeURIComponent(key), new Response(body, { headers: { 'Cache-Control': `max-age=${Math.ceil(ttlSec)}` } }));
      } catch {
        /* 캐시를 못 써도 동작에는 지장 없음 */
      }
    },
    // 오래 보관할 값 (SK 월 사용량, 통계 칸 혼잡도): KV
    async getP(key) {
      if (!kv) return mem.getP(key);
      const v = await mem.get('p:' + key);
      if (v) return v;
      const k = await kv.get('p:' + key, 'json');
      if (k) await mem.put('p:' + key, k, 300);
      return k;
    },
    async putP(key, value, ttlSec) {
      await mem.put('p:' + key, value, Math.min(ttlSec, 300));
      if (kv) await kv.put('p:' + key, JSON.stringify(value), { expirationTtl: Math.max(60, Math.round(ttlSec)) });
      else await mem.putP(key, value, ttlSec);
    },
    async getUsage(day) {
      if (!kv) return mem.getUsage(day);
      const u = await kv.get('usage:' + day, 'json');
      return u || { day, count: 0, lastCall: 0 };
    },
    async putUsage(u) {
      if (!kv) return mem.putUsage(u);
      await kv.put('usage:' + u.day, JSON.stringify(u), { expirationTtl: 3 * 24 * 3600 });
    },
  };
}

let api = null;

function corsHeaders(request, env) {
  const origin = request.headers.get('Origin');
  const allowed = String(env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim().replace(/\/$/, ''))
    .filter(Boolean);
  if (!allowed.length) return { ok: true, headers: { 'Access-Control-Allow-Origin': '*' } };
  if (!origin) return { ok: true, headers: {} }; // 브라우저 밖(curl 등)에서 직접 확인할 때
  const ok = allowed.includes(origin) || allowed.includes('*') || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
  return { ok, headers: ok ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' } : {} };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const cors = corsHeaders(request, env);
    const json = (status, body) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...cors.headers },
      });

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: { ...cors.headers, 'Access-Control-Allow-Methods': 'GET', 'Access-Control-Max-Age': '86400' } });
    }
    if (!cors.ok) return json(403, { ok: false, error: '허용되지 않은 출처입니다.' });
    if (request.method !== 'GET') return json(405, { ok: false, error: 'GET 만 지원합니다.' });
    if (url.pathname === '/') return json(200, { ok: true, service: 'subway-fighter API', endpoints: ['/api/status', '/api/position', '/api/arrival', '/api/timetable', '/api/congestion'] });

    if (!api) {
      api = createApi({
        apiKey: env.SEOUL_API_KEY,
        apiBase: env.SEOUL_API_BASE,
        openApiKey: env.SEOUL_OPENAPI_KEY,
        openApiBase: env.SEOUL_OPENAPI_BASE,
        dailyLimit: env.SEOUL_API_DAILY_LIMIT,
        skKey: env.SK_OPEN_API_KEY,
        skMonthlyLimit: env.SK_MONTHLY_LIMIT,
        skRealtime: env.SK_REALTIME,
        store: workerStore(env),
      });
    }
    const { status, body } = await api.handle(url.pathname, url.searchParams);
    return json(status, body);
  },
};
