// 데이터 무결성 및 시간표 엔진 기본 테스트
const assert = require('assert');
const { CITIES } = require('../public/data.js');
const SD = require('../public/schedule.js');

let lines = 0;
for (const c of CITIES) {
  for (const l of c.lines) {
    lines++;
    assert(l.color && l.segments.length, `${l.name}: 색상/구간 누락`);
    for (const s of l.segments) {
      assert(s.stations.length >= 2, `${l.name} ${s.name}: 역 부족`);
      const body = s.loop ? s.stations.slice(0, -1) : s.stations;
      assert.strictEqual(new Set(body).size, body.length, `${l.name} ${s.name}: 중복 역 ${body.filter((x, i) => body.indexOf(x) !== i)}`);
      if (s.loop) assert.strictEqual(s.stations[0], s.stations.at(-1), `${l.name}: 순환선 시작=끝`);
      for (const day of ['weekday', 'sat', 'sun']) {
        for (const dir of [1, -1]) {
          const d = SD.departures(l, s, day, dir);
          assert(d.length > 10, `${l.name} ${s.name}: 운행 횟수 부족`);
          for (let i = 1; i < d.length; i++) assert(d[i] > d[i - 1]);
        }
      }
    }
  }
}
// 시뮬레이션: 낮 12시 2호선 열차 수가 합리적
const l2 = CITIES[0].lines.find((l) => l.id === 's2');
const tr = SD.simulateTrains(l2, 'weekday', 12 * 60);
assert(tr.length > 20 && tr.length < 80, '2호선 열차 수 ' + tr.length);
tr.forEach((t) => assert(t.pos >= 0 && t.pos <= l2.segments[t.seg].stations.length - 1));
// 새벽 3시 반엔 운행 없음
assert.strictEqual(SD.simulateTrains(l2, 'weekday', 3.5 * 60).length, 0);
// 시간표: 종착역 방향 없음
const seg = l2.segments[1];
assert.strictEqual(SD.stationTimes(l2, seg, seg.stations.length - 1, 'weekday', 1).length, 0);
assert.strictEqual(SD.fmt(1470), '00:30');
console.log(`OK — ${CITIES.length}개 지역, ${lines}개 노선 검증 완료`);

// 길찾기
const Route = require('../public/route.js');
const cap = CITIES[0];
const r1 = Route.plan(cap, '서울역', '강남', { dayType: 'weekday', t: 8 * 60 });
assert(!r1.error && r1.legs.length >= 1 && r1.totalMin > 15 && r1.totalMin < 70, '서울역→강남 ' + r1.totalMin);
assert.strictEqual(r1.legs[0].from, '서울역');
assert.strictEqual(r1.legs[r1.legs.length - 1].to, '강남');
const r2 = Route.plan(cap, '강남', '역삼', { dayType: 'weekday', t: 12 * 60 });
assert(r2.transfers === 0 && r2.legs[0].stops === 1, '인접역');
const loop = Route.plan(cap, '충정로', '을지로입구', { dayType: 'weekday', t: 12 * 60 });
assert(loop.legs.length === 1 && loop.legs[0].stops === 2, '순환선 시청 통과');
const few = Route.plan(cap, '노원', '잠실', { mode: 'few', dayType: 'weekday', t: 12 * 60 });
const fast = Route.plan(cap, '노원', '잠실', { mode: 'fast', dayType: 'weekday', t: 12 * 60 });
assert(few.transfers <= fast.transfers, '최소 환승');
assert(Route.plan(cap, '강남', '서면').error, '다른 도시');
assert(Route.plan(cap, '강남', '노원', { dayType: 'weekday', t: 25 * 60 }).lastTrainMissed, '막차 이후');
console.log('OK — 길찾기');

// 혼잡도 추정
const C = require('../public/congestion.js');
const line2 = cap.lines.find((l) => l.id === 's2');
const peak = C.estimate(line2, { seg: 0, pos: 20, trainNo: '2201' }, 8 * 60, 'weekday');
const night = C.estimate(line2, { seg: 0, pos: 20, trainNo: '2201' }, 23.5 * 60, 'weekday');
assert.strictEqual(peak.length, 10);
assert(peak.reduce((a, b) => a + b) > night.reduce((a, b) => a + b), '출근 시간이 더 혼잡');
assert.strictEqual(C.level(60).label, '여유');
assert.strictEqual(C.level(120).label, '보통');
assert.strictEqual(C.level(140).label, '주의');
assert.strictEqual(C.level(159).label, '혼잡');
console.log('OK — 칸별 혼잡도 추정');

