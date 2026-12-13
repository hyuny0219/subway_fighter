/*
 * 예상 시간표 / 열차 위치 시뮬레이션 엔진
 * 모든 시각은 "운행일 기준 분" (예: 05:30 = 330, 다음날 00:30 = 1470) 으로 다룹니다.
 */
(function () {
  const DAY_TYPES = { weekday: '평일', sat: '토요일', sun: '일요일·공휴일' };

  function parseHM(s) {
    const [h, m] = s.split(':').map(Number);
    let v = h * 60 + m;
    if (v < 180) v += 1440; // 새벽 3시 이전 = 전날 운행일
    return v;
  }

  function fmt(min) {
    const m = Math.round(min);
    const h = Math.floor(m / 60) % 24;
    const mm = m % 60;
    return String(h).padStart(2, '0') + ':' + String(mm).padStart(2, '0');
  }

  /** 한국 표준시 기준 현재 시각 → { dayType, min(운행일 기준 분, 초 포함 소수) } */
  function nowKST(date) {
    const d = new Date((date ? date.getTime() : Date.now()) + 9 * 3600 * 1000);
    let min = d.getUTCHours() * 60 + d.getUTCMinutes() + d.getUTCSeconds() / 60;
    let dow = d.getUTCDay();
    if (min < 180) {
      min += 1440;
      dow = (dow + 6) % 7; // 전날 운행일
    }
    const dayType = dow === 0 ? 'sun' : dow === 6 ? 'sat' : 'weekday';
    return { min, dayType };
  }

  function headwayAt(op, dayType, t) {
    const h = op.headway;
    const hour = Math.floor(t / 60);
    if (t >= 22 * 60) return h.night;
    if (dayType === 'sat') return h.sat;
    if (dayType === 'sun') return h.sun;
    if ((hour >= 7 && hour < 9) || (hour >= 18 && hour < 20)) return h.peak;
    if (t < 6 * 60 + 30) return h.night;
    return h.day;
  }

  /** 방면 이름 (순환선은 외선/내선) */
  function destName(seg, dir) {
    if (seg.loop) return dir > 0 ? '외선순환' : '내선순환';
    return dir > 0 ? seg.stations[seg.stations.length - 1] : seg.stations[0];
  }

  // 운행 종료: 이 시각까지 종점에 닿지 못하는 열차는 출발시키지 않음 (다음날 01:00)
  const SERVICE_END = 25 * 60;
  /** 기점에서 마지막으로 출발하는 시각. op.last 는 막차가 노선 가운데쯤을 지나는 시각으로 본다 */
  function lastDeparture(seg) {
    const op = seg.op;
    const trip = (seg.stations.length - 1) * op.perStation;
    return Math.max(parseHM(op.first), Math.min(parseHM(op.last) - trip / 2, SERVICE_END - trip));
  }
  /** 첫차 시각(분): 이 노선의 가장 이른 기점 출발 */
  function firstDeparture(line) {
    return Math.min(...line.segments.map((s) => parseHM(s.op.first)));
  }

  const depCache = new Map();
  /** 기점 출발 시각 목록 (dir: +1 하행 / -1 상행) */
  function departures(line, seg, dayType, dir) {
    const key = line.id + ':' + seg.index + ':' + dayType + ':' + dir;
    if (depCache.has(key)) return depCache.get(key);
    const op = seg.op;
    // 상행은 반 배차만큼 엇갈리게 출발
    let t = parseHM(op.first) + (dir < 0 ? Math.min(3, headwayAt(op, dayType, parseHM(op.first)) / 2) : 0);
    const last = lastDeparture(seg);
    const list = [];
    while (t <= last) {
      list.push(t);
      t += headwayAt(op, dayType, t);
    }
    depCache.set(key, list);
    return list;
  }

  /** 특정 역 정차 시각(분) 목록 — 해당 방향으로 출발하는 열차 */
  function stationTimes(line, seg, idx, dayType, dir) {
    const n = seg.stations.length;
    const p = seg.op.perStation;
    const hops = dir > 0 ? idx : n - 1 - idx;
    const remaining = dir > 0 ? n - 1 - idx : idx;
    if (remaining <= 0) return []; // 종착역에서는 해당 방향 출발 없음
    return departures(line, seg, dayType, dir).map((d) => d + hops * p);
  }

  /** 해당 운행일, 현재 시각의 시뮬레이션 열차 목록 */
  function simulateTrains(line, dayType, t) {
    const trains = [];
    line.segments.forEach((seg) => {
      const n = seg.stations.length;
      const p = seg.op.perStation;
      const trip = (n - 1) * p;
      for (const dir of [1, -1]) {
        const deps = departures(line, seg, dayType, dir);
        deps.forEach((d, k) => {
          const el = t - d;
          if (el < 0 || el > trip) return;
          const x = el / p;
          const i = Math.floor(x);
          const frac = x - i;
          // 역마다 약 20% 시간은 정차
          let along, status;
          if (frac < 0.2 || i >= n - 1) {
            along = Math.min(i, n - 1);
            status = 'arrive';
          } else {
            along = i + (frac - 0.2) / 0.8;
            status = 'run';
          }
          const pos = dir > 0 ? along : n - 1 - along;
          const dest = destName(seg, dir);
          trains.push({
            seg: seg.index,
            pos,
            dir,
            dest,
            status,
            trainNo: (dir > 0 ? 'S' : 'N') + String(seg.index) + String(k + 1).padStart(3, '0'),
            source: 'sim',
          });
        });
      }
    });
    return trains;
  }

  /** 시뮬레이션 기반 도착 예정 */
  function simulateArrivals(line, segIdx, idx, dayType, t, count) {
    const seg = line.segments[segIdx];
    const out = [];
    for (const dir of [1, -1]) {
      const times = stationTimes(line, seg, idx, dayType, dir).filter((x) => x >= t - 0.3);
      const dest = destName(seg, dir);
      out.push({ dir, dest, times: times.slice(0, count || 3) });
    }
    return out;
  }

  const root = typeof window !== 'undefined' ? window : globalThis;
  root.Schedule = { SERVICE_END, lastDeparture, firstDeparture, DAY_TYPES, destName, parseHM, fmt, nowKST, headwayAt, departures, stationTimes, simulateTrains, simulateArrivals };
  if (typeof module !== 'undefined') module.exports = root.Schedule;
})();
