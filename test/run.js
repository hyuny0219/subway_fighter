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
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
