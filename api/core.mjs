/*
 * 서울 열린데이터광장 지하철 API 중계 로직 (Node 서버와 Cloudflare Worker 공용)
 *
 *  /api/status                       → { realtime, timetable, usage }
 *  /api/position?line=2호선           → 실시간 열차 위치  (실시간 지하철 키)
 *  /api/arrival?station=강남          → 실시간 도착 정보  (실시간 지하철 키)
 *  /api/timetable?line=s2&station=강남&day=weekday|sat|sun → 공식 시간표 (일반 인증키)
 *  /api/congestion?line=2&train=2201  → 실시간 칸별 혼잡도 (SK Open API appKey)
 *  /api/congestion/stat?line=s2&station=강남&dow=MON&hh=08 → 통계 칸 혼잡도 (진입 역 기준, 10분 단위)
 *
 * 실시간 지하철 API 는 인증키당 하루 1,000회 제한이 있으므로, 남은 호출 수를 남은 운행 시간
 * (05:00~24:00 KST)에 고르게 나눠 쓰도록 실제 호출 간격을 조절하고 그 사이에는 마지막 데이터를 재사용한다.
 */

export const CAPITAL_LINE_IDS = new Set([
  's1', 's2', 's3', 's4', 's5', 's6', 's7', 's8', 's9',
  'gj', 'ar', 'gc', 'sb', 'sbd', 'ui', 'sh', 'sl', 'gtxa', 'ic1', 'ic2',
]);

export const normName = (s) => String(s || '').replace(/\(.*?\)/g, '').replace(/\s/g, '').replace(/역$/, '');

