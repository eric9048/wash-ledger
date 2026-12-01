/* ============================================================
   출장세차 정산 · 현장 기록 — app.js
   순수 JS + localStorage. 외부 요청 없음.
   ============================================================ */
(() => {
  'use strict';

  const STORAGE_KEY = 'detailing-app.v1';
  const DAY_MS = 24 * 60 * 60 * 1000;
  const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];

  /* ---------------- 유틸 ---------------- */
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const pad2 = (n) => String(n).padStart(2, '0');
  const num = (v, fallback = 0) => {
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
  };
  const clamp = (n, min, max) => Math.min(max, Math.max(min, n));
  const uid = (p) => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));

  function dateKey(d) {
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  }
  function parseKey(k) {
    const [y, m, d] = String(k).split('-').map(Number);
    return new Date(y, m - 1, d);
  }
  function todayKey() { return dateKey(new Date()); }
  function currentYM() { return todayKey().slice(0, 7); }
  function shiftDate(k, days) {
    const d = parseKey(k);
    d.setDate(d.getDate() + days);
    return dateKey(d);
  }
  function shiftMonth(ym, delta) {
    const [y, m] = ym.split('-').map(Number);
    const d = new Date(y, m - 1 + delta, 1);
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`;
  }
  function ymLabel(ym) {
    return `${ym.slice(0, 4)}년 ${Number(ym.slice(5, 7))}월`;
  }
  function shortYm(ym) { return `${Number(ym.slice(5, 7))}월`; }
  function weekdayOf(k) { return WEEKDAYS[parseKey(k).getDay()]; }
  const won = (n) => Math.round(num(n)).toLocaleString('ko-KR');
  const compactWon = (n) => {
    const v = Math.round(num(n));
    if (v >= 100000000) return `${(v / 100000000).toFixed(1)}억`;
    if (v >= 10000) return `${(v / 10000).toFixed(v % 10000 ? 1 : 0)}만`;
    return won(v);
  };
  function timeStr() {
    const d = new Date();
    return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  }

  /* ---------------- 상태 ---------------- */
  const state = {
    data: null,
    index: new Map(),
    view: 'today',
    date: todayKey(),
    month: currentYM(),
    filter: 'all',
    search: '',
    editingId: null,
    bannerDismissed: false,
  };

  const defaultSettings = () => ({ mySharePct: 60, withhold: true, withholdPct: 3.3 });

  function emptyData() {
    const now = new Date().toISOString();
    return {
      version: 1,
      createdAt: now,
      updatedAt: now,
      settings: defaultSettings(),
      meta: { sample: false },
      cars: [],
      records: [],
    };
  }

  function normalizeData(raw) {
    const out = emptyData();
    if (!raw || typeof raw !== 'object') return out;
    const s = raw.settings || {};
    out.settings.mySharePct = clamp(num(s.mySharePct, 60), 0, 100);
    out.settings.withhold = s.withhold !== false;
    out.settings.withholdPct = clamp(num(s.withholdPct, 3.3), 0, 30);
    out.createdAt = typeof raw.createdAt === 'string' ? raw.createdAt : out.createdAt;
    out.meta = { sample: !!(raw.meta && raw.meta.sample) };

    out.cars = (Array.isArray(raw.cars) ? raw.cars : []).map((c) => ({
      id: String(c.id || uid('c')),
      complex: String(c.complex || '').slice(0, 40),
      plate: String(c.plate || '').slice(0, 20),
      model: String(c.model || '').slice(0, 30),
      rateType: c.rateType === 'month' ? 'month' : 'visit',
      rate: Math.max(0, num(c.rate, 0)),
      indoorRate: Math.max(0, num(c.indoorRate, 0)),
      memo: String(c.memo || '').slice(0, 200),
      createdAt: c.createdAt || new Date().toISOString(),
    })).filter((c) => c.plate);

    const seen = new Set();
    const records = [];
    (Array.isArray(raw.records) ? raw.records : []).forEach((r) => {
      const date = /^\d{4}-\d{2}-\d{2}$/.test(String(r.date)) ? String(r.date) : null;
      if (!date || !r.carId) return;
      const key = `${date}|${r.carId}`;
      if (seen.has(key)) return;
      seen.add(key);
      records.push({
        id: String(r.id || uid('r')),
        date,
        carId: String(r.carId),
        status: r.status === 'missed' ? 'missed' : 'done',
        indoor: !!r.indoor,
        indoorRate: Math.max(0, num(r.indoorRate, 0)),
        updatedAt: r.updatedAt || new Date().toISOString(),
      });
    });
    out.records = records;
    out.updatedAt = typeof raw.updatedAt === 'string' ? raw.updatedAt : out.updatedAt;
    return out;
  }

  function buildIndex() {
    state.index = new Map();
    state.data.records.forEach((r) => state.index.set(`${r.date}|${r.carId}`, r));
  }

  function carById(id) {
    return state.data.cars.find((c) => c.id === id) || null;
  }
  function getRecord(date, carId) {
    return state.index.get(`${date}|${carId}`) || null;
  }
  function sortedCars() {
    return [...state.data.cars].sort((a, b) =>
      a.complex.localeCompare(b.complex, 'ko') || a.plate.localeCompare(b.plate, 'ko'));
  }

  /* ---------------- 저장 ---------------- */
  let toastTimer = null;
  function toast(message) {
    const el = $('#toast');
    el.textContent = message;
    el.classList.add('is-show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('is-show'), 2400);
  }

  function persist() {
    state.data.updatedAt = new Date().toISOString();
    let ok = true;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state.data));
    } catch (err) {
      ok = false;
      toast('저장 공간이 부족합니다. JSON 백업 후 정리해 주세요.');
    }
    const pill = $('#savePill');
    if (ok) {
      pill.classList.remove('is-saving');
      pill.innerHTML = '<span class="dot"></span>저장됨';
      const side = $('#saveStateSide');
      if (side) side.innerHTML = `<span class="dot"></span><span>저장됨 ${timeStr()}</span>`;
      const last = $('#lastSaved');
      if (last) last.textContent = `마지막 저장 ${timeStr()}`;
    } else {
      pill.classList.add('is-saving');
      pill.innerHTML = '<span class="dot"></span>저장 실패';
    }
    return ok;
  }

  /* ---------------- 계산 ---------------- */
  function withholdingOf(preTax) {
    const s = state.data.settings;
    if (!s.withhold) return 0;
    return Math.floor(Math.max(0, preTax) * s.withholdPct / 100);
  }

  function computeDay(date) {
    const s = state.data.settings;
    let done = 0, missed = 0, indoorCount = 0, outdoor = 0, indoor = 0;
    state.data.records.forEach((r) => {
      if (r.date !== date) return;
      const car = carById(r.carId);
      if (!car) return;
      if (r.status === 'missed') { missed += 1; return; }
      done += 1;
      if (car.rateType === 'visit') outdoor += car.rate;
      if (r.indoor) { indoor += num(r.indoorRate); indoorCount += 1; }
    });
    const myOutdoor = Math.round(outdoor * s.mySharePct / 100);
    const preTax = myOutdoor + indoor;
    const withholding = withholdingOf(preTax);
    return {
      done, missed, indoorCount, outdoor, indoor,
      billing: outdoor + indoor,
      myOutdoor, preTax, withholding, net: preTax - withholding,
    };
  }

  function computeMonth(ym) {
    const s = state.data.settings;
    const byCar = new Map();
    state.data.records.forEach((r) => {
      if (r.date.slice(0, 7) !== ym) return;
      if (!byCar.has(r.carId)) byCar.set(r.carId, []);
      byCar.get(r.carId).push(r);
    });

    const rows = [];
    const complexes = new Map();
    const totals = {
      billing: 0, outdoor: 0, indoor: 0, indoorCount: 0,
      myOutdoor: 0, myShare: 0, partner: 0, done: 0, missed: 0,
    };

    byCar.forEach((recs, carId) => {
      const car = carById(carId);
      if (!car) return;
      const doneRecs = recs.filter((r) => r.status === 'done');
      const missed = recs.filter((r) => r.status === 'missed').length;
      const indoorRecs = doneRecs.filter((r) => r.indoor);
      const indoor = indoorRecs.reduce((sum, r) => sum + num(r.indoorRate), 0);
      let outdoor = 0;
      if (car.rateType === 'month') {
        outdoor = doneRecs.length > 0 ? car.rate : 0;
      } else {
        outdoor = doneRecs.length * car.rate;
      }
      const myOutdoor = Math.round(outdoor * s.mySharePct / 100);
      const row = {
        carId, complex: car.complex, plate: car.plate, model: car.model,
        rateType: car.rateType, rate: car.rate,
        done: doneRecs.length, missed,
        outdoor, indoor, indoorCount: indoorRecs.length,
        billing: outdoor + indoor,
        myOutdoor, myShare: myOutdoor + indoor,
        partner: outdoor - myOutdoor,
      };
      rows.push(row);

      if (!complexes.has(car.complex)) {
        complexes.set(car.complex, {
          complex: car.complex, cars: 0, done: 0, missed: 0,
          outdoor: 0, indoor: 0, indoorCount: 0, billing: 0, myShare: 0, partner: 0,
        });
      }
      const c = complexes.get(car.complex);
      c.cars += 1;
      c.done += row.done;
      c.missed += row.missed;
      c.outdoor += row.outdoor;
      c.indoor += row.indoor;
      c.indoorCount += row.indoorCount;
      c.billing += row.billing;
      c.myShare += row.myShare;
      c.partner += row.partner;

      totals.done += row.done;
      totals.missed += row.missed;
      totals.outdoor += row.outdoor;
      totals.indoor += row.indoor;
      totals.indoorCount += row.indoorCount;
      totals.billing += row.billing;
      totals.myOutdoor += row.myOutdoor;
      totals.myShare += row.myShare;
      totals.partner += row.partner;
    });

    rows.sort((a, b) => a.complex.localeCompare(b.complex, 'ko') || a.plate.localeCompare(b.plate, 'ko'));
    const complexRows = [...complexes.values()].sort((a, b) => a.complex.localeCompare(b.complex, 'ko'));
    const withholding = withholdingOf(totals.myShare);
    return {
      ym, rows, complexes: complexRows, totals,
      pct: s.mySharePct, withholdPct: s.withholdPct, withhold: s.withhold,
      preTax: totals.myShare,
      withholding,
      net: totals.myShare - withholding,
    };
  }

  function carAlerts(carId) {
    const recs = state.data.records
      .filter((r) => r.carId === carId)
      .sort((a, b) => b.date.localeCompare(a.date));
    let streak = 0;
    for (const r of recs) {
      if (r.status === 'missed') streak += 1;
      else break;
    }
    const since = dateKey(new Date(Date.now() - 29 * DAY_MS));
    const recentMisses = recs.filter((r) => r.status === 'missed' && r.date >= since).length;
    return { streak, recentMisses };
  }

  function alertsHtml(carId) {
    const { streak, recentMisses } = carAlerts(carId);
    if (streak >= 2) return `<span class="warn-badge">${streak}연속 미입차</span>`;
    if (recentMisses >= 3) return `<span class="warn-badge amber">최근 30일 ${recentMisses}회 미입차</span>`;
    return '';
  }

  /* ---------------- 샘플 데이터 ---------------- */
  function buildSampleData() {
    const now = new Date();
    const today = todayKey();
    const historyStart = new Date(now.getFullYear(), now.getMonth() - 6, 1);
    const nowIso = now.toISOString();

    function car(complex, plate, model, rate, indoorRate, memo, extra = {}) {
      return {
        id: uid('c'), complex, plate, model,
        rateType: extra.rateType || 'visit', rate, indoorRate,
        memo: memo || '', createdAt: nowIso, ...extra,
      };
    }

    const cars = [
      car('푸른마을 1단지', '12가 3456', '그랜저', 15000, 25000, '101동 지하 2층'),
      car('푸른마을 1단지', '34나 7890', '쏘나타', 15000, 25000, ''),
      car('푸른마을 1단지', '56다 1234', 'K5', 14000, 20000, '최근 미입차가 잦아 배정일 확인 필요', { missPattern: 'streak' }),
      car('푸른마을 1단지', '78라 5678', '투싼', 16000, 25000, '103동 앞'),

      car('푸른마을 3단지', '90마 2468', '쏘렌토', 16000, 25000, ''),
      car('푸른마을 3단지', '11바 1357', '아반떼', 14000, 20000, '실내 1회 요청', { indoorOnce: true }),
      car('푸른마을 3단지', '22사 8642', '팰리세이드', 18000, 30000, '주차 위치가 자주 바뀜', { missPattern: 'often' }),
      car('푸른마을 3단지', '33아 9753', 'GV70', 17000, 25000, ''),

      car('하늘숲 2차', '44자 1122', '그랜저', 60000, 25000, '월 단가 계약 (월 1회 청구)', { rateType: 'month' }),
      car('하늘숲 2차', '55차 3344', '쏘나타', 15000, 25000, ''),
      car('하늘숲 2차', '66카 5566', 'K5', 14000, 20000, ''),
      car('하늘숲 2차', '77타 7788', '투싼', 16000, 25000, ''),
    ];

    const plans = [
      { complex: '푸른마을 1단지', weekday: 1 },
      { complex: '푸른마을 3단지', weekday: 3 },
      { complex: '하늘숲 2차', weekday: 5 },
    ];

    const records = [];
    const seen = new Set();
    function add(dateStr, carId, status, indoor) {
      const key = `${dateStr}|${carId}`;
      if (seen.has(key)) return;
      seen.add(key);
      const c = cars.find((x) => x.id === carId);
      records.push({
        id: uid('r'), date: dateStr, carId, status,
        indoor: !!indoor,
        indoorRate: indoor ? (c ? c.indoorRate : 0) : 0,
        updatedAt: nowIso,
      });
    }

    plans.forEach((plan) => {
      const visits = [];
      for (let d = new Date(historyStart); d <= now; d.setDate(d.getDate() + 1)) {
        if (d.getDay() === plan.weekday) visits.push(dateKey(d));
      }
      const group = cars.filter((c) => c.complex === plan.complex);
      group.forEach((c, carIdx) => {
        visits.forEach((dateStr, i) => {
          const monthIdx = Number(dateStr.slice(0, 4)) * 12 + Number(dateStr.slice(5, 7));
          if (dateStr !== today && (monthIdx + carIdx * 2 + i) % 13 === 0) return;
          if (dateStr === today) {
            if (carIdx === 3) return;               // 오늘은 한 대 미체크로
            add(dateStr, c.id, carIdx === 2 ? 'missed' : 'done', carIdx === 1);
            return;
          }
          let status = 'done';
          let indoor = false;
          if (c.missPattern === 'streak' && i >= visits.length - 3) status = 'missed';
          else if (c.missPattern === 'often' && i % 2 === 1) status = 'missed';
          if (c.indoorOnce && i % 4 === 1 && status === 'done') indoor = true;
          add(dateStr, c.id, status, indoor);
        });
      });
    });

    return {
      version: 1,
      createdAt: nowIso,
      updatedAt: nowIso,
      settings: defaultSettings(),
      meta: { sample: true },
      cars,
      records,
    };
  }

  /* ---------------- 공통 렌더 ---------------- */
  function renderAll() {
    renderToday();
    renderSettle();
    renderCars();
    renderSettings();
    const banner = $('#sampleBanner');
    banner.hidden = !(state.data.meta && state.data.meta.sample) || state.bannerDismissed;
    const last = $('#lastSaved');
    if (last && state.data.updatedAt) {
      const d = new Date(state.data.updatedAt);
      last.textContent = `마지막 저장 ${pad2(d.getMonth() + 1)}.${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
    }
  }

  /* ---------------- ① 오늘 현장 ---------------- */
  function renderToday() {
    const date = state.date;
    const isToday = date === todayKey();
    $('#todayLabel').textContent = `${Number(date.slice(5, 7))}월 ${Number(date.slice(8, 10))}일 (${weekdayOf(date)})`;
    $('#todaySub').textContent = `${date}${isToday ? ' · 오늘' : (date < todayKey() ? ' · 지난 기록' : ' · 예정')}`;

    const cars = sortedCars();
    const complexes = [];
    const counts = new Map();
    cars.forEach((c) => {
      if (!counts.has(c.complex)) { complexes.push(c.complex); counts.set(c.complex, 0); }
      counts.set(c.complex, counts.get(c.complex) + 1);
    });
    if (state.filter !== 'all' && !counts.has(state.filter)) state.filter = 'all';

    const chipHtml = [`<button type="button" class="chip ${state.filter === 'all' ? 'is-active' : ''}" data-filter="all">전체 <span class="chip-count">${cars.length}</span></button>`]
      .concat(complexes.map((name) =>
        `<button type="button" class="chip ${state.filter === name ? 'is-active' : ''}" data-filter="${esc(name)}">${esc(name)} <span class="chip-count">${counts.get(name)}</span></button>`));
    $('#complexChips').innerHTML = chipHtml.join('');

    const filtered = state.filter === 'all' ? cars : cars.filter((c) => c.complex === state.filter);
    $('#listCount').textContent = `${filtered.length}대 · ${state.filter === 'all' ? '전체 단지' : state.filter}`;

    if (cars.length === 0) {
      $('#todayList').innerHTML = `
        <div class="empty-state">
          <strong>등록된 차량이 없습니다</strong>
          <p>차량을 한 대만 등록하면 오늘 체크와 정산이 바로 시작됩니다.</p>
          <button type="button" class="btn btn-primary" data-open-add>첫 차량 등록하기</button>
        </div>`;
    } else if (filtered.length === 0) {
      $('#todayList').innerHTML = '<div class="empty-state"><strong>이 단지에 차량이 없습니다</strong><p>다른 단지를 선택하거나 차량을 추가하세요.</p></div>';
    } else {
      $('#todayList').innerHTML = filtered.map(carCardHtml).join('');
    }

    const t = computeDay(date);
    $('#todayNet').textContent = won(t.net);
    const whText = state.data.settings.withhold
      ? `원천징수 ${won(t.withholding)}원`
      : '원천징수 미적용';
    $('#todayNote').textContent = `청구 ${won(t.billing)}원 · ${whText}`;
    $('#todayNet').title = '월 단가 차량은 월말 정산에 한 번에 합산됩니다.';
    $('#statDone').textContent = t.done;
    $('#statMissed').textContent = t.missed;
    $('#statIndoor').textContent = t.indoorCount;
    $('#statTotal').textContent = cars.length;
    const pct = cars.length ? Math.round((t.done / cars.length) * 100) : 0;
    $('#heroProgressBar').style.width = `${pct}%`;
  }

  function carCardHtml(car) {
    const rec = getRecord(state.date, car.id);
    const status = rec ? rec.status : null;
    const indoor = !!(rec && rec.indoor);
    const cls = ['car-card'];
    if (status === 'done') cls.push('is-done');
    if (status === 'missed') cls.push('is-missed');
    if (indoor) cls.push('is-indoor');
    const statusLabel = status === 'done'
      ? (indoor ? '완료 · 실내' : '완료')
      : status === 'missed' ? '미입차' : '미체크';
    const pillCls = status === 'done' ? 'done' : status === 'missed' ? 'missed' : '';
    const rateText = car.rateType === 'month'
      ? `월 ${won(car.rate)}원`
      : `회당 ${won(car.rate)}원`;
    const indoorText = car.indoorRate > 0 ? `실내 ${won(car.indoorRate)}원` : '실내 단가 미설정';

    return `
      <article class="${cls.join(' ')}">
        <div class="car-top">
          <span class="tag-complex">${esc(car.complex)}</span>
          <span class="status-pill ${pillCls}">${statusLabel}</span>
        </div>
        <div class="car-title">
          <span class="plate">${esc(car.plate)}</span>
          ${car.model ? `<span class="model">${esc(car.model)}</span>` : ''}
        </div>
        <div class="car-meta">
          <span>${rateText}</span><span class="sep">·</span><span>${indoorText}</span>
          ${alertsHtml(car.id)}
        </div>
        <div class="check-row">
          <button type="button" class="check-btn done ${status === 'done' ? 'is-on' : ''}" data-act="done" data-car="${car.id}" aria-pressed="${status === 'done'}">
            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12.5 4.2 4.2L19 6.8"/></svg>
            완료
          </button>
          <button type="button" class="check-btn missed ${status === 'missed' ? 'is-on' : ''}" data-act="missed" data-car="${car.id}" aria-pressed="${status === 'missed'}">
            미입차
          </button>
          <button type="button" class="check-btn indoor ${indoor ? 'is-on' : ''}" data-act="indoor" data-car="${car.id}" aria-pressed="${indoor}">
            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>
            ${car.indoorRate > 0 ? `실내 ${won(car.indoorRate)}` : '실내추가'}
          </button>
        </div>
      </article>`;
  }

  /* 오늘 탭 체크 동작 */
  function handleTodayAction(carId, act) {
    const car = carById(carId);
    if (!car) return;
    const date = state.date;
    const rec = getRecord(date, carId);

    if (act === 'done') {
      if (rec && rec.status === 'done') removeRecord(rec);
      else setStatus(date, carId, 'done');
      toast(rec && rec.status === 'done' ? `${car.plate} 체크를 지웠습니다` : `${car.plate} 완료 · 오늘 ${state.data.records.filter((r) => r.date === date && r.status === 'done').length}대`);
    } else if (act === 'missed') {
      if (rec && rec.status === 'missed') removeRecord(rec);
      else setStatus(date, carId, 'missed');
      toast(rec && rec.status === 'missed' ? `${car.plate} 미입차를 지웠습니다` : `${car.plate} 미입차로 기록했습니다`);
    } else if (act === 'indoor') {
      if (!rec) {
        if (car.indoorRate <= 0) {
          toast('이 차량은 실내 단가가 0원입니다. 차량·고객에서 먼저 입력해 주세요.');
          return;
        }
        setStatus(date, carId, 'done');
        const fresh = getRecord(date, carId);
        fresh.indoor = true;
        fresh.indoorRate = car.indoorRate;
        toast(`${car.plate} 실내 추가 +${won(car.indoorRate)}원`);
      } else if (rec.indoor) {
        rec.indoor = false;
        rec.indoorRate = 0;
        if (rec.status !== 'done') rec.status = 'done';
        toast(`${car.plate} 실내 추가를 뺐습니다`);
      } else {
        if (car.indoorRate <= 0) {
          toast('이 차량은 실내 단가가 0원입니다. 차량·고객에서 먼저 입력해 주세요.');
          return;
        }
        rec.status = 'done';
        rec.indoor = true;
        rec.indoorRate = car.indoorRate;
        toast(`${car.plate} 실내 추가 +${won(car.indoorRate)}원`);
      }
    }
    persist();
    renderToday();
    renderSettle();
    renderCars();
  }

  function setStatus(date, carId, status) {
    let rec = getRecord(date, carId);
    if (!rec) {
      rec = {
        id: uid('r'), date, carId, status,
        indoor: false, indoorRate: 0,
        updatedAt: new Date().toISOString(),
      };
      state.data.records.push(rec);
      state.index.set(`${date}|${carId}`, rec);
    } else {
      rec.status = status;
      rec.updatedAt = new Date().toISOString();
      if (status === 'missed') { rec.indoor = false; rec.indoorRate = 0; }
    }
  }

  function removeRecord(rec) {
    state.data.records = state.data.records.filter((r) => r.id !== rec.id);
    state.index.delete(`${rec.date}|${rec.carId}`);
  }

  /* ---------------- ② 월말 정산 ---------------- */
  function renderSettle() {
    const ym = state.month;
    if ($('#monthPicker').value !== ym) $('#monthPicker').value = ym;
    $('#monthText').textContent = ymLabel(ym);
    const m = computeMonth(ym);

    $('#mNet').textContent = won(m.net);
    $('#mNetSub').textContent = m.withhold
      ? `세전 ${won(m.preTax)}원 · 원천징수 ${won(m.withholding)}원`
      : `세전 ${won(m.preTax)}원 · 원천징수 미적용`;
    $('#mSplit').textContent = `내 몫 ${m.pct}% · 업체 ${100 - m.pct}%`;
    $('#mBilling').textContent = won(m.totals.billing);
    $('#mDone').textContent = `${m.totals.done}회`;
    $('#mMissed').textContent = `${m.totals.missed}회`;
    $('#mIndoor').textContent = `${m.totals.indoorCount}건`;
    $('#monthLabelInline').textContent = ymLabel(ym);

    const rows = [
      ['외부 청구 (단지)', `${won(m.totals.outdoor)}원`, '완료 회차 기준'],
      ['실내 작업비', `${won(m.totals.indoor)}원`, `${m.totals.indoorCount}건`],
      ['총 청구합', `${won(m.totals.billing)}원`, '', 'strong'],
      [`내 몫`, `${won(m.preTax)}원`, `외부 ${m.pct}% + 실내 100%`, 'strong'],
    ];
    if (m.withhold) {
      rows.push([`원천징수 ${m.withholdPct}%`, `-${won(m.withholding)}원`, '', 'minus']);
    }
    rows.push(['세후 실수령', `${won(m.net)}원`, '', 'total']);
    rows.push([`업체 몫 (${100 - m.pct}%)`, `${won(m.totals.partner)}원`, '외부 청구 기준']);
    $('#mBreakdown').innerHTML = rows.map(([label, value, sub, cls]) => `
      <div class="brow ${cls || ''}">
        <span class="bl">${esc(label)}${sub ? `<small>${esc(sub)}</small>` : ''}</span>
        <span class="bv">${value}</span>
      </div>`).join('');

    renderTrend(ym);
    renderComplexTable(m);
    renderCarTable(m);
  }

  function renderTrend(endYm) {
    const months = [];
    for (let i = 5; i >= 0; i -= 1) months.push(shiftMonth(endYm, -i));
    const data = months.map((ym) => {
      const m = computeMonth(ym);
      return { ym, billing: m.totals.billing, net: m.net };
    });
    const max = Math.max(1, ...data.map((d) => Math.max(d.billing, d.net)));
    $('#mTrend').innerHTML = data.map((d) => {
      const bh = d.billing ? Math.max(3, Math.round((d.billing / max) * 100)) : 0;
      const nh = d.net ? Math.max(3, Math.round((d.net / max) * 100)) : 0;
      return `
        <div class="trend-col" title="${ymLabel(d.ym)} · 청구 ${won(d.billing)}원 · 실수령 ${won(d.net)}원">
          <span class="trend-val">${d.billing ? compactWon(d.net) : '-'}</span>
          <div class="trend-bars">
            <span class="trend-bar billing" style="height:${bh}%"></span>
            <span class="trend-bar net" style="height:${nh}%"></span>
          </div>
          <span class="trend-label">${shortYm(d.ym)}</span>
        </div>`;
    }).join('');
  }

  function renderComplexTable(m) {
    const tbody = $('#complexTable tbody');
    $('#complexCount').textContent = `${m.complexes.length}개 단지`;
    if (m.complexes.length === 0) {
      tbody.innerHTML = `<tr><td colspan="7" class="table-empty">${ymLabel(m.ym)}에는 기록이 없습니다.</td></tr>`;
      return;
    }
    tbody.innerHTML = m.complexes.map((c) => `
      <tr>
        <td>${esc(c.complex)}</td>
        <td class="t-num hide-sm">${c.cars}</td>
        <td class="t-num">${c.done}</td>
        <td class="t-num">${c.missed}</td>
        <td class="t-num">${won(c.billing)}</td>
        <td class="t-num hide-sm">${c.indoor ? won(c.indoor) : '-'}</td>
        <td class="t-num cell-mint">${won(c.myShare)}</td>
      </tr>`).join('') + `
      <tr class="is-total">
        <td>합계</td>
        <td class="t-num hide-sm">${m.complexes.reduce((s, c) => s + c.cars, 0)}</td>
        <td class="t-num">${m.totals.done}</td>
        <td class="t-num">${m.totals.missed}</td>
        <td class="t-num">${won(m.totals.billing)}</td>
        <td class="t-num hide-sm">${won(m.totals.indoor)}</td>
        <td class="t-num">${won(m.preTax)}</td>
      </tr>`;
  }

  function renderCarTable(m) {
    const tbody = $('#carTable tbody');
    if (m.rows.length === 0) {
      tbody.innerHTML = `<tr><td colspan="8" class="table-empty">${ymLabel(m.ym)}에는 기록이 없습니다.<br>오늘 현장에서 차량을 체크하면 여기에 쌓입니다.</td></tr>`;
      return;
    }
    tbody.innerHTML = m.rows.map((r) => `
      <tr>
        <td class="cell-plate">${esc(r.plate)}${r.model ? `<span class="cell-sub">${esc(r.model)}</span>` : ''}</td>
        <td class="hide-sm">${esc(r.complex)}</td>
        <td class="t-num hide-sm">${r.rateType === 'month' ? `${won(r.rate)}<span class="cell-sub">월</span>` : won(r.rate)}</td>
        <td class="t-num">${r.done}</td>
        <td class="t-num">${r.missed}</td>
        <td class="t-num hide-sm">${won(r.outdoor)}</td>
        <td class="t-num hide-sm">${r.indoor ? won(r.indoor) : '-'}</td>
        <td class="t-num cell-mint">${won(r.billing)}</td>
      </tr>`).join('') + `
      <tr class="is-total">
        <td>합계</td>
        <td class="hide-sm">${m.complexes.length}개 단지</td>
        <td class="t-num hide-sm">-</td>
        <td class="t-num">${m.totals.done}</td>
        <td class="t-num">${m.totals.missed}</td>
        <td class="t-num hide-sm">${won(m.totals.outdoor)}</td>
        <td class="t-num hide-sm">${won(m.totals.indoor)}</td>
        <td class="t-num">${won(m.totals.billing)}</td>
      </tr>`;
  }

  /* ---------------- ③ 차량·고객 ---------------- */
  function renderCars() {
    const q = state.search.trim().toLowerCase();
    const cars = sortedCars().filter((c) => {
      if (!q) return true;
      return [c.plate, c.complex, c.model, c.memo].join(' ').toLowerCase().includes(q);
    });
    const list = $('#carManageList');

    if (state.data.cars.length === 0) {
      list.innerHTML = `
        <div class="empty-state">
          <strong>아직 등록된 차량이 없습니다</strong>
          <p>단지명과 차량번호만 넣으면 오늘 체크부터 월말 정산까지 자동으로 계산됩니다.</p>
          <button type="button" class="btn btn-primary" data-open-add>차량 추가하기</button>
        </div>`;
      return;
    }
    if (cars.length === 0) {
      list.innerHTML = '<div class="empty-state"><strong>검색 결과가 없습니다</strong><p>차량번호나 단지명을 다시 확인해 주세요.</p></div>';
      return;
    }

    list.innerHTML = cars.map((car) => {
      const rate = car.rateType === 'month' ? `월 ${won(car.rate)}원` : `회당 ${won(car.rate)}원`;
      const recordCount = state.data.records.filter((r) => r.carId === car.id).length;
      return `
        <article class="manage-card">
          <div class="manage-main">
            <div class="car-title">
              <span class="plate">${esc(car.plate)}</span>
              ${car.model ? `<span class="model">${esc(car.model)}</span>` : ''}
            </div>
            <div class="manage-meta">${esc(car.complex)} · ${rate}${car.indoorRate ? ` · 실내 ${won(car.indoorRate)}원` : ''}</div>
            <div class="manage-badges">
              ${alertsHtml(car.id) || '<span class="status-pill">기록 정상</span>'}
              <span class="status-pill">기록 ${recordCount}건</span>
            </div>
            ${car.memo ? `<div class="manage-memo">${esc(car.memo)}</div>` : ''}
          </div>
          <div class="manage-actions">
            <button type="button" class="btn btn-ghost" data-edit="${car.id}">수정</button>
            <button type="button" class="btn btn-del" data-del="${car.id}">삭제</button>
          </div>
        </article>`;
    }).join('');
  }

  /* ---------------- ④ 설정 ---------------- */
  function renderSettings() {
    const s = state.data.settings;
    if (document.activeElement !== $('#setPct')) $('#setPct').value = s.mySharePct;
    if (document.activeElement !== $('#setWithholdPct')) $('#setWithholdPct').value = s.withholdPct;
    $('#setWithhold').checked = s.withhold;
    $('#setPartner').textContent = `${100 - s.mySharePct}%`;
    $('#ratioMineBar').style.width = `${s.mySharePct}%`;
    $('#ratioPartnerBar').style.width = `${100 - s.mySharePct}%`;
    $('#ratioMineBar').textContent = `내 몫 ${s.mySharePct}%`;
    $('#ratioPartnerBar').textContent = `업체 ${100 - s.mySharePct}%`;
    $('#ratioMineBar').style.display = s.mySharePct > 0 ? '' : 'none';

    const cars = state.data.cars.length;
    const records = state.data.records.length;
    const months = new Set(state.data.records.map((r) => r.date.slice(0, 7))).size;
    $('#dataStats').innerHTML = `
      <div class="data-stat"><span>등록 차량</span><strong>${cars}대</strong></div>
      <div class="data-stat"><span>기록</span><strong>${records}건</strong></div>
      <div class="data-stat"><span>기록된 달</span><strong>${months}개월</strong></div>`;
  }

  /* ---------------- 차량 다이얼로그 ---------------- */
  function openCarDialog(id) {
    const car = id ? carById(id) : null;
    state.editingId = car ? car.id : null;
    const form = $('#carForm');
    form.reset();
    $('#carFormError').textContent = '';
    $('#carDialogTitle').textContent = car ? '차량 수정' : '차량 추가';
    setRateType(car ? car.rateType : 'visit');

    const complexes = [...new Set(state.data.cars.map((c) => c.complex))].sort((a, b) => a.localeCompare(b, 'ko'));
    $('#complexList').innerHTML = complexes.map((c) => `<option value="${esc(c)}"></option>`).join('');

    if (car) {
      form.complex.value = car.complex;
      form.plate.value = car.plate;
      form.model.value = car.model;
      form.rate.value = car.rate;
      form.indoorRate.value = car.indoorRate;
      form.memo.value = car.memo;
    }
    $('#carDialog').showModal();
    form.plate.focus();
  }

  function setRateType(type) {
    const form = $('#carForm');
    form.rateType.value = type === 'month' ? 'month' : 'visit';
    $$('#rateTypeGroup .seg-btn').forEach((b) => {
      const on = b.dataset.rateType === form.rateType.value;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-pressed', String(on));
    });
  }

  function submitCar(e) {
    e.preventDefault();
    const form = $('#carForm');
    const err = $('#carFormError');
    const complex = form.complex.value.trim();
    const plate = form.plate.value.trim();
    const rate = Math.max(0, num(form.rate.value, 0));
    const indoorRate = Math.max(0, num(form.indoorRate.value, 0));

    if (!complex) { err.textContent = '단지명을 입력해 주세요.'; form.complex.focus(); return; }
    if (!plate) { err.textContent = '차량번호를 입력해 주세요.'; form.plate.focus(); return; }
    if (rate <= 0) { err.textContent = '단가를 1원 이상 입력해 주세요.'; form.rate.focus(); return; }

    const dup = state.data.cars.find((c) => c.id !== state.editingId
      && c.complex === complex && c.plate.replace(/\s/g, '') === plate.replace(/\s/g, ''));
    if (dup) { err.textContent = '같은 단지에 같은 차량번호가 이미 등록되어 있습니다.'; form.plate.focus(); return; }

    err.textContent = '';
    const payload = {
      complex,
      plate,
      model: form.model.value.trim(),
      rateType: form.rateType.value === 'month' ? 'month' : 'visit',
      rate,
      indoorRate,
      memo: form.memo.value.trim(),
    };

    if (state.editingId) {
      const car = carById(state.editingId);
      if (car) Object.assign(car, payload);
      toast('차량 정보를 수정했습니다');
    } else {
      state.data.cars.push({
        id: uid('c'), ...payload, createdAt: new Date().toISOString(),
      });
      toast(`${plate} 차량을 추가했습니다`);
    }
    persist();
    $('#carDialog').close();
    renderAll();
  }

  async function deleteCar(id) {
    const car = carById(id);
    if (!car) return;
    const count = state.data.records.filter((r) => r.carId === id).length;
    const ok = await askConfirm({
      title: '차량 삭제',
      message: `${car.complex} ${car.plate} 차량을 삭제합니다.\n이 차량의 기록 ${count}건도 함께 삭제되며 되돌릴 수 없습니다.`,
      okText: '삭제',
      danger: true,
    });
    if (!ok) return;
    state.data.cars = state.data.cars.filter((c) => c.id !== id);
    state.data.records = state.data.records.filter((r) => r.carId !== id);
    buildIndex();
    persist();
    renderAll();
    toast('차량을 삭제했습니다');
  }

  /* ---------------- 확인 다이얼로그 ---------------- */
  let confirmResolve = null;
  function askConfirm({ title, message, okText = '확인', danger = false }) {
    return new Promise((resolve) => {
      $('#confirmTitle').textContent = title;
      $('#confirmMessage').textContent = message;
      const ok = $('#confirmOk');
      ok.textContent = okText;
      ok.className = `btn ${danger ? 'btn-danger' : 'btn-primary'}`;
      confirmResolve = resolve;
      $('#confirmDialog').showModal();
    });
  }
  function settleConfirm(value) {
    const fn = confirmResolve;
    confirmResolve = null;
    if (fn) fn(value);
  }

  /* ---------------- CSV · 백업 ---------------- */
  function downloadBlob(text, filename, type) {
    const blob = new Blob([text], { type });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  function csvCell(v) {
    const s = String(v == null ? '' : v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }

  function exportCsv() {
    const m = computeMonth(state.month);
    if (m.rows.length === 0) {
      toast('이 달에는 내보낼 기록이 없습니다');
      return;
    }
    const lines = [];
    lines.push(['월', '단지', '차량번호', '차종', '단가유형', '단가(원)', '완료(회)', '미입차(회)',
      '외부청구(원)', '실내(건)', '실내비(원)', '총청구(원)', '내몫세전(원)', '업체몫(원)']);
    m.rows.forEach((r) => {
      lines.push([
        m.ym, r.complex, r.plate, r.model,
        r.rateType === 'month' ? '월 단가' : '회당 단가', r.rate,
        r.done, r.missed, r.outdoor, r.indoorCount, r.indoor, r.billing, r.myShare, r.partner,
      ]);
    });
    lines.push(['합계', '', '', '', '', '', m.totals.done, m.totals.missed, m.totals.outdoor,
      m.totals.indoorCount, m.totals.indoor, m.totals.billing, m.preTax, m.totals.partner]);
    lines.push([]);
    lines.push(['정산 요약']);
    lines.push(['기준 월', m.ym]);
    lines.push(['내 몫 비율', `${m.pct}%`]);
    lines.push(['업체 몫 비율', `${100 - m.pct}%`]);
    lines.push(['세전 합계', m.preTax]);
    lines.push(['원천징수', m.withhold ? `${m.withholdPct}%` : '미적용', m.withholding]);
    lines.push(['세후 실수령', m.net]);

    const body = lines.map((row) => row.map(csvCell).join(',')).join('\r\n');
    downloadBlob(`\uFEFF${body}`, `${m.ym}_출장세차_정산.csv`, 'text/csv;charset=utf-8');
    toast(`${ymLabel(m.ym)} 정산 CSV를 내보냈습니다`);
  }

  function exportJson() {
    const stamp = `${todayKey().replace(/-/g, '')}_${pad2(new Date().getHours())}${pad2(new Date().getMinutes())}`;
    downloadBlob(JSON.stringify(state.data, null, 2), `출장세차_백업_${stamp}.json`, 'application/json');
    toast('JSON 백업을 내보냈습니다');
  }

  function isValidBackup(obj) {
    return !!obj && typeof obj === 'object' && Array.isArray(obj.cars) && Array.isArray(obj.records);
  }

  async function importJson(file) {
    try {
      const text = await file.text();
      const obj = JSON.parse(text);
      if (!isValidBackup(obj)) throw new Error('백업 파일 형식이 아닙니다');
      const ok = await askConfirm({
        title: '백업 불러오기',
        message: `차량 ${obj.cars.length}대 · 기록 ${obj.records.length}건으로 현재 데이터를 바꿉니다.\n지금 데이터는 이 기기에서 사라지니 필요한 경우 먼저 백업하세요.`,
        okText: '불러오기',
      });
      if (!ok) return;
      state.data = normalizeData(obj);
      buildIndex();
      persist();
      renderAll();
      toast('백업을 불러왔습니다');
    } catch (err) {
      toast(`불러오지 못했습니다: ${err.message}`);
    }
  }

  async function resetToEmpty(reason) {
    const ok = await askConfirm({
      title: '빈 장부로 초기화',
      message: `${reason}\n등록된 차량과 모든 기록이 삭제되며 되돌릴 수 없습니다. 필요하면 먼저 JSON 백업을 받아 두세요.`,
      okText: '초기화',
      danger: true,
    });
    if (!ok) return;
    state.data = emptyData();
    state.filter = 'all';
    buildIndex();
    persist();
    renderAll();
    toast('빈 장부로 초기화했습니다');
  }

  async function loadSample() {
    const ok = await askConfirm({
      title: '샘플 데이터 불러오기',
      message: '지금 데이터를 가상의 샘플(3개 단지 · 12대)로 바꿉니다.\n실제 기록이 있다면 먼저 JSON 백업을 받아 두세요.',
      okText: '불러오기',
    });
    if (!ok) return;
    state.data = buildSampleData();
    state.filter = 'all';
    buildIndex();
    persist();
    renderAll();
    toast('샘플 데이터를 불러왔습니다');
  }

  /* ---------------- 화면 전환 ---------------- */
  function setView(view) {
    const meta = {
      today: ['TODAY', '오늘 현장'],
      settle: ['SETTLEMENT', '월말 정산'],
      cars: ['CUSTOMERS', '차량·고객'],
      settings: ['SETTINGS', '설정·백업'],
    };
    if (!meta[view]) return;
    state.view = view;
    $$('.view').forEach((v) => v.classList.toggle('is-active', v.dataset.view === view));
    $$('.nav-item, .tab-item').forEach((b) => {
      const on = b.dataset.view === view;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-current', on ? 'page' : 'false');
    });
    $('#pageEyebrow').textContent = meta[view][0];
    $('#pageTitle').textContent = meta[view][1];
    document.title = `${meta[view][1]} · 출장세차 정산`;
    window.scrollTo(0, 0);
  }

  /* ---------------- 이벤트 ---------------- */
  function bindEvents() {
    $$('.nav-item, .tab-item').forEach((btn) => {
      btn.addEventListener('click', () => setView(btn.dataset.view));
    });

    $$('.date-row [data-date-step]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.date = shiftDate(state.date, Number(btn.dataset.dateStep));
        renderToday();
      });
    });
    $('#btnToday').addEventListener('click', () => {
      state.date = todayKey();
      renderToday();
    });

    $('#complexChips').addEventListener('click', (e) => {
      const chip = e.target.closest('[data-filter]');
      if (!chip) return;
      state.filter = chip.dataset.filter;
      renderToday();
    });

    $('#todayList').addEventListener('click', (e) => {
      const addBtn = e.target.closest('[data-open-add]');
      if (addBtn) { openCarDialog(null); return; }
      const btn = e.target.closest('[data-act]');
      if (!btn) return;
      handleTodayAction(btn.dataset.car, btn.dataset.act);
    });

    $('#btnStartEmpty').addEventListener('click', () => {
      resetToEmpty('체험용 샘플 데이터를 모두 지우고 내 장부로 시작합니다.');
    });
    $('#btnDismissSample').addEventListener('click', () => {
      state.bannerDismissed = true;
      $('#sampleBanner').hidden = true;
    });

    $$('.month-row [data-month-step]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.month = shiftMonth(state.month, Number(btn.dataset.monthStep));
        renderSettle();
      });
    });
    const onMonthChange = (e) => {
      if (/^\d{4}-\d{2}$/.test(e.target.value)) {
        state.month = e.target.value;
        renderSettle();
      }
    };
    $('#monthPicker').addEventListener('change', onMonthChange);
    $('#monthPicker').addEventListener('input', onMonthChange);
    $('#btnThisMonth').addEventListener('click', () => {
      state.month = currentYM();
      renderSettle();
    });

    $('#btnCsv').addEventListener('click', exportCsv);
    $('#btnCsvTop').addEventListener('click', exportCsv);

    $('#btnAddCar').addEventListener('click', () => openCarDialog(null));
    $('#carManageList').addEventListener('click', (e) => {
      const addBtn = e.target.closest('[data-open-add]');
      if (addBtn) { openCarDialog(null); return; }
      const edit = e.target.closest('[data-edit]');
      if (edit) { openCarDialog(edit.dataset.edit); return; }
      const del = e.target.closest('[data-del]');
      if (del) deleteCar(del.dataset.del);
    });
    $('#carSearch').addEventListener('input', (e) => {
      state.search = e.target.value;
      renderCars();
    });

    $('#rateTypeGroup').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-rate-type]');
      if (btn) setRateType(btn.dataset.rateType);
    });
    $('#carForm').addEventListener('submit', submitCar);
    $$('#carDialog [data-close]').forEach((b) => b.addEventListener('click', () => $('#carDialog').close()));

    $('#confirmOk').addEventListener('click', () => {
      $('#confirmDialog').close();
      settleConfirm(true);
    });
    $('#confirmCancel').addEventListener('click', () => {
      $('#confirmDialog').close();
      settleConfirm(false);
    });
    $('#confirmDialog').addEventListener('close', () => settleConfirm(false));
    $('#confirmDialog').addEventListener('cancel', () => settleConfirm(false));

    $('#setPct').addEventListener('change', (e) => {
      const v = clamp(Math.round(num(e.target.value, 60)), 0, 100);
      state.data.settings.mySharePct = v;
      persist();
      renderAll();
    });
    $('#setWithhold').addEventListener('change', (e) => {
      state.data.settings.withhold = e.target.checked;
      persist();
      renderAll();
    });
    $('#setWithholdPct').addEventListener('change', (e) => {
      const v = clamp(num(e.target.value, 3.3), 0, 30);
      state.data.settings.withholdPct = Math.round(v * 10) / 10;
      persist();
      renderAll();
    });

    $('#btnExportJson').addEventListener('click', exportJson);
    $('#btnImportJson').addEventListener('click', () => $('#importFile').click());
    $('#importFile').addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      if (file) importJson(file);
      e.target.value = '';
    });
    $('#btnLoadSample').addEventListener('click', loadSample);
    $('#btnReset').addEventListener('click', () => {
      resetToEmpty('내 장부를 빈 상태로 초기화합니다.');
    });
  }

  /* ---------------- 시작 ---------------- */
  function initData() {
    let raw = null;
    try { raw = localStorage.getItem(STORAGE_KEY); } catch (err) { raw = null; }

    if (raw) {
      try {
        state.data = normalizeData(JSON.parse(raw));
      } catch (err) {
        try { localStorage.setItem(`${STORAGE_KEY}.broken`, raw); } catch (e) { /* ignore */ }
        state.data = emptyData();
        toast('저장된 데이터를 읽지 못해 새로 시작합니다. 기존 값은 따로 보관했습니다.');
      }
    } else {
      state.data = buildSampleData();
    }
    buildIndex();
    if (!raw) persist();
  }

  function registerSW() {
    if (!('serviceWorker' in navigator)) return;
    if (!/^https?:$/.test(location.protocol)) return;
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => { /* offline cache is optional */ });
    });
  }

  function init() {
    initData();
    bindEvents();
    renderAll();
    setView('today');
    registerSW();
  }

  init();
})();
