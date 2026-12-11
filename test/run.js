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

// 공식 시간표 API 노선명 매핑
const { lineIdFromLineNum } = require('../server.js');
const cases = { '01호선': 's1', '02호선': 's2', '09호선': 's9', '경의선': 'gj', '공항철도': 'ar', '경춘선': 'gc', '수인분당선': 'sb', '신분당선': 'sbd', '우이신설경전철': 'ui', '서해선': 'sh', '신림선': 'sl', 'GTX-A': 'gtxa', '인천선': 'ic1', '인천2호선': 'ic2' };
for (const [k, v] of Object.entries(cases)) assert.strictEqual(lineIdFromLineNum(k), v, k);
console.log('OK — 공식 시간표 노선 매핑');
