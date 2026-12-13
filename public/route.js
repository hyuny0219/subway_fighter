/*
 * 길찾기: 출발역 → 도착역 경로와 소요 시간
 *  1) 노선 그래프에서 최단 경로(최소 시간 / 최소 환승)를 찾고
 *  2) 예상 시간표로 "지금 출발하면" 각 구간의 탑승·도착 시각(대기·환승 시간 포함)을 계산한다.
 */
(function () {
  const root = typeof window !== 'undefined' ? window : globalThis;
  const SD = root.Schedule || (typeof require !== 'undefined' ? require('./schedule.js') : null);

  const WALK_OTHER_LINE = 4; // 다른 노선 환승 도보(분)
  const WALK_SAME_LINE = 1; // 같은 노선 다른 운행계통(지선 등)으로 갈아타기(분)
  const FEW_TRANSFER_PENALTY = 15; // 최소 환승 모드에서 환승 1회당 가산(분)

  const graphCache = new Map();

  /** 도시 하나의 그래프. 노드 = 노선|운행계통|역 */
  function buildGraph(city) {
    if (graphCache.has(city.id)) return graphCache.get(city.id);
    const adj = new Map();
    const byName = new Map(); // 역 이름 → 노드 key[]
    const add = (from, edge) => {
      if (!adj.has(from)) adj.set(from, []);
      adj.get(from).push(edge);
    };
    const nodeKey = (line, seg, name) => `${line.id}|${seg.index}|${name}`;

    for (const line of city.lines) {
      for (const seg of line.segments) {
        const st = seg.stations;
        for (let i = 0; i < st.length; i++) {
          const k = nodeKey(line, seg, st[i]);
          if (!byName.has(st[i])) byName.set(st[i], []);
          if (!byName.get(st[i]).includes(k)) byName.get(st[i]).push(k);
          if (i + 1 < st.length) {
            const k2 = nodeKey(line, seg, st[i + 1]);
            const w = seg.op.perStation;
            add(k, { to: k2, w, ride: { line, seg, dir: 1, from: i, to: i + 1 } });
            add(k2, { to: k, w, ride: { line, seg, dir: -1, from: i + 1, to: i } });
          }
        }
      }
    }
    // 같은 이름의 역끼리 환승
    for (const [, keys] of byName) {
      for (const a of keys)
        for (const b of keys) {
          if (a === b) continue;
          const [la] = a.split('|');
          const [lb, sb] = b.split('|');
          const line = city.lines.find((l) => l.id === lb);
          const seg = line.segments[Number(sb)];
          const walk = la === lb ? WALK_SAME_LINE : WALK_OTHER_LINE;
          // 갈아탈 노선의 평균 대기(배차 절반)를 더해 경로 선택에 반영
          add(a, { to: b, w: walk + seg.op.headway.day / 2, transfer: { walk, sameLine: la === lb } });
        }
    }
    const g = { adj, byName };
    graphCache.set(city.id, g);
    return g;
  }

  /** 다익스트라. mode: 'fast' | 'few' */
  function shortestPath(city, fromName, toName, mode) {
    const g = buildGraph(city);
    const starts = g.byName.get(fromName);
    const goals = new Set(g.byName.get(toName) || []);
    if (!starts || !goals.size) return null;
    const dist = new Map();
    const prev = new Map();
    const pq = []; // 작은 그래프라 단순 정렬 큐로 충분
    for (const s of starts) {
      dist.set(s, 0);
      pq.push([0, s]);
    }
    let goal = null;
    while (pq.length) {
      pq.sort((a, b) => a[0] - b[0]);
      const [d, u] = pq.shift();
      if (d > dist.get(u)) continue;
      if (goals.has(u)) {
        goal = u;
        break;
      }
      for (const e of g.adj.get(u) || []) {
        // 출발역/도착역 안에서의 환승은 의미 없음
        if (e.transfer && (u.endsWith('|' + fromName) || u.endsWith('|' + toName))) continue;
        const nd = d + e.w + (e.transfer && mode === 'few' ? FEW_TRANSFER_PENALTY : 0);
        if (nd < (dist.has(e.to) ? dist.get(e.to) : Infinity)) {
          dist.set(e.to, nd);
          prev.set(e.to, { u, e });
          pq.push([nd, e.to]);
        }
      }
    }
    if (!goal) return null;
    const edges = [];
    for (let v = goal; prev.has(v); v = prev.get(v).u) edges.unshift(prev.get(v).e);
    return edges;
  }

  /** 간선 목록 → 탑승 구간(legs) */
  function toLegs(edges) {
    const legs = [];
    let pendingWalk = 0;
    for (const e of edges) {
      if (e.transfer) {
        pendingWalk = e.transfer.walk;
        continue;
      }
      const r = e.ride;
      const last = legs[legs.length - 1];
      if (last && !pendingWalk && last.line === r.line && last.seg === r.seg && last.dir === r.dir) {
        last.toIdx = r.to;
        last.stops++;
      } else {
        legs.push({ line: r.line, seg: r.seg, dir: r.dir, fromIdx: r.from, toIdx: r.to, stops: 1, walkBefore: pendingWalk });
      }
      pendingWalk = 0;
    }
    for (const l of legs) {
      l.from = l.seg.stations[l.fromIdx];
      l.to = l.seg.stations[l.toIdx];
      l.rideMin = l.stops * l.seg.op.perStation;
      l.towards = SD.destName(l.seg, l.dir);
    }
    return legs;
  }

  /** 순환선에서 시간표 조회용 인덱스 (시청은 0 과 n-1 두 곳) */
  function boardIndex(seg, idx, dir) {
    const n = seg.stations.length;
    if (seg.loop && dir > 0 && idx === n - 1) return 0;
    if (seg.loop && dir < 0 && idx === 0) return n - 1;
    return idx;
  }

  /**
   * 경로 계산
   * @returns {{ legs, totalMin, rideMin, waitMin, walkMin, transfers, departAt, arriveAt, lastTrainMissed }}
   */
  /**
   * 경로 계산 (경유역 포함)
   * @param stops [출발, 경유..., 도착]
   * @returns {{ legs, totalMin, rideMin, waitMin, walkMin, transfers, departAt, arriveAt, lastTrainMissed, vias }}
   */
  function planVia(city, stops, opts) {
    const o = Object.assign({ mode: 'fast', dayType: 'weekday', t: 8 * 60 }, opts || {});
    const list = stops.filter(Boolean);
    if (list.length < 2) return { error: '출발역과 도착역을 골라 주세요.' };
    for (let i = 1; i < list.length; i++) if (list[i] === list[i - 1]) return { error: `같은 역(${list[i]})이 연달아 있습니다.` };

    // 구간별 최단 경로를 이어 붙인다. 경유역에서 노선이 바뀌면 환승(도보)을 넣고,
    // 같은 노선·방향으로 이어지면 그대로 타고 가므로(toLegs 가 합침) 대기 없음
    const edges = [];
    for (let i = 0; i + 1 < list.length; i++) {
      const part = shortestPath(city, list[i], list[i + 1], o.mode);
      if (!part) return { error: `${list[i]} → ${list[i + 1]} 경로를 찾을 수 없습니다.` };
      const prev = edges.length ? edges[edges.length - 1].ride : null;
      const next = part[0] && (part[0].ride || (part[1] && part[1].ride));
      if (prev && next && part[0].ride && (prev.line !== next.line || prev.seg !== next.seg)) {
        edges.push({ transfer: { walk: prev.line === next.line ? WALK_SAME_LINE : WALK_OTHER_LINE } });
      }
      edges.push(...part);
    }
    const legs = toLegs(edges);
    let t = o.t;
    let wait = 0;
    let walk = 0;
    let missed = false;
    let cut = null; // 막차가 끊기는 곳 { leg, station, line, to, reachAt, lastTrain }
    for (const l of legs) {
      t += l.walkBefore;
      walk += l.walkBefore;
      // 공식 시간표가 있으면 우선 사용 (opts.timesFor), 없으면 예상 시간표
      const official = o.timesFor ? o.timesFor(l.line, l.seg, l.fromIdx, l.dir, o.dayType) : null;
      const times = official || SD.stationTimes(l.line, l.seg, boardIndex(l.seg, l.fromIdx, l.dir), o.dayType, l.dir);
      l.official = Boolean(official);
      const next = times.find((x) => x >= t - 0.01);
      l.waitMin = 0;
      if (missed) {
        l.board = null; // 앞 구간에서 이미 막차가 끊김
        l.afterCut = true;
      } else if (next === undefined) {
        missed = true; // 막차 이후 — 대기 없이 운행 시간만 더함
        l.board = null;
        l.cut = true;
        l.lastTrain = times.length ? times[times.length - 1] : null;
        cut = { leg: legs.indexOf(l), station: l.from, line: l.line, to: l.to, reachAt: t, lastTrain: l.lastTrain };
      } else {
        wait += next - t;
        l.waitMin = next - t;
        t = next;
        l.board = next;
      }
      t += l.rideMin;
      l.arrive = l.board === null ? null : t;
      // 이 구간 안에서 지나가는 경유역 (내리지 않고 통과)
      const passed = [];
      const step = l.dir;
      for (let k = l.fromIdx + step; k !== l.toIdx; k += step) {
        if (k < 0 || k >= l.seg.stations.length) break;
        if (list.slice(1, -1).includes(l.seg.stations[k])) passed.push(l.seg.stations[k]);
      }
      l.passVias = passed;
    }
    const ride = legs.reduce((s, l) => s + l.rideMin, 0);
    return {
      legs,
      rideMin: ride,
      waitMin: wait,
      walkMin: walk,
      totalMin: t - o.t,
      transfers: legs.length - 1,
      departAt: o.t,
      arriveAt: t,
      firstBoard: legs[0].board,
      lastTrainMissed: missed,
      cut,
      official: legs.some((l) => l.official),
      stations: legs.reduce((s, l) => s + l.stops, 0),
      vias: list.slice(1, -1),
    };
  }

  function plan(city, fromName, toName, opts) {
    if (fromName === toName) return { error: '출발역과 도착역이 같습니다.' };
    return planVia(city, [fromName, toName], opts);
  }

  root.Route = { plan, planVia, buildGraph, shortestPath };
  if (typeof module !== 'undefined') module.exports = root.Route;
})();
