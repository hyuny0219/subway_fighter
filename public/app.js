/* 지하철 파이터 — 화면 로직 */
(function () {
  const { CITIES } = window.SUBWAY_DATA;
  const SD = window.Schedule;
  const $ = (id) => document.getElementById(id);
  const ROW = 60; // CSS --row 와 동일
  const API = String(window.SUBWAY_API_BASE || '').replace(/\/$/, ''); // config.js
  const apiFetch = (path) => fetch(API + path).then((r) => r.json());

  const allLines = CITIES.flatMap((c) => c.lines);
  const lineById = Object.fromEntries(allLines.map((l) => [l.id, l]));
  const lineBySubwayId = Object.fromEntries(allLines.filter((l) => l.subwayId).map((l) => [l.subwayId, l]));

  const state = {
    city: 'capital',
    lineId: 's2',
    station: null, // 역 이름
    tab: 'arrival',
    ttDay: null,
    ttDir: null,
    realtimeAvailable: false,
    timetableAvailable: false,
    congestionAvailable: false,
    trainKey: null, // 선택한 열차
    viewDir: 1, // 노선도에 보여줄 운행 방향 (1: 하행·외선, -1: 상행·내선)
    route: { from: null, to: null, vias: [], mode: 'fast' },
    view: 'map', // 'map' 전체 노선도 | 'line' 노선별 보기
    live: null, // { lineId, at, trains, error }
  };

  /* ---------- 유틸 ---------- */
  // 실시간 API 역명과 앱 역명을 맞추기 위한 정규화
  const norm = (s) => String(s || '').replace(/\(.*?\)/g, '').replace(/\s/g, '').replace(/역$/, '');
  const apiStationName = (name) => norm(name);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const cityOf = (line) => CITIES.find((c) => c.id === line.city);
  const linesAtStation = (cityId, name) =>
    CITIES.find((c) => c.id === cityId).lines.filter((l) => l.segments.some((s) => s.stations.includes(name)));
  function lineBadge(l) {
    return `<i style="background:${l.color}" title="${esc(l.name)}">${esc(l.short)}</i>`;
  }

  /* ---------- 상단 내비게이션 ---------- */
  function renderCities() {
    $('citySelect').innerHTML = CITIES.map(
      (c) => `<option value="${c.id}" ${c.id === state.city ? 'selected' : ''}>${esc(c.name)}</option>`
    ).join('');
  }
  /** 노선별 화면의 노선 선택 목록 (현재 지역의 노선) */
  function renderLineChips() {
    const city = CITIES.find((c) => c.id === state.city);
    $('lineSelect').innerHTML = city.lines
      .map((l) => `<option value="${l.id}" ${l.id === state.lineId ? 'selected' : ''}>${esc(l.name)}</option>`)
      .join('');
  }
  $('lineSelect').addEventListener('change', (e) => {
    const id = e.target.value;
    selectLine(id, state.station && lineById[id].segments.some((s) => s.stations.includes(state.station)) ? state.station : null);
  });

  $('citySelect').addEventListener('change', (e) => {
    const city = CITIES.find((c) => c.id === e.target.value);
    if (!city) return;
    if (state.view === 'route') return openMap(city.id);
    if (state.view === 'map') {
      state.city = city.id;
      if (lineById[state.lineId].city !== city.id) state.lineId = city.lines[0].id;
      renderCities();
      renderLineChips();
      renderMap(true);
      saveHash();
    } else selectLine(city.lines[0].id, null);
  });
  function selectLine(lineId, station, opts) {
    const line = lineById[lineId];
    if (!(opts && opts.keepView)) setViewMode('line', true);
    state.lineId = lineId;
    state.city = line.city;
    state.live = null;
    state.ttDir = null;
    closeTrain(true);
    renderCities();
    renderLineChips();
    renderDiagram();
    selectStation(station);
    refreshLive();
    saveHash();
  }

  /* ---------- 노선도 ---------- */
  /** 방향 탭 이름: 「신사 방면」, 순환선은 「외선순환」 */
  function dirLabel(line, dir) {
    const d = SD.destName(line.segments[0], dir);
    return /순환$/.test(d) ? d : `${d} 방면`;
  }
  function renderDirTabs() {
    const line = lineById[state.lineId];
    $('dirTabs').innerHTML = [1, -1]
      .map((d) => `<button role="tab" aria-selected="${d === state.viewDir}" class="${d === state.viewDir ? 'active' : ''}" data-dir="${d}">${esc(dirLabel(line, d))}</button>`)
      .join('');
  }
  $('dirTabs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-dir]');
    if (!b || Number(b.dataset.dir) === state.viewDir) return;
    state.viewDir = Number(b.dataset.dir);
    renderDiagram();
    if (state.station) {
      document.querySelectorAll(`.st-row[data-st="${CSS.escape(state.station)}"]`).forEach((r, i) => {
        r.classList.add('sel');
        if (i === 0) scrollToRow(r);
      });
      renderEta();
    }
  });

  /** 환승 표시: 숫자 노선은 동그라미, 그 외는 짧은 이름 (수인분당, 경의중앙 …) */
  function xferPill(l) {
    const numbered = /^\d+$/.test(l.short);
    const label = numbered ? l.short : l.name.replace(/\s/g, '').replace(/[·]/g, '').replace(/선$/, '');
    return `<i class="${numbered ? 'num' : 'pill'}" style="background:${l.color}" title="${esc(l.name)}">${esc(label)}</i>`;
  }

  /** 운행 방향 순서로 표시할 때의 위치 (위 → 아래로 열차가 진행) */
  const shown = (seg, idx, dir) => (dir > 0 ? idx : seg.stations.length - 1 - idx);

  function renderDiagram() {
    const line = lineById[state.lineId];
    const dir = state.viewDir;
    $('lineTitle').innerHTML = `<span style="color:${line.color}">●</span> ${esc(line.name)}`;
    renderDirTabs();
    const others = cityOf(line).lines;
    $('diagram').innerHTML = line.segments
      .map((seg) => {
        const n = seg.stations.length;
        const order = seg.stations.map((name, i) => ({ name, i }));
        if (dir < 0) order.reverse();
        const rows = order
          .map(({ name, i }) => {
            const xf = others.filter((l) => l.id !== line.id && l.segments.some((s) => s.stations.includes(name)));
            const loopEnd = seg.loop && i === n - 1;
            const loopStart = seg.loop && i === 0;
            const note = (dir > 0 && loopEnd) || (dir < 0 && loopStart) ? ' <small>(한 바퀴)</small>' : '';
            return `<div class="st-row ${xf.length ? 'xfer' : ''}" data-st="${esc(name)}" data-seg="${seg.index}" data-idx="${i}">
              <span class="node"></span>
              <div class="st-main"><div class="st-title"><span class="name">${esc(name)}${note}</span><span class="xf">${xf.map(xferPill).join('')}</span></div>
              <div class="eta"></div></div></div>`;
          })
          .join('');
        const h = (n - 1) * ROW;
        const title = line.segments.length > 1 ? `<h3>${esc(seg.name)}</h3>` : '';
        return `<div class="segment" style="--line:${line.color}">${title}
          <div class="track-wrap" data-seg="${seg.index}"><div class="track" style="height:${h}px"></div>${rows}</div></div>`;
      })
      .join('');
    trainEls.clear();
    renderTrains();
  }

  $('diagram').addEventListener('click', (e) => {
    const tr = e.target.closest('.train');
    if (tr) return selectTrain(tr.dataset.key);
    const r = e.target.closest('.st-row');
    if (r) selectStation(r.dataset.st);
  });

  /* ---------- 열차 위치 ---------- */
  const trainEls = new Map();
  const lastTrains = new Map(); // key → 열차 (가장 최근 그린 목록)

  function currentTrains() {
    const line = lineById[state.lineId];
    const live = state.live;
    if (live && live.lineId === line.id && !live.error) return { trains: live.trains, source: 'live' };
    const { min, dayType } = SD.nowKST();
    return { trains: SD.simulateTrains(line, dayType, min), source: 'sim', error: live && live.error };
  }

  function renderTrains() {
    const line = lineById[state.lineId];
    const { trains, source } = currentTrains();
    const dir = state.viewDir;
    // 운행하는 열차가 없으면 운행 종료/운행 전 안내
    const note = $('svcNote');
    if (!trains.length) {
      const { min, dayType } = SD.nowKST();
      const first = SD.fmt(SD.firstDeparture(line));
      // 실시간은 비었는데 시간표상 운행 시간이면: 정보가 잠시 없는 것
      const inService = source === 'live' && SD.simulateTrains(line, dayType, min).length > 0;
      note.innerHTML = inService
        ? `<b>지금은 실시간 열차 정보가 없어요</b><span>잠시 후 다시 확인해 주세요</span>`
        : min >= SD.firstDeparture(line) + 60
        ? `<b>오늘 운행이 끝났어요</b><span>첫차는 ${first}부터 다녀요</span>`
        : `<b>아직 운행 전이에요</b><span>첫차는 ${first}부터 다녀요</span>`;
      note.hidden = false;
    } else note.hidden = true;

    const seen = new Set();
    lastTrains.clear();
    trains.forEach((t, k) => {
      const key = `${t.seg}:${t.trainNo || k}:${t.dir}`;
      lastTrains.set(key, t);
      if (t.dir !== dir) return; // 다른 방향 열차는 그 방향 탭에서
      const wrap = $('diagram').querySelector(`.track-wrap[data-seg="${t.seg}"]`);
      if (!wrap) return;
      seen.add(key);
      let el = trainEls.get(key);
      if (!el || el.parentNode !== wrap) {
        el = document.createElement('div');
        wrap.appendChild(el);
        trainEls.set(key, el);
      }
      el.className = `train ${t.express ? 'express' : ''} ${t.status === 'arrive' ? 'arrive' : ''} ${t.source === 'sim' ? 'sim' : ''} ${key === state.trainKey ? 'sel' : ''}`;
      el.dataset.key = key;
      const seg = line.segments[t.seg];
      el.style.top = `${shown(seg, t.pos, dir) * ROW + ROW / 2}px`;
      const dest = t.dest.replace(/순환$/, '');
      const sub = t.source === 'live' && t.trainNo ? t.trainNo : '예상';
      const html = `<span class="tlabel"><b>${esc(t.express ? '급 ' + dest : dest)}</b><small>${esc(sub)}</small></span><span class="ticon">${TRAIN_SVG}</span>`;
      if (el.dataset.html !== html) {
        el.innerHTML = html;
        el.dataset.html = html;
      }
      const stName = seg.stations[Math.round(t.pos)];
      el.title = `${t.trainNo && t.source === 'live' ? t.trainNo + '열차 · ' : ''}${t.dest}${/순환$/.test(t.dest) ? '' : '행'} · ${stName} 부근${t.source === 'sim' ? ' (예상)' : ''}`;
    });
    for (const [key, el] of trainEls) {
      if (!seen.has(key)) {
        el.remove();
        trainEls.delete(key);
      }
    }
    renderEta();
    if (state.trainKey) renderTrainPanel();
  }

  /** 선택한 역에 이 방향으로 다음에 도착할 열차: 「6분 광교 > 신사」 */
  function renderEta() {
    document.querySelectorAll('.st-row .eta').forEach((e) => (e.innerHTML = ''));
    if (!state.station) return;
    const line = lineById[state.lineId];
    const dir = state.viewDir;
    document.querySelectorAll(`.st-row.sel[data-st="${CSS.escape(state.station)}"]`).forEach((row) => {
      const seg = line.segments[Number(row.dataset.seg)];
      const at = shown(seg, Number(row.dataset.idx), dir);
      let best = null;
      for (const t of lastTrains.values()) {
        if (t.seg !== seg.index || t.dir !== dir) continue;
        const p = shown(seg, t.pos, dir);
        if (p <= at + 0.01 && (!best || p > best.p)) best = { t, p };
      }
      const box = row.querySelector('.eta');
      const from = seg.stations[dir > 0 ? 0 : seg.stations.length - 1];
      if (!best) {
        box.innerHTML = '<span class="muted">접근 중인 열차 없음</span>';
        return;
      }
      const m = (at - best.p) * seg.op.perStation;
      const when = m < 0.5 ? '곧 도착' : `${Math.round(m)}분`;
      const dest = best.t.dest.replace(/순환$/, '순환');
      box.innerHTML = `<span class="min">${when}</span> ${esc(from)} &gt; ${esc(dest)}${best.t.source === 'sim' ? ' <span class="muted">(예상)</span>' : ''}`;
    });
  }

  const TRAIN_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="3" width="14" height="14" rx="3" fill="none" stroke="currentColor" stroke-width="2"/><path d="M5 10h14" stroke="currentColor" stroke-width="2"/><circle cx="9" cy="13.5" r="1.2" fill="currentColor"/><circle cx="15" cy="13.5" r="1.2" fill="currentColor"/><path d="M8 17l-2 4M16 17l2 4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';

  /** 서울 API 실시간 위치 → 노선도 좌표 */
  function mapLivePositions(line, items) {
    const out = [];
    for (const it of items) {
      const st = norm(it.statnNm);
      const dest = norm(it.statnTnm);
      let best = null;
      for (const seg of line.segments) {
        const names = seg.stations.map(norm);
        const idx = names.indexOf(st);
        if (idx < 0) continue;
        const di = names.lastIndexOf(dest);
        const cand = { seg, idx, di };
        if (!best || (best.di < 0 && di >= 0)) best = cand;
      }
      if (!best) continue;
      const { seg, idx, di } = best;
      const n = seg.stations.length;
      let dir;
      if (seg.loop) dir = String(it.updnLine) === '1' ? 1 : -1; // 1: 외선, 0: 내선
      else if (di >= 0 && di !== idx) dir = di > idx ? 1 : -1;
      else dir = String(it.updnLine) === '1' ? 1 : -1; // 1: 하행, 0: 상행
      const s = String(it.trainSttus);
      let pos = idx;
      let status = 'arrive';
      if (s === '0') { pos = idx - 0.35 * dir; status = 'run'; } // 진입
      else if (s === '3') { pos = idx - 0.7 * dir; status = 'run'; } // 전역 출발
      else if (s === '2') { pos = idx + 0.15 * dir; status = 'run'; } // 출발
      if (seg.loop) {
        if (pos < 0) pos += n - 1;
        if (pos > n - 1) pos -= n - 1;
      }
      pos = Math.max(0, Math.min(n - 1, pos));
      out.push({
        seg: seg.index, pos, dir, status,
        dest: seg.loop && norm(it.statnTnm) === norm(seg.stations[0]) ? SD.destName(seg, dir) : it.statnTnm || '', trainNo: it.trainNo, express: String(it.directAt) === '1' || String(it.directAt) === '7',
        source: 'live',
      });
    }
    return out;
  }

  let liveTimer = null;
  async function refreshLive() {
    clearTimeout(liveTimer);
    const line = lineById[state.lineId];
    if (!state.realtimeAvailable || !line.api) return;
    if (document.visibilityState === 'hidden') {
      liveTimer = setTimeout(refreshLive, 30000);
      return;
    }
    try {
      const j = await apiFetch('/api/position?line=' + encodeURIComponent(line.api));
      if (line.id !== state.lineId) return;
      if (!j.ok) throw new Error(j.error || '실시간 API 오류');
      state.live = { lineId: line.id, at: j.at || Date.now(), trains: mapLivePositions(line, j.items) };
      if (j.usage) state.usage = j.usage;
    } catch (e) {
      if (line.id !== state.lineId) return;
      state.live = { lineId: line.id, at: Date.now(), error: e.message, trains: [] };
    }
    renderTrains();
    // 서버가 하루 호출 한도에 맞춰 실제 API 호출 간격을 조절하므로, 여기서는 30초마다 묻기만 한다
    liveTimer = setTimeout(refreshLive, 30000);
  }

  /* ---------- 역 상세 패널 ---------- */
  function selectStation(name) {
    state.station = name;
    if (name) closeTrain(true);
    document.querySelectorAll('.st-row.sel').forEach((r) => r.classList.remove('sel'));
    if (!name) {
      if (!state.trainKey) document.body.classList.remove('sheet-open', 'sheet-full');
      $('panelBody').hidden = true;
      $('panelEmpty').hidden = false;
      saveHash();
      return;
    }
    document.querySelectorAll(`.st-row[data-st="${CSS.escape(name)}"]`).forEach((r, i) => {
      r.classList.add('sel');
      if (i === 0) scrollToRow(r);
    });
    $('panelBody').hidden = false;
    $('panelEmpty').hidden = true;
    $('stName').textContent = name;
    renderEta();
    renderFavBtn();
    document.body.classList.add('sheet-open');
    $('stLines').innerHTML = linesAtStation(state.city, name)
      .map((l) => `<button style="background:${l.color}" data-line="${l.id}">${esc(l.name)}</button>`)
      .join('');
    state.ttDir = null;
    renderArrival();
    renderTimetable();
    saveHash();
  }

  $('stLines').addEventListener('click', (e) => {
    const b = e.target.closest('[data-line]');
    if (b) selectLine(b.dataset.line, state.station);
  });
  $('panelClose').addEventListener('click', () => selectStation(null));
  document.querySelector('.tabs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-tab]');
    if (!b) return;
    state.tab = b.dataset.tab;
    document.querySelectorAll('.tabs button').forEach((x) => x.classList.toggle('active', x === b));
    $('tab-arrival').hidden = state.tab !== 'arrival';
    $('tab-timetable').hidden = state.tab !== 'timetable';
    if (state.tab === 'timetable') scrollTimetableToNow();
  });

  const isMobile = () => window.matchMedia('(max-width: 860px)').matches;
  function scrollToRow(r) {
    const dg = $('diagram');
    if (!isMobile() && dg.scrollHeight > dg.clientHeight) {
      const top = r.getBoundingClientRect().top - dg.getBoundingClientRect().top + dg.scrollTop;
      dg.scrollTo({ top: top - dg.clientHeight / 2 + ROW / 2, behavior: 'smooth' });
    } else {
      // 모바일: 하단 시트에 가리지 않게 화면 위쪽 1/3 지점으로
      const top = r.getBoundingClientRect().top + window.scrollY;
      window.scrollTo({ top: top - window.innerHeight * 0.25, behavior: 'smooth' });
    }
  }

  /* 모바일 하단 시트: 손잡이 탭 = 크게/작게, 아래로 끌기 = 닫기 */
  $('sheetHandle').addEventListener('click', () => document.body.classList.toggle('sheet-full'));
  (function sheetDrag() {
    const panel = $('panel');
    let y0 = null;
    let dy = 0;
    panel.addEventListener('touchstart', (e) => {
      if (!isMobile() || !e.target.closest('.sheet-handle, .panel-head')) return;
      y0 = e.touches[0].clientY;
      dy = 0;
    }, { passive: true });
    panel.addEventListener('touchmove', (e) => {
      if (y0 === null) return;
      dy = e.touches[0].clientY - y0;
      panel.style.transform = dy > 0 ? `translateY(${dy}px)` : '';
    }, { passive: true });
    panel.addEventListener('touchend', () => {
      if (y0 === null) return;
      panel.style.transform = '';
      if (dy > 120) {
        if (document.body.classList.contains('sheet-full')) document.body.classList.remove('sheet-full');
        else selectStation(null);
      } else if (dy < -60) document.body.classList.add('sheet-full');
      y0 = null;
    });
  })();

  /* 즐겨찾기 (기기에 저장) */
  const FAV_KEY = 'subway-fighter:favs';
  const loadFavs = () => {
    try {
      return JSON.parse(localStorage.getItem(FAV_KEY)) || [];
    } catch {
      return [];
    }
  };
  let favs = loadFavs(); // [{ lineId, st }]
  const isFav = () => favs.some((f) => f.st === state.station && lineById[f.lineId] && lineById[f.lineId].city === state.city);
  function renderFavBtn() {
    const on = isFav();
    $('favBtn').textContent = on ? '★' : '☆';
    $('favBtn').classList.toggle('on', on);
  }
  function renderFavs() {
    const el = $('favs');
    el.hidden = !favs.length;
    el.innerHTML = favs
      .filter((f) => lineById[f.lineId])
      .map((f) => {
        const l = lineById[f.lineId];
        return `<button class="chip fav" data-line="${l.id}" data-st="${esc(f.st)}"><span style="color:${l.color}">★</span> ${esc(f.st)}</button>`;
      })
      .join('');
  }
  $('favBtn').addEventListener('click', () => {
    if (isFav()) favs = favs.filter((f) => !(f.st === state.station && lineById[f.lineId].city === state.city));
    else favs.push({ lineId: state.lineId, st: state.station });
    localStorage.setItem(FAV_KEY, JSON.stringify(favs));
    renderFavBtn();
    renderFavs();
  });
  $('favs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-st]');
    if (b) selectLine(b.dataset.line, b.dataset.st);
  });

  /* 홈 화면에 설치 (Android/Chrome) */
  let installEvt = null;
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    installEvt = e;
    $('installBtn').hidden = false;
  });
  $('installBtn').addEventListener('click', async () => {
    if (!installEvt) return;
    installEvt.prompt();
    await installEvt.userChoice;
    installEvt = null;
    $('installBtn').hidden = true;
  });

  /* 오프라인 표시 */
  const updateOnline = () => ($('offline').hidden = navigator.onLine);
  window.addEventListener('online', () => {
    updateOnline();
    refreshLive();
  });
  window.addEventListener('offline', updateOnline);

  /* 화면이 다시 보일 때 즉시 갱신 (모바일 백그라운드 복귀) */
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    refreshLive();
    if (state.station) {
      renderArrival();
      renderTimetable();
    }
  });

  /* 실시간 도착 */
  let arrivalCache = null; // { station, at, items, error }
  async function fetchArrival(name) {
    if (!state.realtimeAvailable || state.city !== 'capital') return;
    const lines = linesAtStation(state.city, name).filter((l) => l.subwayId);
    if (!lines.length) return;
    try {
      const j = await apiFetch('/api/arrival?station=' + encodeURIComponent(apiStationName(name)));
      if (!j.ok) throw new Error(j.error || '실시간 API 오류');
      arrivalCache = { station: name, fetchedAt: Date.now(), at: j.at || Date.now(), items: j.items };
    } catch (e) {
      arrivalCache = { station: name, fetchedAt: Date.now(), at: Date.now(), items: [], error: e.message };
    }
    if (state.station === name) renderArrival(true);
  }

  function renderArrival(fromFetch) {
    const name = state.station;
    if (!name) return;
    const box = $('tab-arrival');
    const lines = linesAtStation(state.city, name);
    const fresh = arrivalCache && arrivalCache.station === name && Date.now() - arrivalCache.fetchedAt < 30000;
    if (!fromFetch && !fresh) fetchArrival(name);

    const { min, dayType } = SD.nowKST();
    let html = '';
    if (fresh && !arrivalCache.error) {
      // 노선 → 방면별로 묶기
      const groups = new Map();
      for (const it of arrivalCache.items) {
        const l = lineBySubwayId[it.subwayId];
        const key = it.subwayId + '|' + it.updnLine + '|' + (it.trainLineNm || '').split('-').pop().trim();
        if (!groups.has(key)) groups.set(key, { line: l, it, list: [] });
        groups.get(key).list.push(it);
      }
      const ordered = [...groups.values()].sort((a, b) => (a.line && a.line.id === state.lineId ? -1 : 0) - (b.line && b.line.id === state.lineId ? -1 : 0));
      if (!ordered.length) html += `<p class="note">현재 도착 예정 열차 정보가 없습니다. (운행 종료 시간일 수 있어요)</p>`;
      for (const g of ordered) {
        const color = g.line ? g.line.color : '#666';
        const lname = g.line ? g.line.name : g.it.subwayId;
        const dirName = (g.it.trainLineNm || '').split('-').pop().trim();
        html += `<div class="arr-group" style="border-left:4px solid ${color}">
          <h4>${esc(lname)} <small>${esc(g.it.updnLine || '')} · ${esc(dirName)}</small></h4>
          ${g.list
            .slice(0, 3)
            .map((it) => {
              // 데이터를 받은 뒤 흐른 시간만큼 빼서 표시
              const raw = Number(it.barvlDt) || 0;
              const sec = raw > 0 ? Math.max(0, raw - Math.round((Date.now() - arrivalCache.at) / 1000)) : 0;
              const when = sec > 0 ? `${Math.floor(sec / 60)}분 ${sec % 60}초` : raw > 0 ? '곧 도착' : it.arvlMsg2 || '';
              const dest = (it.trainLineNm || '').split('-')[0].trim();
              const exp = it.btrainSttus && it.btrainSttus !== '일반' ? ` · ${esc(it.btrainSttus)}` : '';
              return `<div class="arr-item"><div>${esc(dest)}${exp}<div class="sub">${esc(it.arvlMsg3 || '')} ${sec > 0 ? '· ' + esc(it.arvlMsg2 || '') : ''}</div></div><div class="when">${esc(when)}</div></div>`;
            })
            .join('')}</div>`;
      }
      const ageSec = Math.round((Date.now() - arrivalCache.at) / 1000);
      html += `<p class="note">실시간 정보 · 서울 열린데이터광장 · ${new Date(arrivalCache.at).toLocaleTimeString('ko-KR', { timeZone: 'Asia/Seoul' })} 기준${ageSec >= 45 ? ` (${Math.round(ageSec / 60)}분 전 데이터 — 하루 호출 한도 절약 중)` : ''}</p>`;
    } else {
      if (fresh && arrivalCache.error) html += `<p class="note err">실시간 도착 정보를 불러오지 못했어요: ${esc(arrivalCache.error)}</p>`;
      let usedOfficial = false;
      for (const l of lines) {
        const off = getOfficial(l, name, dayType);
        if (off && off.status === 'ok') {
          usedOfficial = true;
          for (const d of off.data.dirs) {
            const next = d.trains.map((x) => ({ ...x, v: SD.parseHM(x.t) })).filter((x) => x.v >= min - 0.3).slice(0, 3);
            html += `<div class="arr-group" style="border-left:4px solid ${l.color}">
              <h4>${esc(l.name)} <small>${esc(tagName(l, d.tag))} · ${esc(topDests(d.trains).join('·'))} 방면 · 공식 시간표</small></h4>
              ${
                next.length
                  ? next.map((x) => arrItem(`${x.dest}행${x.express ? ' (급행)' : ''}`, x.v, min)).join('')
                  : '<div class="arr-item"><div class="sub">오늘 운행이 종료되었습니다.</div></div>'
              }</div>`;
          }
          continue;
        }
        l.segments.forEach((seg) => {
          const idx = seg.stations.indexOf(name);
          if (idx < 0) return;
          SD.simulateArrivals(l, seg.index, idx, dayType, min, 3).forEach((a) => {
            if (!a.times.length && (a.dir > 0 ? idx === seg.stations.length - 1 : idx === 0)) return;
            html += `<div class="arr-group" style="border-left:4px solid ${l.color}">
              <h4>${esc(l.name)} <small>${esc(a.dest)} 방면${l.segments.length > 1 ? ' · ' + esc(seg.name) : ''} · 예상</small></h4>
              ${
                a.times.length
                  ? a.times.map((t) => arrItem(a.dest + (/순환$/.test(a.dest) ? '' : '행'), t, min)).join('')
                  : '<div class="arr-item"><div class="sub">오늘 운행이 종료되었습니다.</div></div>'
              }</div>`;
          });
        });
      }
      const why = state.city !== 'capital'
        ? '이 지역은 공개 실시간 API가 없어'
        : state.realtimeAvailable ? '실시간 정보를 받지 못해' : '실시간 API 키가 설정되지 않아';
      html += `<p class="note">${why} ${usedOfficial ? '<b>공식 시간표</b> 또는 ' : ''}평균 배차 간격으로 계산한 <b>예상</b> 도착을 보여줍니다.</p>`;
    }
    box.innerHTML = html;
  }

  function arrItem(title, t, min) {
    const d = Math.max(0, t - min);
    const when = d < 0.75 ? '곧 도착' : d >= 60 ? `${Math.floor(d / 60)}시간 ${Math.round(d % 60)}분 후` : `${Math.round(d)}분 후`;
    return `<div class="arr-item"><div>${esc(title)}<div class="sub">${SD.fmt(t)} 출발</div></div><div class="when">${when}</div></div>`;
  }

  /* ---------- 공식 시간표 (서울 열린데이터광장) ---------- */
  const official = new Map(); // `${lineId}|${station}|${day}` → { status: loading|ok|none|error, data, error }
  function getOfficial(line, station, day) {
    if (!state.timetableAvailable || line.city !== 'capital') return null;
    const k = `${line.id}|${station}|${day}`;
    let e = official.get(k);
    if (!e) {
      e = { status: 'loading' };
      official.set(k, e);
      apiFetch(`/api/timetable?line=${encodeURIComponent(line.id)}&station=${encodeURIComponent(station)}&day=${day}`)
        .then((j) => {
          if (!j.ok) throw new Error(j.error || '공식 시간표 오류');
          e.data = j;
          e.status = j.available ? 'ok' : 'none';
          e.reason = j.reason;
        })
        .catch((err) => {
          e.status = 'error';
          e.error = err.message;
          setTimeout(() => official.delete(k), 60000); // 1분 뒤 재시도 허용
        })
        .finally(() => {
          if (state.station === station) {
            renderTimetable();
            renderArrival(true);
          }
          if (state.view === 'route') renderRoute();
        });
    }
    return e;
  }
  function tagName(line, tag) {
    const loop = line.segments.some((s) => s.loop);
    if (tag === '1') return loop ? '내선순환' : '상행';
    return loop ? '외선순환' : '하행';
  }
  function topDests(trains, n) {
    const cnt = new Map();
    trains.forEach((x) => cnt.set(x.dest, (cnt.get(x.dest) || 0) + 1));
    return [...cnt.entries()].sort((a, b) => b[1] - a[1]).slice(0, n || 3).map((x) => x[0]);
  }

  /* 시간표 */
  function ttDirections(day) {
    const name = state.station;
    const out = [];
    for (const l of linesAtStation(state.city, name)) {
      const off = getOfficial(l, name, day);
      if (off && off.status === 'ok') {
        for (const d of off.data.dirs) {
          out.push({
            key: `${l.id}|o|${d.tag}`, line: l, official: d,
            label: `${l.name} · ${tagName(l, d.tag)} (${topDests(d.trains).join('·')} 방면) · 공식`,
          });
        }
        continue;
      }
      l.segments.forEach((seg) => {
        const idx = seg.stations.indexOf(name);
        if (idx < 0) return;
        for (const dir of [1, -1]) {
          const remaining = dir > 0 ? seg.stations.length - 1 - idx : idx;
          if (remaining <= 0) continue;
          const dest = SD.destName(seg, dir);
          const next = seg.stations[idx + dir];
          out.push({
            key: `${l.id}|${seg.index}|${dir}`, line: l, seg, idx, dir, off,
            label: `${l.name} · ${dest} 방면 (다음 ${next})${l.segments.length > 1 ? ' — ' + seg.name : ''} · 예상`,
          });
        }
      });
    }
    // 현재 노선 우선
    out.sort((a, b) => (a.line.id === state.lineId ? 0 : 1) - (b.line.id === state.lineId ? 0 : 1));
    return out;
  }

  function renderTimetable() {
    if (!state.station) return;
    const now = SD.nowKST();
    const day = state.ttDay || now.dayType;
    const dirs = ttDirections(day);
    if (!state.ttDir || !dirs.some((d) => d.key === state.ttDir)) {
      // 공식 시간표가 도착하며 선택지가 바뀌면 같은 노선의 첫 선택지로
      const prevLine = state.ttDir && state.ttDir.split('|')[0];
      const same = dirs.find((d) => d.line.id === prevLine);
      state.ttDir = (same || dirs[0] || {}).key;
    }
    $('ttDir').innerHTML = dirs.map((d) => `<option value="${d.key}" ${d.key === state.ttDir ? 'selected' : ''}>${esc(d.label)}</option>`).join('');
    $('ttDay').innerHTML = Object.entries(SD.DAY_TYPES)
      .map(([k, v]) => `<button data-day="${k}" class="${k === day ? 'active' : ''}">${v}</button>`)
      .join('');
    const d = dirs.find((x) => x.key === state.ttDir);
    if (!d) {
      $('ttBody').innerHTML = '<p class="note">시간표가 없습니다.</p>';
      return;
    }
    let entries, source;
    if (d.official) {
      entries = d.official.trains.map((x) => ({ v: SD.parseHM(x.t), dest: x.dest, express: x.express, title: `${x.trainNo} ${x.origin}→${x.dest}` }));
      source = '<span class="src official">서울시 공식 시간표</span>';
    } else {
      const dest = SD.destName(d.seg, d.dir);
      entries = SD.stationTimes(d.line, d.seg, d.idx, day, d.dir).map((v) => ({ v, dest }));
      const st = d.off ? d.off.status : null;
      const extra =
        st === 'loading' ? ' · 공식 시간표 불러오는 중…'
        : st === 'error' ? ` · 공식 시간표 오류: ${esc(d.off.error)}`
        : st === 'none' ? ` · ${esc(d.off.reason || '공식 시간표 없음')}`
        : '';
      source = `<span class="src">예상 시간표</span><span class="note">${extra}</span>`;
    }
    const mainDest = topDests(entries, 1)[0];
    const isToday = day === now.dayType;
    const next = isToday ? entries.find((e) => e.v >= now.min - 0.3) : undefined;
    const byHour = new Map();
    for (const e of entries) {
      const h = Math.floor(Math.round(e.v) / 60);
      if (!byHour.has(h)) byHour.set(h, []);
      byHour.get(h).push(e);
    }
    const curH = Math.floor(now.min / 60);
    let rows = '';
    for (const [h, list] of byHour) {
      rows += `<tr class="${isToday && h === curH ? 'now' : ''}" data-h="${h}"><td class="h">${String(h % 24).padStart(2, '0')}</td><td class="m">${list
        .map((e) => {
          const cls = [e === next ? 'next' : isToday && e.v < now.min - 0.3 ? 'past' : '', e.express ? 'ex' : ''].join(' ');
          const sub = e.dest !== mainDest ? `<small>${esc(e.dest.slice(0, 3))}</small>` : '';
          return `<span class="${cls}" title="${esc(e.title || e.dest + '행')}">${String(Math.round(e.v) % 60).padStart(2, '0')}${sub}</span>`;
        })
        .join('')}</td></tr>`;
    }
    $('ttBody').innerHTML = `
      <div class="tt-src">${source}</div>
      <p class="note">첫차 <b>${entries.length ? SD.fmt(entries[0].v) : '-'}</b> · 막차 <b>${entries.length ? SD.fmt(entries[entries.length - 1].v) : '-'}</b> · 총 ${entries.length}회 · 기본 행선지 <b>${esc(mainDest || '-')}</b>${entries.some((e) => e.dest !== mainDest) ? ' (작은 글씨 = 다른 행선지)' : ''}${entries.some((e) => e.express) ? ' · <span class="exl">빨간색 = 급행</span>' : ''}</p>
      <table class="tt-table">${rows}</table>
      ${d.official ? '<p class="note">출처: 서울 열린데이터광장 「서울시 역코드로 지하철역별 열차 시간표 정보 검색」. 임시 시간표·공휴일 특별 운행은 다를 수 있습니다.</p>'
        : '<p class="note">※ 운영기관 공식 시간표가 아닌, 평균 배차 간격으로 산출한 예상 시간표입니다. 급행·구간 운행은 반영되지 않습니다.</p>'}`;
    if (state.tab === 'timetable') scrollTimetableToNow();
  }

  function scrollTimetableToNow() {
    const row = $('ttBody').querySelector('tr.now');
    const panel = $('panel');
    if (row) panel.scrollTop += row.getBoundingClientRect().top - panel.getBoundingClientRect().top - panel.clientHeight / 2;
  }

  $('ttDir').addEventListener('change', (e) => {
    state.ttDir = e.target.value;
    renderTimetable();
  });
  $('ttDay').addEventListener('click', (e) => {
    const b = e.target.closest('[data-day]');
    if (!b) return;
    state.ttDay = b.dataset.day;
    renderTimetable();
  });

  /* ---------- 역 검색 ---------- */
  const index = [];
  for (const c of CITIES) {
    const seen = new Map();
    for (const l of c.lines)
      for (const s of l.segments)
        for (const st of s.stations) {
          if (!seen.has(st)) seen.set(st, { city: c, name: st, lines: [] });
          const e = seen.get(st);
          if (!e.lines.includes(l)) e.lines.push(l);
        }
    index.push(...seen.values());
  }
  $('search').addEventListener('input', (e) => {
    const q = norm(e.target.value);
    const ul = $('searchResults');
    if (!q) {
      ul.hidden = true;
      return;
    }
    const res = index.filter((x) => norm(x.name).includes(q)).sort((a, b) => (norm(a.name).startsWith(q) ? 0 : 1) - (norm(b.name).startsWith(q) ? 0 : 1)).slice(0, 30);
    ul.innerHTML = res.length
      ? res
          .map(
            (x, i) => `<li data-i="${index.indexOf(x)}"><b>${esc(x.name)}</b><span class="xf">${x.lines.map(lineBadge).join('')}</span>
              <small style="color:var(--muted);margin-left:auto">${esc(x.city.name)}</small></li>`
          )
          .join('')
      : '<li style="cursor:default;color:var(--muted)">검색 결과가 없습니다</li>';
    ul.hidden = false;
  });
  $('searchResults').addEventListener('click', (e) => {
    const li = e.target.closest('[data-i]');
    if (!li) return;
    const x = index[Number(li.dataset.i)];
    $('search').value = '';
    $('searchResults').hidden = true;
    const line = x.lines.find((l) => l.id === state.lineId) || x.lines[0];
    selectLine(line.id, x.name);
  });
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.search')) $('searchResults').hidden = true;
  });


  /* ---------- 열차 선택 · 칸별 혼잡도 ---------- */
  let congCache = new Map(); // `${line}:${trainNo}` → { at, data }
  let lastTrainSnap = null; // 선택한 열차가 노선도에서 사라져도 마지막 정보 유지

  function selectTrain(key) {
    if (!key) return;
    state.trainKey = key;
    state.station = null;
    document.querySelectorAll('.st-row.sel').forEach((r) => r.classList.remove('sel'));
    $('panelBody').hidden = true;
    $('panelEmpty').hidden = true;
    $('trainBody').hidden = false;
    document.body.classList.add('sheet-open');
    document.querySelectorAll('.train.sel').forEach((x) => x.classList.remove('sel'));
    const el = trainEls.get(key);
    if (el) el.classList.add('sel');
    lastTrainSnap = null;
    renderTrainPanel();
    saveHash();
  }

  function closeTrain(keepSheet) {
    if (!state.trainKey) return;
    state.trainKey = null;
    lastTrainSnap = null;
    $('trainBody').hidden = true;
    document.querySelectorAll('.train.sel').forEach((x) => x.classList.remove('sel'));
    if (!keepSheet) {
      $('panelEmpty').hidden = false;
      document.body.classList.remove('sheet-open', 'sheet-full');
    }
  }
  $('trainClose').addEventListener('click', () => closeTrain(false));
  $('trainHandle').addEventListener('click', () => document.body.classList.toggle('sheet-full'));

  /** 실시간 혼잡도는 SK API 가 지원하는 서울 1~9호선 실시간 열차만 조회 */
  function skLineNum(line) {
    const m = /^s(\d)$/.exec(line.id);
    return m ? m[1] : null;
  }

  async function fetchCongestion(line, t) {
    const k = `${skLineNum(line)}:${t.trainNo}`;
    const hit = congCache.get(k);
    if (hit && (hit.loading || Date.now() - hit.at < 60000)) return;
    congCache.set(k, { loading: true, at: Date.now() });
    let data;
    try {
      data = await apiFetch(`/api/congestion?line=${skLineNum(line)}&train=${encodeURIComponent(t.trainNo)}`);
    } catch (e) {
      data = { ok: false, error: e.message };
    }
    congCache.set(k, { at: Date.now(), data });
    if (state.trainKey) renderTrainPanel();
  }

  /* SK 통계 칸 혼잡도 */
  const STAT_LINES = new Set(['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8', 's9', 'sbd']);
  const statCache = new Map(); // key → { status, data, error }

  /** 열차가 들어가는(또는 서 있는) 역과 그 직전 역, 지금 요일·시각 */
  function statQuery(line, t) {
    const seg = line.segments[t.seg];
    const n = seg.stations.length;
    let i = t.status === 'arrive' || Math.abs(t.pos - Math.round(t.pos)) < 0.05 ? Math.round(t.pos) : t.dir > 0 ? Math.ceil(t.pos) : Math.floor(t.pos);
    let p = i - t.dir;
    if (seg.loop) {
      if (p < 0) p = n - 2;
      if (p > n - 1) p = 1;
    }
    if (p < 0 || p > n - 1) p = i + t.dir; // 기점: 반대쪽 이웃으로 방향만 맞춤
    const d = new Date(Date.now() + 9 * 3600 * 1000);
    const hh = d.getUTCHours();
    if (hh < 5) return null; // 통계는 05~23시
    return {
      line: line.id,
      station: seg.stations[i],
      prev: seg.stations[p],
      express: Boolean(t.express),
      dest: t.dest,
      dow: ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'][d.getUTCDay()],
      hh: String(hh).padStart(2, '0'),
      mm: String(Math.floor(d.getUTCMinutes() / 10) * 10).padStart(2, '0'),
    };
  }
  /**
   * SK 무료 플랜(월 10회)을 아끼려고: 먼저 서버에 저장된 통계만 묻고(호출 없음),
   * 없으면 사용자가 「SK 통계 불러오기」를 눌렀을 때만 실제로 호출한다.
   */
  function statKey(q) {
    return `${q.line}|${q.station}|${q.dow}|${q.hh}`;
  }
  function getStat(q, spend) {
    const k = statKey(q);
    let e = statCache.get(k);
    if (e && !(spend && e.status === 'notCached')) return e;
    e = { status: 'loading' };
    statCache.set(k, e);
    apiFetch(`/api/congestion/stat?line=${q.line}&station=${encodeURIComponent(q.station)}&dow=${q.dow}&hh=${q.hh}${spend ? '' : '&cachedOnly=1'}`)
      .then((j) => {
        if (j.usage) state.skUsage = j.usage;
        if (j.ok) Object.assign(e, { status: 'ok', data: j });
        else if (j.notCached) Object.assign(e, { status: 'notCached' });
        else if (j.quota) Object.assign(e, { status: 'quota', error: j.error });
        else throw new Error(j.error || 'SK 통계 혼잡도 오류');
      })
      .catch((err) => {
        Object.assign(e, { status: 'error', error: err.message });
        setTimeout(() => statCache.delete(k), 5 * 60000);
      })
      .finally(() => state.trainKey && renderTrainPanel());
    return e;
  }
  $('trainCong').addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-spend]');
    if (!b) return;
    const q = JSON.parse(b.dataset.spend);
    getStat(q, true);
    renderTrainPanel();
  });

  /**
   * 직전 역(진입 방향)·급행 여부가 맞는 통계 중, 열차 행선지가 같은 것을 우선하고
   * 여러 개면 지금 10분대의 칸별 값을 평균한다.
   */
  function pickStat(data, q) {
    const list = (data.stat || []).filter((x) => x.data && x.data.length);
    const prev = norm(q.prev);
    let cand = list.filter((x) => x.prev === prev && x.express === q.express);
    if (!cand.length) cand = list.filter((x) => x.prev === prev);
    const guess = !cand.length;
    if (guess) cand = list.filter((x) => x.express === q.express);
    if (!cand.length) cand = list;
    const dest = norm(q.dest);
    const same = cand.filter((x) => x.end === dest);
    if (same.length) cand = same;

    const rows = cand
      .map((x) => x.data.find((d) => d.mm === q.mm) || x.data.reduce((a, b) => (Math.abs(+b.mm - +q.mm) < Math.abs(+a.mm - +q.mm) ? b : a)))
      .filter((r) => r && r.cars.length);
    if (!rows.length) return null;
    const n = Math.max(...rows.map((r) => r.cars.length));
    const cars = Array.from({ length: n }, (_, i) => {
      const vals = rows.map((r) => r.cars[i]).filter((v) => Number.isFinite(v));
      return Math.round(vals.reduce((a, b) => a + b, 0) / vals.length);
    });
    return { cars, mm: rows[0].mm, guess, samples: rows.length };
  }

  function trainLocation(line, t) {
    const seg = line.segments[t.seg];
    const i = Math.round(t.pos);
    if (Math.abs(t.pos - i) < 0.05) return `${seg.stations[i]}역 ${t.status === 'arrive' ? '도착·정차 중' : '부근'}`;
    const a = seg.stations[t.dir > 0 ? Math.floor(t.pos) : Math.ceil(t.pos)];
    const b = seg.stations[t.dir > 0 ? Math.ceil(t.pos) : Math.floor(t.pos)];
    return `${a} → ${b} 이동 중`;
  }

  function renderTrainPanel() {
    const line = lineById[state.lineId];
    let t = lastTrains.get(state.trainKey);
    if (t) lastTrainSnap = t;
    else t = lastTrainSnap;
    if (!t) return;
    const gone = !lastTrains.has(state.trainKey);
    const dest = /순환$/.test(t.dest) ? t.dest : `${t.dest}행`;
    $('trainTitle').innerHTML = `<span class="lchip" style="background:${line.color}">${esc(line.name)}</span> ${esc(dest)}`;
    $('trainMeta').innerHTML = [
      t.trainNo && t.source === 'live' ? `열차번호 <b>${esc(t.trainNo)}</b>` : '',
      `현재 위치 <b>${esc(trainLocation(line, t))}</b>${gone ? ' (운행 종료/정보 없음)' : ''}`,
      t.express ? '<b class="exl">급행</b>' : '',
      t.source === 'live' ? '실시간 위치' : '예상 위치(시간표 기반)',
    ]
      .filter(Boolean)
      .map((x) => `<div>${x}</div>`)
      .join('');

    // 혼잡도: 실시간(SK) → 없으면 추정
    const { min, dayType } = SD.nowKST();
    let cars = null;
    let source = '';
    let note = '';
    const canLive = state.congestionAvailable && state.skUsage && state.skUsage.realtime && t.source === 'live' && skLineNum(line) && t.trainNo;
    let liveNote = '';
    let statButton = '';
    if (canLive) {
      const hit = congCache.get(`${skLineNum(line)}:${t.trainNo}`);
      if (!hit || (!hit.loading && Date.now() - hit.at >= 60000)) fetchCongestion(line, t);
      if (hit && hit.data && hit.data.ok && hit.data.cars.length) {
        cars = hit.data.cars;
        source = 'live';
        note = `SK 실시간 칸 혼잡도 · ${new Date(hit.data.at || hit.at).toLocaleTimeString('ko-KR', { timeZone: 'Asia/Seoul' })} 기준`;
      } else if (hit && hit.loading) {
        $('trainCong').innerHTML = '<p class="note">혼잡도를 불러오는 중…</p>';
        return;
      } else if (hit && hit.data) {
        const d = hit.data;
        liveNote = String(d.code) === '-101' || /invalid train/i.test(d.error || '')
          ? 'SK 실시간 칸 혼잡도에 이 열차 정보가 없어'
          : `SK 실시간 칸 혼잡도를 받지 못해${d.error ? ` (${esc(d.error)})` : ''}`;
      }
    }

    // 실시간이 없으면 SK 통계 칸 혼잡도 (이 열차가 들어가는 역·방향, 지금 요일·10분대)
    if (!cars && state.congestionAvailable && STAT_LINES.has(line.id)) {
      const q = statQuery(line, t);
      if (q) {
        const e = getStat(q);
        if (e.status === 'loading') {
          $('trainCong').innerHTML = '<p class="note">혼잡도를 불러오는 중…</p>';
          return;
        }
        if (e.status === 'ok') {
          const pick = pickStat(e.data, q);
          if (pick) {
            cars = pick.cars;
            source = 'stat';
            note = `${liveNote ? liveNote + ' ' : ''}<b>SK 통계 칸 혼잡도</b>를 보여줍니다: ${esc(q.station)}역에 ${esc(q.prev)} 방향에서 들어오는 열차의 ${
              { MON: '월', TUE: '화', WED: '수', THU: '목', FRI: '금', SAT: '토', SUN: '일' }[q.dow]
            }요일 ${q.hh}:${pick.mm} 평균${pick.samples > 1 ? `(운행 계통 ${pick.samples}개 평균)` : ''}${pick.guess ? ' (방향 추정)' : ''}${e.data.period ? ` · 집계 ${e.data.period.replace(/(\d{4})(\d{2})(\d{2})/g, '$1.$2.$3')}` : ''}.`;
          }
        } else if (e.status === 'notCached') {
          const left = state.skUsage ? state.skUsage.left : null;
          statButton = left === 0
            ? `<p class="note">SK 혼잡도 API 이번 달 사용량을 모두 써서 통계를 새로 불러올 수 없어요.</p>`
            : `<button class="spend-btn" data-spend='${esc(JSON.stringify(q))}'>SK 통계로 보기 (${esc(q.station)}역 ${q.hh}시대${left !== null ? ` · 이번 달 남은 횟수 ${left}회` : ''})</button>`;
        } else if (e.status === 'quota') {
          liveNote = `${liveNote ? liveNote + ', ' : ''}SK 혼잡도 API 이번 달 사용량을 모두 써서`;
        } else if (e.status === 'error') {
          liveNote = `${liveNote ? liveNote + ', ' : ''}SK 통계 혼잡도를 받지 못해 (${esc(e.error)})`;
        }
      }
    }

    if (!cars) {
      if (liveNote) note = liveNote + ' ';
      else if (!state.congestionAvailable) note = 'SK 혼잡도 API 키가 설정되지 않아 ';
      else if (!STAT_LINES.has(line.id)) note = '이 노선은 SK 칸 혼잡도 제공 대상(수도권 1~9호선·신분당선)이 아니어서 ';
      else note = '이 시간대(05~23시 외)에는 통계가 없어 ';
      cars = Congestion.estimate(line, t, min, dayType);
      source = 'est';
      note += '시간대·노선별 일반적인 패턴으로 계산한 <b>추정치</b>를 보여줍니다. 실제와 다를 수 있어요.';
      if (statButton) note = (liveNote ? liveNote + ' ' : '') + '아직 불러온 SK 통계가 없어 <b>추정치</b>를 보여줍니다. 한 번 불러온 역·요일·시간대 통계는 30일간 저장돼 다시 쓰여요.';
    }
    renderCars(cars, source, note, statButton);
  }

  function renderCars(cars, source, note, extra) {
    const min = Math.min(...cars);
    const best = cars.map((v, i) => (v === min ? i + 1 : null)).filter(Boolean);
    const blocks = cars
      .map((v, i) => {
        const lv = Congestion.level(v);
        const h = Math.max(6, Math.min(100, (v / 180) * 100));
        return `<div class="car" title="${i + 1}번 칸 ${v}% (${lv.label})">
          <div class="car-box"><div class="car-fill" style="height:${h}%;background:${lv.color}"></div><span>${v}%</span></div>
          <div class="car-no">${i + 1}</div><div class="car-lv" style="color:${lv.color}">${lv.label}</div></div>`;
      })
      .join('');
    const avg = Math.round(cars.reduce((a, b) => a + b, 0) / cars.length);
    const lvAvg = Congestion.level(avg);
    $('trainCong').innerHTML = `
      <div class="cong-sum"><span class="src ${source === 'live' ? 'official' : source === 'stat' ? 'stat' : ''}">${source === 'live' ? '실시간' : source === 'stat' ? '통계' : '추정'}</span>
        열차 평균 <b style="color:${lvAvg.color}">${avg}% ${lvAvg.label}</b> · 가장 여유로운 칸 <b>${best.join(', ')}번</b></div>
      <div class="cars">${blocks}</div>
      <div class="cong-legend">${Congestion.LEVELS.map((l, i) => `<span><i style="background:${l.color}"></i>${l.label} ${i === 3 ? `${Congestion.LEVELS[2].max + 1}%~` : `~${l.max}%`}</span>`).join('')}</div>
      <p class="note">${note}</p>${extra || ''}
      <p class="note">혼잡도 % = 정원 대비 탑승률(100% ≈ 정원만큼 탑승, 출근 시간엔 150%를 넘기도 함). 칸 번호 순서는 제공 데이터 기준입니다.</p>`;
  }

  /* ---------- 길찾기 ---------- */
  /** 길찾기 화면 열기 */
  function openRoute() {
    setViewMode('route');
    window.scrollTo({ top: 0, behavior: 'smooth' });
    renderRoute();
    if (!state.route.from) setTimeout(() => $('routeFrom').focus(), 50);
  }
  $('routeBack').addEventListener('click', () => openMap(routeCity() ? routeCity().id : state.city));
  $('routeReset').addEventListener('click', () => {
    clearRoute();
    $('routeFrom').focus();
  });
  function clearRoute() {
    state.route.from = state.route.to = null;
    state.route.vias = [];
    $('routeFrom').value = $('routeTo').value = $('routeVia').value = '';
    renderVias();
    renderRoute();
  }
  // 입력칸 ✕: 그 칸만 지우기
  document.querySelector('.route-inputs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-clear]');
    if (!b) return;
    const which = b.dataset.clear;
    if (which === 'via') $('routeVia').value = '';
    else setRouteStation(which, null, true);
    $(RF[which][1]).hidden = true;
    updateClearButtons();
    $(RF[which][0]).focus();
  });
  function updateClearButtons() {
    for (const which of ['from', 'via', 'to']) {
      const b = document.querySelector(`[data-clear="${which}"]`);
      if (b) b.hidden = !$(RF[which][0]).value;
    }
  }

  const RF = { from: ['routeFrom', 'routeFromList'], to: ['routeTo', 'routeToList'], via: ['routeVia', 'routeViaList'] };
  function routeCity() {
    const r = state.route;
    return (r.from || r.to || r.vias[0] || {}).city || null;
  }
  function routeSuggest(which) {
    const input = $(RF[which][0]);
    const ul = $(RF[which][1]);
    const q = norm(input.value);
    if (!q) {
      ul.hidden = true;
      return;
    }
    const rc = routeCity();
    const res = index
      .filter((x) => norm(x.name).includes(q) && (!rc || x.city.id === rc.id))
      .sort((a, b) => (a.city.id === state.city ? 0 : 1) - (b.city.id === state.city ? 0 : 1) || (norm(a.name).startsWith(q) ? 0 : 1) - (norm(b.name).startsWith(q) ? 0 : 1))
      .slice(0, 12);
    ul.innerHTML = res.length
      ? res
          .map(
            (x) => `<li data-i="${index.indexOf(x)}"><b>${esc(x.name)}</b><span class="xf">${x.lines.map(lineBadge).join('')}</span>
              <small style="color:var(--muted);margin-left:auto">${esc(x.city.name)}</small></li>`
          )
          .join('')
      : '<li style="cursor:default;color:var(--muted)">검색 결과가 없습니다</li>';
    ul.hidden = false;
  }
  function setRouteStation(which, entry, quiet) {
    const r = state.route;
    // 다른 도시 역을 고르면 경로를 새로 시작
    const rc = routeCity();
    if (entry && rc && rc.id !== entry.city.id) {
      r.from = r.to = null;
      r.vias = [];
      $('routeFrom').value = $('routeTo').value = '';
    }
    if (which === 'via') {
      if (entry && r.vias.length < 3 && !r.vias.some((v) => v.name === entry.name)) r.vias.push(entry);
      $('routeVia').value = '';
    } else {
      r[which] = entry;
      $(RF[which][0]).value = entry ? entry.name : '';
    }
    $(RF[which][1]).hidden = true;
    renderVias();
    if (!quiet && which === 'from' && entry && !r.to) $('routeTo').focus();
    renderRoute();
  }
  function renderVias() {
    $('routeVias').innerHTML = state.route.vias
      .map((v, i) => `<span class="via-chip">경유 ${i + 1} · ${esc(v.name)} <button data-rm="${i}" aria-label="${esc(v.name)} 경유 빼기">✕</button></span>`)
      .join('');
  }
  $('routeVias').addEventListener('click', (e) => {
    const b = e.target.closest('[data-rm]');
    if (!b) return;
    state.route.vias.splice(Number(b.dataset.rm), 1);
    renderVias();
    renderRoute();
  });
  for (const which of ['from', 'via', 'to']) {
    const input = $(RF[which][0]);
    const ul = $(RF[which][1]);
    input.addEventListener('input', () => {
      updateClearButtons();
      if (which !== 'via') {
        state.route[which] = null;
        renderRoute();
      }
      routeSuggest(which);
    });
    input.addEventListener('focus', () => input.value && (which === 'via' || !state.route[which]) && routeSuggest(which));
    ul.addEventListener('click', (e) => {
      const li = e.target.closest('[data-i]');
      if (li) setRouteStation(which, index[Number(li.dataset.i)]);
    });
  }
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.route-field')) {
      $('routeFromList').hidden = true;
      $('routeToList').hidden = true;
      $('routeViaList').hidden = true;
    }
  });
  $('routeSwap').addEventListener('click', () => {
    const { from, to } = state.route;
    state.route.from = to;
    state.route.to = from;
    state.route.vias.reverse();
    $('routeFrom').value = to ? to.name : '';
    $('routeTo').value = from ? from.name : '';
    renderVias();
    renderRoute();
  });
  $('routeMode').addEventListener('click', (e) => {
    const b = e.target.closest('[data-mode]');
    if (!b) return;
    state.route.mode = b.dataset.mode;
    $('routeMode').querySelectorAll('button').forEach((x) => x.classList.toggle('active', x === b));
    renderRoute();
  });
  $('routeWhen').addEventListener('change', () => {
    const at = $('routeWhen').value === 'at';
    $('routeTime').hidden = !at;
    $('routeDay').hidden = !at;
    if (at && !$('routeTime').value) {
      $('routeTime').value = SD.fmt(SD.nowKST().min);
      $('routeDay').value = SD.nowKST().dayType;
    }
    renderRoute();
  });
  $('routeTime').addEventListener('change', renderRoute);
  $('routeDay').addEventListener('change', renderRoute);

  // 역 패널에서 출발/도착 지정
  const entryFor = (name) => index.find((x) => x.name === name && x.city.id === state.city);
  function pickFromPanel(which) {
    const entry = entryFor(state.station);
    setRouteStation(which, entry, true);
    if (state.route.from && state.route.to) return openRoute();
    showToast(`${which === 'from' ? '출발' : '도착'}: ${entry.name} — 이제 ${which === 'from' ? '도착' : '출발'}역을 골라 주세요`);
  }
  $('setFrom').addEventListener('click', () => pickFromPanel('from'));
  $('setTo').addEventListener('click', () => pickFromPanel('to'));

  const fmtDur = (m) => {
    const v = Math.round(m);
    return v >= 60 ? `${Math.floor(v / 60)}시간 ${v % 60}분` : `${v}분`;
  };

  /**
   * 길찾기용: 이 역·방향의 공식 시간표(분 목록). 아직 없으면 받아 오도록 요청하고 null.
   * 공식 데이터의 방향(상행/하행 태그)은 행선지가 노선도에서 어느 쪽에 있는지로 판단한다.
   */
  function officialTimesFor(line, seg, idx, dir, day) {
    const name = seg.stations[idx];
    const off = getOfficial(line, name, day);
    if (!off || off.status !== 'ok') return null;
    let pick = null;
    if (seg.loop) {
      pick = off.data.dirs.find((d) => d.tag === (dir > 0 ? '2' : '1')); // 외선=2, 내선=1
    } else {
      let best = 0;
      for (const d of off.data.dirs) {
        let score = 0;
        for (const tr of d.trains) {
          const di = seg.stations.indexOf(tr.dest);
          if (di >= 0 && di !== idx) score += Math.sign(di - idx) === dir ? 1 : -1;
        }
        if (score > best) {
          best = score;
          pick = d;
        }
      }
    }
    return pick ? pick.trains.map((x) => SD.parseHM(x.t)) : null;
  }

  /** 노선도 아래 얇은 막대: 지금 고른 출발 → 도착 (지우기 · 길찾기 화면으로) */
  function renderMapRouteBar(p) {
    const r = state.route;
    const bar = $('mapRouteBar');
    if (!r.from && !r.to && !r.vias.length) {
      bar.hidden = true;
      return;
    }
    const nm = (e, ph) => (e ? `<b>${esc(e.name)}</b>` : `<i>${ph}</i>`);
    const vias = r.vias.length ? ` <span class="rm-via">경유 ${r.vias.length}</span>` : '';
    const sum = p && !p.error ? (p.cut ? ` · <b class="rm-time cut">막차 끊김</b>` : ` · <b class="rm-time">${fmtDur(p.totalMin)}</b>`) : '';
    bar.innerHTML = `<div class="rm-row"><span class="dot-from">출발</span>${nm(r.from, '선택')}${vias}<span class="rm-arrow">→</span><span class="dot-to">도착</span>${nm(r.to, '선택')}${sum}</div>
      <div class="rm-btns"><button data-x="clear" aria-label="출발·도착 지우기">✕</button><button data-x="open" class="go">길찾기 →</button></div>`;
    bar.hidden = false;
  }
  $('mapRouteBar').addEventListener('click', (e) => {
    const b = e.target.closest('[data-x]');
    if (!b) return;
    if (b.dataset.x === 'clear') clearRoute();
    else openRoute();
  });

  function renderRoute() {
    updateClearButtons();
    renderMapRouteBar(null);
    const box = $('routeResult');
    const { from, to, vias, mode } = state.route;
    if (!from || !to) {
      box.innerHTML = '<p class="note">출발역과 도착역을 고르면 소요 시간과 경로를 알려드려요. 전체 노선도에서 역을 누르거나, 역 패널의 「출발역으로/도착역으로」 버튼도 쓸 수 있어요.</p>';
      updateMapRoute(null);
      return;
    }
    if (from.city.id !== to.city.id) {
      box.innerHTML = '<p class="note err">출발역과 도착역은 같은 지역(도시)이어야 합니다.</p>';
      return;
    }
    let t, dayType;
    if ($('routeWhen').value === 'at' && $('routeTime').value) {
      t = SD.parseHM($('routeTime').value);
      dayType = $('routeDay').value;
    } else {
      ({ min: t, dayType } = SD.nowKST());
    }
    const p = Route.planVia(from.city, [from.name, ...vias.map((v) => v.name), to.name], { mode, dayType, t, timesFor: officialTimesFor });
    if (p.error) {
      box.innerHTML = `<p class="note err">${esc(p.error)}</p>`;
      updateMapRoute(null);
      renderMapRouteBar(p);
      return;
    }
    updateMapRoute(p);
    renderMapRouteBar(p);
    const steps = [];
    p.legs.forEach((l, i) => {
      if (l.walkBefore) steps.push(`<li class="walk">${esc(l.from)}에서 ${esc(l.line.name)}(으)로 환승 · 도보 약 ${l.walkBefore}분${l.waitMin ? ` · 대기 ${Math.round(l.waitMin)}분` : ''}</li>`);
      else if (i === 0 && l.waitMin >= 0.5) steps.push(`<li class="walk">첫 열차까지 대기 ${Math.round(l.waitMin)}분</li>`);
      const towards = /순환$/.test(l.towards) ? l.towards : `${l.towards} 방면`;
      if (l.cut) steps.push(`<li class="cut-here">${esc(l.from)}에서 막차가 끊겨요</li>`);
      steps.push(`<li class="leg${l.cut || l.afterCut ? ' missed' : ''}" style="--c:${l.line.color}" data-line="${l.line.id}" data-st="${esc(l.from)}">
        <span class="lchip" style="background:${l.line.color}">${esc(l.line.name)}</span>
        <div class="leg-main"><b>${esc(l.from)} → ${esc(l.to)}</b>
          <div class="sub">${esc(towards)} · ${l.stops}개 역 · ${fmtDur(l.rideMin)}</div>
          <div class="sub${l.board === null ? ' cut' : ''}">${l.board !== null ? `${SD.fmt(l.board)} 탑승 → ${SD.fmt(l.arrive)} 도착` : l.cut ? `막차 끊김 · 오늘 막차 ${l.lastTrain != null ? SD.fmt(l.lastTrain) + ' 출발' : '없음'}` : '앞 구간 막차가 끊겨 탈 수 없어요'}</div>
          ${l.passVias && l.passVias.length ? `<div class="sub via-pass">경유 ${esc(l.passVias.join(', '))} (갈아타지 않고 통과)</div>` : ''}</div></li>`);
      if (p.vias.includes(l.to) && i + 1 < p.legs.length) steps.push(`<li class="walk via-stop">경유역 ${esc(l.to)}</li>`);
    });
    box.innerHTML = `
      <div class="route-sum">
        <div class="big${p.cut ? ' cut' : ''}">${p.cut ? '막차 끊김' : fmtDur(p.totalMin)}</div>
        <div>${p.cut ? cutSummary(p) : `<b>${SD.fmt(p.arriveAt)}</b> 도착 예정`}</div>
        <div class="sub">탑승 ${fmtDur(p.rideMin)} · 대기 ${fmtDur(p.waitMin)} · 도보 ${p.walkMin}분 · 환승 ${p.transfers}회 · ${p.stations}개 역${p.vias.length ? ` · 경유 ${esc(p.vias.join(', '))}` : ''}</div>
      </div>
      <ol class="route-steps">${steps.join('')}</ol>
      <p class="note">※ 승차 시간은 평균 역간 소요시간으로 계산한 예상값이고, 열차 대기는 ${p.official ? '서울시 <b>공식 시간표</b>(가능한 구간) 또는 ' : ''}예상 시간표 기준입니다. 급행·실제 지연은 반영되지 않습니다. 구간을 누르면 노선도로 이동합니다.</p>`;
  }
  /** 막차가 끊기는 곳 요약: 어느 노선 어느 구간에서, 어디까지는 갈 수 있는지 */
  function cutSummary(p) {
    const c = p.cut;
    const where = `<b>${esc(c.line.name)} ${esc(c.station)} → ${esc(c.to)}</b>`;
    const reach = c.leg === 0
      ? `${esc(c.station)}에서 탈 열차가 오늘은 끝났어요`
      : `<b>${esc(c.station)}</b>까지는 ${SD.fmt(c.reachAt)} 도착할 수 있어요`;
    return `<div class="cut-sum"><span class="err">${where} 구간에서 막차가 끊겨요</span><div class="sub">${reach}${c.lastTrain != null ? ` · 이 구간 막차 ${SD.fmt(c.lastTrain)}` : ''}</div></div>`;
  }
  $('routeResult').addEventListener('click', (e) => {
    const li = e.target.closest('.leg');
    if (li) selectLine(li.dataset.line, li.dataset.st);
  });


  /* ---------- 전체 노선도 ---------- */
  let netmap = null;
  let mapRenderedCity = null;
  function setViewMode(v, quiet) {
    state.view = v;
    $('mapView').hidden = v !== 'map';
    $('lineView').hidden = v !== 'line';
    $('routeView').hidden = v !== 'route';
    hidePop();
    document.querySelectorAll('#viewTabs button').forEach((b) => b.classList.toggle('active', b.dataset.view === v));
    document.body.classList.toggle('view-map', v === 'map');
    if (v === 'map') renderMap(false);
    if (v === 'route') renderRouteMap();
    if (!quiet) saveHash();
  }
  function openMap(cityId) {
    state.city = cityId || state.city;
    if (lineById[state.lineId].city !== state.city) state.lineId = CITIES.find((c) => c.id === state.city).lines[0].id;
    renderCities();
    renderLineChips();
    setViewMode('map', true);
    renderMap(true);
    saveHash();
  }
  $('viewTabs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-view]');
    if (!b) return;
    if (b.dataset.view === 'map') openMap(state.city);
    else if (b.dataset.view === 'route') openRoute();
    else selectLine(state.lineId, state.station && lineById[state.lineId].segments.some((sg) => sg.stations.includes(state.station)) ? state.station : null);
  });

  // 노선도를 처음 열 때 가운데 둘 역
  const MAP_HUB = { capital: '강남', busan: '서면', daegu: '반월당' };
  function renderMap(resetView) {
    if (state.view !== 'map') return;
    const city = CITIES.find((c) => c.id === state.city);
    if (!netmap) {
      netmap = NetMap.create($('netmap'), {
        onStation: showStationPop,
        onLine: (id) => {
          hidePop();
          selectLine(id, null);
        },
        onEmpty: hidePop,
        onZoomTap: hidePop,
      });
    }
    if (mapRenderedCity !== city.id) {
      netmap.render(city, (window.SUBWAY_SCHEMATIC || {})[city.id]);
      mapRenderedCity = city.id;
      resetView = true;
    }
    if (resetView) {
      // 처음엔 도시의 중심역을 역 이름이 읽히는 크기로 (없으면 전체)
      const at = loadHash().at;
      const hub = at || MAP_HUB[city.id];
      if (hub && (window.SUBWAY_SCHEMATIC || {})[city.id] && window.SUBWAY_SCHEMATIC[city.id].nodes[hub]) netmap.focus(hub, 15);
      else netmap.fit();
    }
    updateMapRoute(lastPlan);
  }
  $('nmIn').addEventListener('click', () => netmap && netmap.zoomIn());
  $('nmOut').addEventListener('click', () => netmap && netmap.zoomOut());
  $('nmFit').addEventListener('click', () => netmap && netmap.fit());

  window.__netmap = () => netmap; // 테스트·디버그용
  window.__routeMap = () => routeMap;

  /* 길찾기 화면의 경로 지도 (경로만 강조, 경로가 꽉 차게) */
  let routeMap = null;
  let routeMapCity = null;
  function renderRouteMap() {
    if (state.view !== 'route') return;
    const city = routeCity() || CITIES.find((c) => c.id === state.city);
    if (!routeMap) {
      routeMap = NetMap.create($('routeMap'), { onStation: () => {}, onLine: () => {}, onEmpty: () => {} });
      $('rmIn').addEventListener('click', () => routeMap.zoomIn());
      $('rmOut').addEventListener('click', () => routeMap.zoomOut());
      $('rmFit').addEventListener('click', () => fitRouteMap());
    }
    if (routeMapCity !== city.id) {
      routeMap.render(city, (window.SUBWAY_SCHEMATIC || {})[city.id]);
      routeMapCity = city.id;
    }
    const r = state.route;
    const marks = routeMarks(lastPlan);
    routeMap.showRoute(lastPlan ? lastPlan.legs : [], marks);
    fitRouteMap();
  }
  function fitRouteMap() {
    if (!routeMap) return;
    const names = [];
    if (lastPlan) for (const l of lastPlan.legs) for (let k = l.fromIdx; ; k += l.dir) {
      names.push(l.seg.stations[k]);
      if (k === l.toIdx || k < 0 || k >= l.seg.stations.length) break;
    }
    const r = state.route;
    for (const e of [r.from, r.to, ...r.vias]) if (e) names.push(e.name);
    if (names.length) {
      routeMap.fit([...new Set(names)]);
      routeMap.zoomOut(); // 둘레 여유 (확대 버튼에 가리지 않게)
    } else routeMap.fit();
  }

  /** 노선도 위 표시: 출발·경유·도착 + 막차가 끊기는 역 */
  function routeMarks(p) {
    const r = state.route;
    const marks = [];
    if (r.from) marks.push({ name: r.from.name, kind: 'from' });
    r.vias.forEach((v) => marks.push({ name: v.name, kind: 'via' }));
    if (r.to) marks.push({ name: r.to.name, kind: 'to' });
    if (p && p.cut) {
      const same = marks.find((m) => m.name === p.cut.station);
      if (same) same.note = '막차 끊김';
      else marks.push({ name: p.cut.station, kind: 'cut' });
    }
    return marks;
  }

  let lastPlan = null;
  function updateMapRoute(p) {
    lastPlan = p;
    if (state.view === 'route') renderRouteMap();
    if (!netmap || state.view !== 'map') return;
    const r = state.route;
    const rc = routeCity();
    if (!rc || rc.id !== mapRenderedCity) return netmap.clearRoute();
    const marks = routeMarks(lastPlan);
    netmap.showRoute(p ? p.legs : [], marks);
  }

  /* 역 팝업: 출발 / 경유 / 도착 / 역 정보 */
  let popStation = null;
  function showStationPop(name, cx, cy) {
    const entry = index.find((x) => x.name === name && x.city.id === state.city);
    if (!entry) return;
    popStation = entry;
    const pop = $('nmPop');
    pop.innerHTML = `<div class="nm-pop-head"><b>${esc(name)}</b> <button class="nm-pop-x" data-act="close" aria-label="닫기">✕</button></div>
      <div class="nm-pop-lines">${entry.lines.map((l) => `<button data-line="${l.id}" style="background:${l.color}">${esc(l.name)}</button>`).join('')}</div>
      <div class="nm-pop-acts">
        <button data-act="from" class="a-from">출발</button>
        <button data-act="via" class="a-via">경유</button>
        <button data-act="to" class="a-to">도착</button>
        <button data-act="info">역 정보</button>
      </div>`;
    pop.hidden = false;
    const box = $('netmap').getBoundingClientRect();
    const w = pop.offsetWidth;
    const h = pop.offsetHeight;
    let x = cx - box.left - w / 2;
    let y = cy - box.top - h - 14;
    if (y < 6) y = cy - box.top + 16;
    x = Math.max(6, Math.min(box.width - w - 6, x));
    y = Math.max(6, Math.min(box.height - h - 6, y));
    pop.style.left = `${x}px`;
    pop.style.top = `${y}px`;
  }
  function hidePop() {
    $('nmPop').hidden = true;
    popStation = null;
  }
  $('nmPop').addEventListener('pointerdown', (e) => e.stopPropagation());
  $('nmPop').addEventListener('click', (e) => {
    const entry = popStation;
    if (!entry) return;
    const lb = e.target.closest('[data-line]');
    if (lb) {
      hidePop();
      return selectLine(lb.dataset.line, entry.name);
    }
    const act = (e.target.closest('[data-act]') || {}).dataset;
    if (!act) return;
    if (act.act === 'close') return hidePop();
    if (act.act === 'info') {
      hidePop();
      if (!entry.lines.some((l) => l.id === state.lineId)) state.lineId = entry.lines[0].id;
      return selectStation(entry.name);
    }
    hidePop();
    setRouteStation(act.act, entry, true);
    if (act.act === 'via') showToast(`경유역 추가: ${entry.name}`);
    else if (state.route.from && state.route.to) {
      $('toast').hidden = true;
      openRoute(); // 출발·도착이 다 정해지면 길찾기 화면으로
    } else if (act.act === 'from') showToast(`출발: ${entry.name} — 이제 도착역을 눌러 주세요`);
    else showToast(`도착: ${entry.name} — 이제 출발역을 눌러 주세요`);
  });

  let toastTimer = null;
  function showToast(msg) {
    const t = $('toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (t.hidden = true), 2600);
  }

  /* ---------- URL 상태 ---------- */
  function saveHash() {
    const p = new URLSearchParams(state.view === 'map' ? { map: state.city } : state.view === 'route' ? { route: state.city } : { line: state.lineId });
    if (state.station) p.set('st', state.station);
    history.replaceState(null, '', '#' + p.toString());
  }
  // 주소의 #line=..&st=.. 가 바뀌면 (뒤로가기, 링크) 따라가기
  window.addEventListener('hashchange', () => {
    const { lineId, station, view, city } = loadHash();
    if (view === 'map') {
      if (state.view !== 'map' || state.city !== city) openMap(city);
      return;
    }
    if (view === 'route') {
      if (state.view !== 'route') openRoute();
      return;
    }
    if (state.view === 'line' && lineId === state.lineId && (station || null) === state.station) return;
    const ok = station && lineById[lineId].segments.some((sg) => sg.stations.includes(station));
    selectLine(lineId, ok ? station : null);
  });
  function loadHash() {
    const p = new URLSearchParams(location.hash.slice(1));
    const l = lineById[p.get('line')];
    const mapCity = p.get('map');
    return {
      view: p.has('route') ? 'route' : l && !p.has('map') ? 'line' : 'map',
      city: CITIES.some((c) => c.id === mapCity) ? mapCity : CITIES.some((c) => c.id === p.get('route')) ? p.get('route') : l ? l.city : 'capital',
      lineId: l ? l.id : 's2',
      station: p.get('st'),
      at: p.get('at'), // 노선도를 이 역 중심으로 열기 (#map=capital&at=시청)
    };
  }

  /* ---------- 시작 ---------- */
  function tick() {
    const live = state.live && state.live.lineId === state.lineId && !state.live.error;
    if (!live) renderTrains();
  }

  async function init() {
    try {
      const j = await apiFetch('/api/status');
      state.realtimeAvailable = Boolean(j.realtime);
      state.timetableAvailable = Boolean(j.timetable);
      state.congestionAvailable = Boolean(j.congestion);
      state.skUsage = j.skUsage || null;
    } catch {
      state.realtimeAvailable = false; // 정적 파일로 열었을 때
    }
    renderFavs();
    updateOnline();
    const h = loadHash();
    if (h.view === 'route') {
      state.city = h.city;
      state.lineId = CITIES.find((c) => c.id === h.city).lines[0].id;
      renderCities();
      renderLineChips();
      openRoute();
    } else if (h.view === 'map') {
      state.lineId = CITIES.find((c) => c.id === h.city).lines[0].id;
      state.city = h.city;
      renderCities();
      renderLineChips();
      openMap(h.city);
    } else {
      const ok = h.station && lineById[h.lineId].segments.some((s) => s.stations.includes(h.station));
      selectLine(h.lineId, ok ? h.station : null);
    }
    tick();
    setInterval(tick, 1000);
    // 패널 주기적 갱신 (도착 정보 20초, 시간표 하이라이트 1분)
    // 도착 패널이 보일 때만 갱신 (숨겨진 탭/시간표 탭에서는 호출하지 않음)
    setInterval(() => {
      if (state.station && state.tab === 'arrival' && document.visibilityState === 'visible') renderArrival();
    }, 30000);
    setInterval(() => {
      if (state.station && state.tab === 'timetable') renderTimetable();
      if (state.view === 'route' && $('routeWhen').value === 'now') renderRoute();
    }, 60000);
    renderRoute();
  }

  init();
})();
