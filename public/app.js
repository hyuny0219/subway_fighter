/* 지하철 파이터 — 화면 로직 */
(function () {
  const { CITIES } = window.SUBWAY_DATA;
  const SD = window.Schedule;
  const $ = (id) => document.getElementById(id);
  const ROW = 46; // CSS --row 와 동일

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
    $('cities').innerHTML = CITIES.map(
      (c) => `<button class="chip ${c.id === state.city ? 'active' : ''}" data-city="${c.id}">${esc(c.name)}</button>`
    ).join('');
  }
  function renderLineChips() {
    const city = CITIES.find((c) => c.id === state.city);
    $('lines').innerHTML = city.lines
      .map(
        (l) => `<button class="line-chip ${l.id === state.lineId ? 'active' : ''}" style="--c:${l.color}" data-line="${l.id}">
          <span class="dot" style="background:${l.color}">${esc(l.short)}</span>${esc(l.name)}</button>`
      )
      .join('');
    const act = $('lines').querySelector('.active');
    if (act) act.scrollIntoView({ block: 'nearest', inline: 'center' });
  }

  $('cities').addEventListener('click', (e) => {
    const b = e.target.closest('[data-city]');
    if (!b) return;
    const city = CITIES.find((c) => c.id === b.dataset.city);
    selectLine(city.lines[0].id, null);
  });
  $('lines').addEventListener('click', (e) => {
    const b = e.target.closest('[data-line]');
    if (b) selectLine(b.dataset.line, state.station && lineById[b.dataset.line].segments.some((s) => s.stations.includes(state.station)) ? state.station : null);
  });

  function selectLine(lineId, station) {
    const line = lineById[lineId];
    state.lineId = lineId;
    state.city = line.city;
    state.live = null;
    state.ttDir = null;
    renderCities();
    renderLineChips();
    renderDiagram();
    selectStation(station);
    refreshLive();
    saveHash();
  }

  /* ---------- 노선도 ---------- */
  function renderDiagram() {
    const line = lineById[state.lineId];
    $('lineTitle').innerHTML = `<span style="color:${line.color}">●</span> ${esc(line.name)}`;
    const others = cityOf(line).lines;
    $('diagram').innerHTML = line.segments
      .map((seg) => {
        const rows = seg.stations
          .map((name, i) => {
            const xf = others.filter((l) => l.id !== line.id && l.segments.some((s) => s.stations.includes(name)));
            const loopEnd = seg.loop && i === seg.stations.length - 1;
            return `<div class="st-row ${xf.length ? 'xfer' : ''}" data-st="${esc(name)}" data-seg="${seg.index}" data-idx="${i}">
              <span class="node"></span><span class="name">${esc(name)}${loopEnd ? ' <small>(순환)</small>' : ''}</span>
              <span class="xf">${xf.map(lineBadge).join('')}</span></div>`;
          })
          .join('');
        const h = (seg.stations.length - 1) * ROW;
        return `<div class="segment" style="--line:${line.color}">
          <h3>${esc(seg.name)} · ${seg.stations.length - (seg.loop ? 1 : 0)}개 역</h3>
          <div class="track-wrap" data-seg="${seg.index}"><div class="track" style="height:${h}px"></div>${rows}</div></div>`;
      })
      .join('');
    trainEls.clear();
    renderTrains();
  }

  $('diagram').addEventListener('click', (e) => {
    const r = e.target.closest('.st-row');
    if (r) selectStation(r.dataset.st);
  });

  /* ---------- 열차 위치 ---------- */
  const trainEls = new Map();

  function currentTrains() {
    const line = lineById[state.lineId];
    const live = state.live;
    if (live && live.lineId === line.id && !live.error) return { trains: live.trains, source: 'live' };
    const { min, dayType } = SD.nowKST();
    return { trains: SD.simulateTrains(line, dayType, min), source: 'sim', error: live && live.error };
  }

  function renderTrains() {
    const line = lineById[state.lineId];
    const { trains, source, error } = currentTrains();
    const badge = $('sourceBadge');
    if (source === 'live') {
      badge.className = 'badge live';
      badge.textContent = '실시간';
      badge.title = '서울 열린데이터광장 실시간 열차 위치 (약 15초 간격 갱신)';
    } else {
      badge.className = 'badge';
      badge.textContent = error ? '예상 위치 (실시간 연결 실패)' : '예상 위치';
      badge.title = error || '평균 배차 간격 기반 시뮬레이션입니다. 실제 열차 위치와 다를 수 있습니다.';
    }
    $('trainCount').textContent = `운행 중 ${trains.length}대`;

    const seen = new Set();
    trains.forEach((t, k) => {
      const wrap = $('diagram').querySelector(`.track-wrap[data-seg="${t.seg}"]`);
      if (!wrap) return;
      const key = `${t.seg}:${t.trainNo || k}:${t.dir}`;
      seen.add(key);
      let el = trainEls.get(key);
      if (!el || el.parentNode !== wrap) {
        el = document.createElement('div');
        wrap.appendChild(el);
        trainEls.set(key, el);
      }
      el.className = `train ${t.dir > 0 ? 'dn' : 'up'} ${t.express ? 'express' : ''} ${t.status === 'arrive' ? 'arrive' : ''}`;
      el.style.top = `${t.pos * ROW + ROW / 2}px`;
      const label = t.dest.length > 5 ? t.dest.slice(0, 5) + '…' : t.dest;
      el.textContent = (t.express ? '급 ' : '') + label;
      const stName = line.segments[t.seg].stations[Math.round(t.pos)];
      el.title = `${t.trainNo ? t.trainNo + '열차 · ' : ''}${t.dest}행 · ${stName} 부근${t.source === 'sim' ? ' (예상)' : ''}`;
    });
    for (const [key, el] of trainEls) {
      if (!seen.has(key)) {
        el.remove();
        trainEls.delete(key);
      }
    }
  }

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
    try {
      const r = await fetch('/api/position?line=' + encodeURIComponent(line.api));
      const j = await r.json();
      if (line.id !== state.lineId) return;
      if (!j.ok) throw new Error(j.error || '실시간 API 오류');
      state.live = { lineId: line.id, at: Date.now(), trains: mapLivePositions(line, j.items) };
    } catch (e) {
      if (line.id !== state.lineId) return;
      state.live = { lineId: line.id, at: Date.now(), error: e.message, trains: [] };
    }
    renderTrains();
    liveTimer = setTimeout(refreshLive, 15000);
  }

  /* ---------- 역 상세 패널 ---------- */
  function selectStation(name) {
    state.station = name;
    document.querySelectorAll('.st-row.sel').forEach((r) => r.classList.remove('sel'));
    if (!name) {
      $('panelBody').hidden = true;
      $('panelEmpty').hidden = false;
      saveHash();
      return;
    }
    document.querySelectorAll(`.st-row[data-st="${CSS.escape(name)}"]`).forEach((r, i) => {
      r.classList.add('sel');
      if (i === 0) {
        const dg = $('diagram');
        const top = r.getBoundingClientRect().top - dg.getBoundingClientRect().top + dg.scrollTop;
        dg.scrollTo({ top: top - dg.clientHeight / 2 + ROW / 2, behavior: 'smooth' });
      }
    });
    $('panelBody').hidden = false;
    $('panelEmpty').hidden = true;
    $('stName').textContent = name;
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

  /* 실시간 도착 */
  let arrivalCache = null; // { station, at, items, error }
  async function fetchArrival(name) {
    if (!state.realtimeAvailable || state.city !== 'capital') return;
    const lines = linesAtStation(state.city, name).filter((l) => l.subwayId);
    if (!lines.length) return;
    try {
      const r = await fetch('/api/arrival?station=' + encodeURIComponent(apiStationName(name)));
      const j = await r.json();
      if (!j.ok) throw new Error(j.error || '실시간 API 오류');
      arrivalCache = { station: name, at: Date.now(), items: j.items };
    } catch (e) {
      arrivalCache = { station: name, at: Date.now(), items: [], error: e.message };
    }
    if (state.station === name) renderArrival(true);
  }

  function renderArrival(fromFetch) {
    const name = state.station;
    if (!name) return;
    const box = $('tab-arrival');
    const lines = linesAtStation(state.city, name);
    const fresh = arrivalCache && arrivalCache.station === name && Date.now() - arrivalCache.at < 20000;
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
              const sec = Number(it.barvlDt) || 0;
              const when = sec > 0 ? `${Math.floor(sec / 60)}분 ${sec % 60}초` : it.arvlMsg2 || '';
              const dest = (it.trainLineNm || '').split('-')[0].trim();
              const exp = it.btrainSttus && it.btrainSttus !== '일반' ? ` · ${esc(it.btrainSttus)}` : '';
              return `<div class="arr-item"><div>${esc(dest)}${exp}<div class="sub">${esc(it.arvlMsg3 || '')} ${sec > 0 ? '· ' + esc(it.arvlMsg2 || '') : ''}</div></div><div class="when">${esc(when)}</div></div>`;
            })
            .join('')}</div>`;
      }
      html += `<p class="note">실시간 정보 · 서울 열린데이터광장 · ${new Date(arrivalCache.at).toLocaleTimeString('ko-KR')} 기준</p>`;
    } else {
      if (fresh && arrivalCache.error) html += `<p class="note err">실시간 도착 정보를 불러오지 못했어요: ${esc(arrivalCache.error)}</p>`;
      for (const l of lines) {
        l.segments.forEach((seg) => {
          const idx = seg.stations.indexOf(name);
          if (idx < 0) return;
          SD.simulateArrivals(l, seg.index, idx, dayType, min, 3).forEach((a) => {
            if (!a.times.length && (a.dir > 0 ? idx === seg.stations.length - 1 : idx === 0)) return;
            html += `<div class="arr-group" style="border-left:4px solid ${l.color}">
              <h4>${esc(l.name)} <small>${esc(a.dest)} 방면${l.segments.length > 1 ? ' · ' + esc(seg.name) : ''}</small></h4>
              ${
                a.times.length
                  ? a.times
                      .map((t) => {
                        const d = Math.max(0, t - min);
                        const when = d < 0.75 ? '곧 도착' : `${Math.round(d)}분 후`;
                        return `<div class="arr-item"><div>${esc(a.dest)}${/순환$/.test(a.dest) ? "" : "행"}<div class="sub">${SD.fmt(t)} 예정</div></div><div class="when">${when}</div></div>`;
                      })
                      .join('')
                  : '<div class="arr-item"><div class="sub">오늘 운행이 종료되었습니다.</div></div>'
              }</div>`;
          });
        });
      }
      const why = state.city !== 'capital'
        ? '이 지역은 공개 실시간 API가 없어'
        : state.realtimeAvailable ? '실시간 정보를 받지 못해' : '실시간 API 키가 설정되지 않아';
      html += `<p class="note">${why} 평균 배차 간격으로 계산한 <b>예상 도착</b>을 보여줍니다.</p>`;
    }
    box.innerHTML = html;
  }

  /* 시간표 */
  function ttDirections() {
    const name = state.station;
    const out = [];
    for (const l of linesAtStation(state.city, name)) {
      l.segments.forEach((seg) => {
        const idx = seg.stations.indexOf(name);
        if (idx < 0) return;
        for (const dir of [1, -1]) {
          const remaining = dir > 0 ? seg.stations.length - 1 - idx : idx;
          if (remaining <= 0) continue;
          const dest = SD.destName(seg, dir);
          const next = seg.stations[idx + dir];
          out.push({
            key: `${l.id}|${seg.index}|${dir}`, line: l, seg, idx, dir,
            label: `${l.name} · ${dest} 방면 (다음 ${next})${l.segments.length > 1 ? ' — ' + seg.name : ''}`,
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
    const dirs = ttDirections();
    if (!state.ttDir || !dirs.some((d) => d.key === state.ttDir)) state.ttDir = dirs[0] && dirs[0].key;
    $('ttDir').innerHTML = dirs.map((d) => `<option value="${d.key}" ${d.key === state.ttDir ? 'selected' : ''}>${esc(d.label)}</option>`).join('');
    const now = SD.nowKST();
    const day = state.ttDay || now.dayType;
    $('ttDay').innerHTML = Object.entries(SD.DAY_TYPES)
      .map(([k, v]) => `<button data-day="${k}" class="${k === day ? 'active' : ''}">${v}</button>`)
      .join('');
    const d = dirs.find((x) => x.key === state.ttDir);
    if (!d) {
      $('ttBody').innerHTML = '<p class="note">시간표가 없습니다.</p>';
      return;
    }
    const times = SD.stationTimes(d.line, d.seg, d.idx, day, d.dir);
    const isToday = day === now.dayType;
    const nextT = isToday ? times.find((t) => t >= now.min - 0.3) : undefined;
    const byHour = new Map();
    for (const t of times) {
      const h = Math.floor(Math.round(t) / 60);
      if (!byHour.has(h)) byHour.set(h, []);
      byHour.get(h).push(t);
    }
    const curH = Math.floor(now.min / 60);
    let rows = '';
    for (const [h, list] of byHour) {
      rows += `<tr class="${isToday && h === curH ? 'now' : ''}" data-h="${h}"><td class="h">${String(h % 24).padStart(2, '0')}</td><td class="m">${list
        .map((t) => {
          const cls = t === nextT ? 'next' : isToday && t < now.min - 0.3 ? 'past' : '';
          return `<span class="${cls}">${String(Math.round(t) % 60).padStart(2, '0')}</span>`;
        })
        .join('')}</td></tr>`;
    }
    $('ttBody').innerHTML = `
      <p class="note">첫차 <b>${times.length ? SD.fmt(times[0]) : '-'}</b> · 막차 <b>${times.length ? SD.fmt(times[times.length - 1]) : '-'}</b> · 총 ${times.length}회</p>
      <table class="tt-table">${rows}</table>
      <p class="note">※ 운영기관 공식 시간표가 아닌, 평균 배차 간격으로 산출한 예상 시간표입니다. 급행·구간 운행은 반영되지 않습니다.</p>`;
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

  /* ---------- URL 상태 ---------- */
  function saveHash() {
    const p = new URLSearchParams({ line: state.lineId });
    if (state.station) p.set('st', state.station);
    history.replaceState(null, '', '#' + p.toString());
  }
  function loadHash() {
    const p = new URLSearchParams(location.hash.slice(1));
    const l = lineById[p.get('line')];
    return { lineId: l ? l.id : 's2', station: p.get('st') };
  }

  /* ---------- 시작 ---------- */
  function tick() {
    const d = new Date(Date.now() + 9 * 3600 * 1000);
    $('clock').textContent = `${d.toISOString().slice(11, 19)} KST`;
    const live = state.live && state.live.lineId === state.lineId && !state.live.error;
    if (!live) renderTrains();
  }

  async function init() {
    try {
      const r = await fetch('/api/status');
      const j = await r.json();
      state.realtimeAvailable = Boolean(j.realtime);
    } catch {
      state.realtimeAvailable = false; // 정적 파일로 열었을 때
    }
    const { lineId, station } = loadHash();
    const ok = station && lineById[lineId].segments.some((s) => s.stations.includes(station));
    selectLine(lineId, ok ? station : null);
    tick();
    setInterval(tick, 1000);
    // 패널 주기적 갱신 (도착 정보 20초, 시간표 하이라이트 1분)
    setInterval(() => {
      if (state.station) renderArrival();
    }, 20000);
    setInterval(() => {
      if (state.station && state.tab === 'timetable') renderTimetable();
    }, 60000);
  }

  init();
})();
