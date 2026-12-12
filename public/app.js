/* 지하철 파이터 — 화면 로직 */
(function () {
  const { CITIES } = window.SUBWAY_DATA;
  const SD = window.Schedule;
  const $ = (id) => document.getElementById(id);
  const ROW = 46; // CSS --row 와 동일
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
      const age = Math.max(0, Math.round((Date.now() - state.live.at) / 1000));
      badge.textContent = age < 45 ? '실시간' : `실시간 · ${age < 3600 ? Math.round(age / 60) + '분' : '1시간+'} 전`;
      badge.title = '서울 열린데이터광장 실시간 열차 위치. 하루 1,000회 호출 한도에 맞춰 자동으로 갱신 간격을 조절합니다.';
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
    document.querySelectorAll('.st-row.sel').forEach((r) => r.classList.remove('sel'));
    if (!name) {
      document.body.classList.remove('sheet-open', 'sheet-full');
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
      html += `<p class="note">실시간 정보 · 서울 열린데이터광장 · ${new Date(arrivalCache.at).toLocaleTimeString('ko-KR')} 기준${ageSec >= 45 ? ` (${Math.round(ageSec / 60)}분 전 데이터 — 하루 호출 한도 절약 중)` : ''}</p>`;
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
      const j = await apiFetch('/api/status');
      state.realtimeAvailable = Boolean(j.realtime);
      state.timetableAvailable = Boolean(j.timetable);
    } catch {
      state.realtimeAvailable = false; // 정적 파일로 열었을 때
    }
    renderFavs();
    updateOnline();
    const { lineId, station } = loadHash();
    const ok = station && lineById[lineId].segments.some((s) => s.stations.includes(station));
    selectLine(lineId, ok ? station : null);
    tick();
    setInterval(tick, 1000);
    // 패널 주기적 갱신 (도착 정보 20초, 시간표 하이라이트 1분)
    // 도착 패널이 보일 때만 갱신 (숨겨진 탭/시간표 탭에서는 호출하지 않음)
    setInterval(() => {
      if (state.station && state.tab === 'arrival' && document.visibilityState === 'visible') renderArrival();
    }, 30000);
    setInterval(() => {
      if (state.station && state.tab === 'timetable') renderTimetable();
    }, 60000);
  }

  init();
})();