/** 열린데이터 LINE_NUM(예: "02호선", "경의선") → 앱 노선 id */
export function lineIdFromLineNum(lineNum) {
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

/** 메모리 저장소 (Node 서버, Worker 의 1차 캐시) */
export function memoryStore() {
  const data = new Map();
  let usage = null;
  return {
    async get(key) {
      const e = data.get(key);
      if (!e) return null;
      if (e.exp < Date.now()) {
        data.delete(key);
        return null;
      }
      return e.value;
    },
    async put(key, value, ttlSec) {
      data.set(key, { value, exp: Date.now() + ttlSec * 1000 });
      if (data.size > 2000) data.delete(data.keys().next().value); // 오래된 것부터 정리
    },
    async getUsage(day) {
      return usage && usage.day === day ? { ...usage } : { day, count: 0, lastCall: 0 };
    },
    // 오래 보관할 값 (Worker 에서는 KV). Node 서버는 메모리.
    async getP(key) {
      return this.get('p:' + key);
    },
    async putP(key, value, ttlSec) {
      return this.put('p:' + key, value, ttlSec);
    },
    async putUsage(u) {
      usage = { ...u };
    },
  };
}

const kstNow = () => new Date(Date.now() + 9 * 3600 * 1000);
const kstDay = () => kstNow().toISOString().slice(0, 10);
const WEEK_TAG = { weekday: '1', sat: '2', sun: '3' };
const hhmm = (s) => (s && s !== '00:00:00' ? String(s).slice(0, 5) : null);
const minutesOf = (s) => {
  const [h, m] = s.split(':').map(Number);
  const v = h * 60 + m;
  return v < 180 ? v + 1440 : v;
};

export function createApi(cfg) {
  const API_KEY = (cfg.apiKey || '').trim();
  const API_BASE = cfg.apiBase || 'http://swopenapi.seoul.go.kr/api/subway';
  const OPENAPI_KEY = (cfg.openApiKey || '').trim();
  const OPENAPI_BASE = cfg.openApiBase || 'http://openapi.seoul.go.kr:8088';
  const SK_KEY = (cfg.skKey || '').trim();
  const SK_BASE = cfg.skBase || 'https://apis.openapi.sk.com';
  // SK 무료 플랜은 월 10회. 한도를 넘기지 않도록 이번 달 호출 수를 센다.
  const SK_MONTHLY_LIMIT = Number(cfg.skMonthlyLimit) || 10;
  // 실시간 열차 칸 혼잡도는 별도 승인이 필요해 기본은 끔 (SK_REALTIME=on 으로 켬)
  const SK_REALTIME = String(cfg.skRealtime || '').toLowerCase() === 'on';
  const DAILY_LIMIT = Number(cfg.dailyLimit) || 1000;
  const RESERVE = Math.min(20, Math.floor(DAILY_LIMIT * 0.02)); // 오류 재시도 등 예비분
  const MIN_FRESH_MS = 30_000; // 같은 요청은 최소 30초간 공유
  const store = cfg.store || memoryStore();
  const doFetch = cfg.fetch || ((...a) => fetch(...a));

  /** 지금 실제 API 를 불러도 되는 최소 간격(ms) */
  function pacingGapMs(usage) {
    const d = kstNow();
    const sec = d.getUTCHours() * 3600 + d.getUTCMinutes() * 60 + d.getUTCSeconds();
    const activeLeft = Math.max(3600, 24 * 3600 - Math.max(sec, 5 * 3600)); // 남은 운행 시간(초)
    const left = Math.max(1, DAILY_LIMIT - RESERVE - usage.count);
    return (activeLeft / left) * 1000;
  }
  async function usageInfo() {
    const u = await store.getUsage(kstDay());
    return { day: u.day, count: u.count, limit: DAILY_LIMIT, gapSec: Math.round(pacingGapMs(u) / 1000) };
  }

  async function fetchJson(url, ms, headers) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), ms);
    try {
      const res = await doFetch(url, { signal: ctrl.signal, headers: headers || {} });
      const text = await res.text();
      try {
        return { status: res.status, body: JSON.parse(text) };
      } catch {
        return { status: res.status, body: { RESULT: { CODE: `HTTP ${res.status}`, MESSAGE: text.slice(0, 200) } } };
      }
    } finally {
      clearTimeout(timer);
    }
  }

  /* ---------- 실시간 (하루 호출 한도 관리) ---------- */
  async function realtime(service, arg, rows) {
    const day = kstDay();
    const key = `rt:${service}:${arg}`;
    const hit = await store.get(key); // { at, data }
    const now = Date.now();
    const withMeta = (h, extra) => ({ ...h.data, at: h.at, ...extra });
    if (hit && now - hit.at < MIN_FRESH_MS) return withMeta(hit);

    const usage = await store.getUsage(day);
    if (usage.count >= DAILY_LIMIT) {
      const quota = { quota: true, usage: await usageInfo() };
      if (hit && hit.data.ok) return withMeta(hit, { stale: true, ...quota });
      return { ok: false, error: `오늘 실시간 API 호출 한도(${DAILY_LIMIT}회)를 모두 사용했습니다. 자정(KST)에 초기화됩니다.`, ...quota };
    }
    // 호출 간격 조절: 이미 받은 데이터가 있으면 재사용 (처음 보는 역/노선은 바로 호출)
    if (hit && now - usage.lastCall < pacingGapMs(usage)) return withMeta(hit, { stale: true });

    usage.count++;
    usage.lastCall = now;
    await store.putUsage(usage);

    const url = `${API_BASE}/${encodeURIComponent(API_KEY)}/json/${service}/0/${rows}/${encodeURIComponent(arg)}`;
    const { status, body } = await fetchJson(url, 8000);
    const listKey = service === 'realtimePosition' ? 'realtimePositionList' : 'realtimeArrivalList';
    const err = body.errorMessage || body.RESULT || body;
    let data;
    if (Array.isArray(body[listKey])) {
      data = { ok: true, items: body[listKey] };
    } else if (err && (err.code === 'INFO-200' || err.CODE === 'INFO-200')) {
      data = { ok: true, items: [] }; // 해당 데이터 없음 (운행 종료 등)
    } else {
      const msg = (err && (err.message || err.MESSAGE || err.code || err.CODE)) || `HTTP ${status}`;
      data = { ok: false, error: msg };
      if (/초과|한도|limit/i.test(msg)) {
        await store.putUsage({ ...usage, count: DAILY_LIMIT }); // 이미 한도 초과 → 오늘은 더 부르지 않음
        data.quota = true;
      }
    }
    if (data.ok || !hit) await store.put(key, { at: now, data }, 6 * 3600);
    else return withMeta(hit, { stale: true, error: data.error, quota: data.quota });
    return { ...data, at: now };
  }

  /* ---------- 공식 시간표 (일반 인증키) ---------- */
  async function openApi(pathPart) {
    const { body } = await fetchJson(`${OPENAPI_BASE}/${encodeURIComponent(OPENAPI_KEY)}/json/${pathPart}`, 10000);
    return body;
  }
  function resultOf(body, service) {
    const box = body && body[service];
    const result = (box && box.RESULT) || (body && body.RESULT) || {};
    return { rows: (box && box.row) || [], total: (box && box.list_total_count) || 0, code: result.CODE, message: result.MESSAGE };
  }

  // 역 코드표: 노선 id → 역 이름 → STATION_CD[]  (FR_CODE 는 frCodes 에 따로: SK 통계 혼잡도용)
  const frCodes = {};
  let codesLoading = null;
  async function getStationCodes() {
    const cached = await store.get('stationCodes2');
    if (cached) {
      Object.assign(frCodes, cached.fr);
      return cached.cd;
    }
    if (codesLoading) return codesLoading;
    codesLoading = (async () => {
      const map = {};
      let start = 1;
      for (let page = 0; page < 5; page++) {
        const r = resultOf(await openApi(`SearchSTNBySubwayLineInfo/${start}/${start + 999}/`), 'SearchSTNBySubwayLineInfo');
        if (!r.rows.length) {
          if (page === 0) throw new Error(r.message || r.code || '역 코드 조회 실패');
          break;
        }
        for (const row of r.rows) {
          const id = lineIdFromLineNum(row.LINE_NUM);
          if (!id) continue;
          const nm = normName(row.STATION_NM);
          ((map[id] = map[id] || {})[nm] = map[id][nm] || []).push(String(row.STATION_CD));
          if (row.FR_CODE) ((frCodes[id] = frCodes[id] || {})[nm] = frCodes[id][nm] || []).push(String(row.FR_CODE));
        }
        start += 1000;
        if (start > r.total) break;
      }
      await store.put('stationCodes2', { cd: map, fr: frCodes }, 24 * 3600);
      return map;
    })().finally(() => {
      codesLoading = null;
    });
    return codesLoading;
  }

  async function officialTimetable(lineId, station, day) {
    if (!CAPITAL_LINE_IDS.has(lineId)) return { ok: false, error: '수도권 노선만 공식 시간표를 지원합니다.' };
    const week = WEEK_TAG[day];
    if (!week) return { ok: false, error: 'day 는 weekday|sat|sun 중 하나' };
    const key = `tt:${lineId}|${normName(station)}|${day}`;
    const hit = await store.get(key);
    if (hit) return hit;

    const codes = ((await getStationCodes())[lineId] || {})[normName(station)];
    if (!codes || !codes.length) return { ok: true, available: false, reason: '공식 시간표 제공 대상 역이 아닙니다.' };

    const dirs = [];
    for (const tag of ['1', '2']) {
      const trains = [];
      for (const cd of codes) {
        const r = resultOf(await openApi(`SearchSTNTimeTableByIDService/1/1000/${cd}/${week}/${tag}/`), 'SearchSTNTimeTableByIDService');
        if (!r.rows.length && r.code && r.code !== 'INFO-200' && r.code !== 'INFO-000') throw new Error(r.message || r.code);
        for (const row of r.rows) {
          const dest = row.SUBWAYENAME || '';
          const t = hhmm(row.LEFTTIME) || hhmm(row.ARRIVETIME);
          if (!t || normName(dest) === normName(station)) continue; // 이 역 종착(도착만) 열차 제외
          const ex = String(row.EXPRESS_YN || '').toUpperCase();
          trains.push({ t, dest, origin: row.SUBWAYSNAME || '', trainNo: row.TRAIN_NO || '', express: ex !== '' && ex !== 'G' && ex !== 'N' });
        }
      }
      trains.sort((a, b) => minutesOf(a.t) - minutesOf(b.t));
      if (trains.length) dirs.push({ tag, trains });
    }
    const data = { ok: true, available: dirs.length > 0, codes, dirs, reason: dirs.length ? undefined : '해당 요일 시간표 데이터가 없습니다.' };
    await store.put(key, data, 6 * 3600);
    return data;
  }

  /* ---------- SK Open API 공통: 월 사용량 관리 ---------- */
  const kstMonth = () => kstDay().slice(0, 7);
  async function skUsage() {
    const month = kstMonth();
    const u = (await store.getP('sk:' + month)) || { month, count: 0, exhausted: false };
    return u;
  }
  async function skUsageInfo() {
    const u = await skUsage();
    return { month: u.month, count: u.count, limit: SK_MONTHLY_LIMIT, left: u.exhausted ? 0 : Math.max(0, SK_MONTHLY_LIMIT - u.count), realtime: SK_REALTIME };
  }
  const QUOTA_MSG = () => `SK 혼잡도 API 이번 달 사용량(${SK_MONTHLY_LIMIT}회)을 모두 썼습니다. 다음 달 1일에 초기화됩니다.`;
  /** 한도 안에서만 호출. 한도면 null */
  async function skFetch(url) {
    const u = await skUsage();
    if (u.exhausted || u.count >= SK_MONTHLY_LIMIT) return null;
    u.count++;
    await store.putP('sk:' + u.month, u, 40 * 24 * 3600);
    const r = await fetchJson(url, 8000, { appKey: SK_KEY, Accept: 'application/json' });
    const b = r.body || {};
    const msg = String(b.msg || b.message || (b.status && b.status.message) || b.error || '');
    // SK 가 한도 초과로 거절하면 이번 달은 더 부르지 않음
    if (r.status === 429 || /quota|limit|exceed|초과|한도|사용량/i.test(msg)) {
      u.exhausted = true;
      await store.putP('sk:' + u.month, u, 40 * 24 * 3600);
      r.quota = true;
    }
    return r;
  }

  /* ---------- 실시간 칸별 혼잡도 (SK Open API, 별도 승인 필요) ---------- */
  async function congestion(lineNum, trainNo) {
    if (!SK_REALTIME) return { ok: false, disabled: true, error: 'SK 실시간 칸 혼잡도가 꺼져 있습니다 (SK_REALTIME=on 으로 켬).' };
    const line = String(lineNum || '').replace(/[^0-9]/g, '');
    const digits = String(trainNo || '').replace(/[^0-9]/g, '');
    if (!line || !digits) return { ok: false, error: 'line, train 파라미터가 필요합니다.' };
    const key = `cg:${line}:${digits}`;
    const hit = await store.get(key);
    if (hit) return hit;
    // SK 열차번호(trainY) = 서울시 실시간 API 의 열차번호 (사용량을 아끼려고 형식 재시도는 하지 않음)
    const r = await skFetch(`${SK_BASE}/puzzle/subway/congestion/rltm/trains/${line}/${digits}`);
    if (!r) return { ok: false, quota: true, error: QUOTA_MSG() };
    const body = r.body || {};
    const res = body.data && body.data.congestionResult;
    let data;
    if (body.success !== false && res) {
      const cars = String(res.congestionCar || '')
        .split('|')
        .map((x) => x.trim())
        .filter((x) => x !== '')
        .map(Number);
      data = { ok: true, trainY: digits, cars: cars.every((x) => Number.isFinite(x)) ? cars : [], train: Number(res.congestionTrain) || null, type: res.congestionType ?? null, at: Date.now() };
    } else {
      data = { ok: false, trainY: digits, quota: r.quota, error: body.msg || body.message || `HTTP ${r.status}`, code: body.code };
    }
    await store.put(key, data, data.ok ? 60 : 600);
    return data;
  }

  /* ---------- 통계 칸 혼잡도 (SK: 진입 역 기준, 요일·10분 단위) ---------- */
  const SK_ROUTE_NM = { s1: '1호선', s2: '2호선', s3: '3호선', s4: '4호선', s5: '5호선', s6: '6호선', s7: '7호선', s8: '8호선', s9: '9호선', sbd: '신분당선' };
  const DOWS = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'];

  async function skStatCar(lineId, station, dow, hh, cachedOnly) {
    const routeNm = SK_ROUTE_NM[lineId];
    if (!routeNm) return { ok: false, error: '통계 칸 혼잡도는 수도권 1~9호선·신분당선만 제공됩니다.' };
    if (!DOWS.includes(dow) || !/^(0[5-9]|1\d|2[0-3])$/.test(hh)) return { ok: false, error: 'dow(MON~SUN), hh(05~23) 가 필요합니다.' };
    const key = `cs:${lineId}:${normName(station)}:${dow}:${hh}`;
    const hit = await store.getP(key); // 통계는 분기 단위로 바뀌므로 30일 보관
    if (hit) return { ...hit, cached: true };
    const err = await store.get(key + ':err');
    if (err) return { ...err, usage: await skUsageInfo() };
    if (cachedOnly) return { ok: false, notCached: true, usage: await skUsageInfo() };

    // 1) 역번호(FR_CODE) 방식 (SK 「지하철 혼잡도」 상품) → 2) 노선명·역명 방식 (TMAP 대중교통 상품)
    const urls = [];
    if (OPENAPI_KEY) {
      try {
        await getStationCodes();
      } catch {
        /* 역 코드 조회 실패 시 2) 만 시도 */
      }
      for (const fr of ((frCodes[lineId] || {})[normName(station)] || []).slice(0, 1)) {
        urls.push(`${SK_BASE}/puzzle/subway/congestion/stat/car/stations/${encodeURIComponent(fr)}?dow=${dow}&hh=${hh}`);
      }
    }
    // 사용량을 아끼려고 한 가지 방식만 호출: 역번호를 알면 1), 모르면 2)
    if (!urls.length) urls.push(`${SK_BASE}/transit/puzzle/subway/congestion/stat/car?routeNm=${encodeURIComponent(routeNm)}&stationNm=${encodeURIComponent(normName(station) + '역')}&dow=${dow}&hh=${hh}`);

    let data = null;
    for (const url of urls) {
      const r = await skFetch(url);
      if (!r) return { ok: false, quota: true, error: QUOTA_MSG(), usage: await skUsageInfo() };
      const { status, body } = r;
      const st = body && body.status;
      const c = body && body.contents;
      if (st && String(st.code) === '00' && c && Array.isArray(c.stat)) {
        data = {
          ok: true,
          station: c.stationName,
          period: c.statStartDate && c.statEndDate ? `${c.statStartDate}~${c.statEndDate}` : null,
          stat: c.stat.map((x) => ({
            prev: normName(x.prevStationName),
            start: normName(x.startStationName),
            end: normName(x.endStationName),
            updn: x.updnLine,
            express: Number(x.directAt) === 1,
            data: (x.data || []).map((d) => ({ mm: d.mm, cars: (d.congestionCar || []).map(Number) })),
          })),
        };
        break;
      }
      data = { ok: false, quota: r.quota, error: (st && st.message) || (body && (body.msg || body.message)) || `HTTP ${status}` };
      if (r.quota || status === 401 || status === 403 || status === 429) break;
    }
    if (data.ok) await store.putP(key, data, 30 * 24 * 3600);
    else await store.put(key + ':err', data, 600);
    return { ...data, usage: await skUsageInfo() };
  }

  /** 경로 + 쿼리 → { status, body } */
  async function handle(pathname, params) {
    const fail = (e, what) => ({ status: 502, body: { ok: false, error: `${what} 호출 실패: ` + (e.name === 'AbortError' ? '시간 초과' : e.message) } });
    if (pathname === '/api/status') {
      return { status: 200, body: { realtime: Boolean(API_KEY), timetable: Boolean(OPENAPI_KEY), congestion: Boolean(SK_KEY), skUsage: SK_KEY ? await skUsageInfo() : null, usage: API_KEY ? await usageInfo() : null } };
    }
    if (pathname === '/api/congestion/stat') {
      if (!SK_KEY) return { status: 503, body: { ok: false, error: 'SK_OPEN_API_KEY 가 설정되지 않았습니다.' } };
      try {
        return { status: 200, body: await skStatCar(params.get('line') || '', params.get('station') || '', params.get('dow') || '', params.get('hh') || '', params.get('cachedOnly') === '1') };
      } catch (e) {
        return fail(e, 'SK 통계 혼잡도 API');
      }
    }
    if (pathname === '/api/congestion') {
      if (!SK_KEY) return { status: 503, body: { ok: false, error: 'SK_OPEN_API_KEY 가 설정되지 않았습니다.' } };
      try {
        return { status: 200, body: await congestion(params.get('line'), params.get('train')) };
      } catch (e) {
        return fail(e, 'SK 혼잡도 API');
      }
    }
    if (pathname === '/api/timetable') {
      if (!OPENAPI_KEY) return { status: 503, body: { ok: false, error: 'SEOUL_OPENAPI_KEY 가 설정되지 않았습니다.' } };
      try {
        return { status: 200, body: await officialTimetable(params.get('line'), params.get('station') || '', params.get('day') || 'weekday') };
      } catch (e) {
        return fail(e, '공식 시간표 API');
      }
    }
    if (pathname === '/api/position' || pathname === '/api/arrival') {
      if (!API_KEY) return { status: 503, body: { ok: false, error: 'SEOUL_API_KEY 가 설정되지 않았습니다.' } };
      const isPos = pathname === '/api/position';
      const arg = params.get(isPos ? 'line' : 'station');
      if (!arg) return { status: 400, body: { ok: false, error: `${isPos ? 'line' : 'station'} 파라미터가 필요합니다.` } };
      try {
        return { status: 200, body: await realtime(isPos ? 'realtimePosition' : 'realtimeStationArrival', arg, isPos ? 300 : 50) };
      } catch (e) {
        return fail(e, '실시간 API');
      }
    }
    return { status: 404, body: { ok: false, error: 'not found' } };
  }

  return { handle, usageInfo, realtime, officialTimetable, congestion, store, DAILY_LIMIT, hasRealtime: Boolean(API_KEY), hasTimetable: Boolean(OPENAPI_KEY), hasCongestion: Boolean(SK_KEY) };
}