// 공식 시간표 API 노선명 매핑 + 실시간 호출 한도 관리 (api/core.mjs)
(async () => {
  const core = await import('../api/core.mjs');
  const cases = { '01호선': 's1', '02호선': 's2', '09호선': 's9', '경의선': 'gj', '공항철도': 'ar', '경춘선': 'gc', '수인분당선': 'sb', '신분당선': 'sbd', '우이신설경전철': 'ui', '서해선': 'sh', '신림선': 'sl', 'GTX-A': 'gtxa', '인천선': 'ic1', '인천2호선': 'ic2' };
  for (const [k, v] of Object.entries(cases)) assert.strictEqual(core.lineIdFromLineNum(k), v, k);
  // 앱의 수도권 노선 id 와 일치
  assert.deepStrictEqual([...core.CAPITAL_LINE_IDS].sort(), CITIES[0].lines.map((l) => l.id).sort());
  console.log('OK — 공식 시간표 노선 매핑');

  let calls = 0;
  const fakeFetch = async () => {
    calls++;
    return new Response(JSON.stringify({ errorMessage: { code: 'INFO-000' }, realtimePositionList: [{ statnNm: '강남' }] }));
  };
  const api = core.createApi({ apiKey: 'k', dailyLimit: 5, fetch: fakeFetch });
  const p = new URLSearchParams({ line: '2호선' });
  const r1 = await api.handle('/api/position', p);
  const r2 = await api.handle('/api/position', p); // 30초 공유 캐시
  assert(r1.body.ok && r2.body.ok && calls === 1, '캐시 공유');
  const real = Date.now;
  Date.now = () => real() + 40_000; // 40초 뒤: 한도 5회 → 호출 간격이 길어 마지막 데이터 재사용
  const r3 = await api.handle('/api/position', p);
  assert(r3.body.stale && calls === 1, '간격 조절');
  Date.now = real;
  await api.store.putUsage({ ...(await api.store.getUsage(new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10))), count: 5 });
  const r4 = await api.handle('/api/arrival', new URLSearchParams({ station: '서울' }));
  assert(!r4.body.ok && r4.body.quota && calls === 1, '한도 초과');
  console.log('OK — 실시간 호출 한도 관리');

  // SK 칸 혼잡도: 열차번호 변환, 헤더, 응답 파싱
  let seen = null;
  const sk = core.createApi({
    skKey: 'sk',
    fetch: async (url, opt) => {
      seen = { url, key: opt.headers.appKey };
      return new Response(JSON.stringify({ success: true, data: { congestionResult: { congestionTrain: '90', congestionCar: '50|80|120|160', congestionType: 1 } } }));
    },
  });
  const c = await sk.handle('/api/congestion', new URLSearchParams({ line: '2', train: '2201' }));
  assert(c.body.ok && c.body.cars.join() === '50,80,120,160' && seen.url.endsWith('/trains/2/2201') && seen.key === 'sk', 'SK 혼잡도');
  // 열차번호를 그대로 먼저, 실패(-101)하면 "노선+끝3자리" 로 재시도
  const tried = [];
  const sk2 = core.createApi({
    skKey: 'sk',
    fetch: async (url) => {
      const tr = url.split('/').pop();
      tried.push(tr);
      if (tr === '2215') return new Response(JSON.stringify({ success: true, data: { congestionResult: { congestionCar: '10|20', congestionTrain: '15' } } }));
      return new Response(JSON.stringify({ success: false, code: -101, msg: `Invalid train request line:2 trainY:${tr}.` }), { status: 400 });
    },
  });
  const c2 = await sk2.handle('/api/congestion', new URLSearchParams({ line: '2', train: '3215' }));
  assert(c2.body.ok && tried.join() === '3215,2215' && c2.body.trainY === '2215', 'SK 열차번호 재시도 ' + tried);
  console.log('OK — SK 칸 혼잡도 중계');

  // SK 통계 칸 혼잡도: FR_CODE 경로 실패 시 노선명·역명 경로로
  const urls = [];
  const st = core.createApi({
    skKey: 'sk',
    fetch: async (url) => {
      urls.push(url);
      if (url.includes('/transit/')) {
        return new Response(JSON.stringify({ status: { code: '00' }, contents: { stationName: '강남역', stat: [{ prevStationName: '교대역', startStationName: '시청역', endStationName: '시청역', updnLine: 0, directAt: 0, data: [{ mm: '10', congestionCar: [40, 50] }] }] } }));
      }
      return new Response('{}', { status: 404 });
    },
  });
  const sc = await st.handle('/api/congestion/stat', new URLSearchParams({ line: 's2', station: '강남', dow: 'FRI', hh: '08' }));
  assert(sc.body.ok && sc.body.stat[0].prev === '교대' && sc.body.stat[0].data[0].cars.join() === '40,50', 'SK 통계 ' + JSON.stringify(sc.body));
  assert(urls[0].includes('routeNm=2%ED%98%B8%EC%84%A0') && urls[0].includes('stationNm=%EA%B0%95%EB%82%A8%EC%97%AD'), urls[0]);
  const bad = await st.handle('/api/congestion/stat', new URLSearchParams({ line: 'ar', station: '서울역', dow: 'FRI', hh: '08' }));
  assert(!bad.body.ok, '공항철도는 미지원');
  console.log('OK — SK 통계 칸 혼잡도 중계');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
