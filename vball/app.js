/* 배구 전용(/vball/) — KOVO 남배 · 여배 독립 경량 PWA
   데이터: ./data.js (window.VB_DATA — 4방통계 hub NB_DATA에서 KOVO남·KOVO여만 추출)
   저장: 복기 태그 localStorage['vball_reviews_v1'] / 화면 상태는 sessionStorage['vball_session_v1'] */
(function () {
  'use strict';

  var REVIEW_KEY = 'vball_reviews_v1';
  var SESSION_KEY = 'vball_session_v1';
  var LEAGUES = ['KOVO남', 'KOVO여'];
  var LG_LABEL = { 'KOVO남': 'KOVO 남배', 'KOVO여': 'KOVO 여배' };

  /* 분위기/특별 홈 체크 칩 — 통계 숫자는 바꾸지 않고 -1.5 억지 배팅 금지 경보만 켠다 */
  var CHIPS = [
    { id: 'normal', label: '정상', short: '정상', tone: 'ok', risk: false, note: '분위기 변수 없음' },
    { id: 'slump', label: '연패 늪', short: '연패 늪', tone: 'high', risk: true, note: '통계보다 분위기 먼저' },
    { id: 'trouble', label: '구단 악재·내분', short: '구단 악재·내분', tone: 'max', risk: true, note: '어수선 · 오버 추천 금지' },
    { id: 'special', label: '은퇴식·특별 홈', short: '은퇴식·특별 홈', tone: 'cyan', risk: true, note: '분위기 변수 · -1.5 금지' }
  ];

  /* NB_DATA로 실제 계산하는 비교 행 (홈팀=홈 최근 10G, 원정팀=원정 최근 10G) */
  var AUTO_ROWS = [
    { key: 'tot', label: '평균 총점', sub: '높을수록↑' },
    { key: 'ovr', label: '오버율', sub: '높을수록 오버↑' },
    { key: 'dev', label: '기준 대비', sub: '+오버 · −언더' },
    { key: 'shut', label: '셧아웃 비율', sub: '3-0 / 0-3' },
    { key: 'five', label: '풀세트 비율', sub: '5세트(3-2/2-3)' }
  ];

  /* NB_DATA에 없는 값 — 수동 입력 전에는 '수동 입력/수집 전' */
  var MANUAL_ROWS = [
    { key: 'atk', label: '공격성공률', sub: '%' },
    { key: 'err', label: '범실', sub: '개' },
    { key: 'blk', label: '블로킹', sub: '개' }
  ];

  /* ---------------- 데이터 인덱스 ---------------- */
  function getData() {
    return (typeof window !== 'undefined' && window.VB_DATA) ? window.VB_DATA : {};
  }
  function normTeam(t) { return String(t === null || t === undefined ? '' : t).replace(/\s+/g, ''); }
  function parseScore(sc) {
    if (!sc) return null;
    var p = String(sc).split(':');
    if (p.length !== 2) return null;
    var h = Number(p[0]), a = Number(p[1]);
    if (!isFinite(h) || !isFinite(a)) return null;
    return { h: h, a: a }; /* 세트 스코어 (홈 세트 : 원정 세트) */
  }
  function num(v) {
    if (v === '' || v === null || v === undefined) return null;
    var n = Number(String(v).replace(/\s+/g, ''));
    return isFinite(n) ? n : null;
  }
  function lineVal(v) {
    var n = num(v);
    return (n !== null && n > 0) ? n : null;
  }
  function signed(v) {
    var n = Number(v);
    if (Math.abs(n) < 0.05) n = 0;
    return (n > 0 ? '+' : '') + n.toFixed(1);
  }
  function escHtml(s) {
    return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function escAttr(s) { return escHtml(s); }

  var _cache = {};
  function idx(lg) {
    if (_cache[lg]) return _cache[lg];
    var raw = (getData()[lg] || []);
    var rows = raw.map(function (r) {
      var sc = r[6] ? String(r[6]) : '';
      var ps = parseScore(sc);
      var line = Number(r[3]) || 0;
      var uodd = Number(r[4]) || 0;
      var oodd = Number(r[5]) || 0;
      var tot = null;
      if (r[7] !== null && r[7] !== undefined && r[7] !== '') tot = Number(r[7]);
      else if (ps) tot = ps.h + ps.a;
      if (tot !== null && !isFinite(tot)) tot = null;
      var shut = !!ps && ((ps.h === 3 && ps.a === 0) || (ps.h === 0 && ps.a === 3));
      var five = !!ps && ((ps.h === 3 && ps.a === 2) || (ps.h === 2 && ps.a === 3));
      return {
        dt: String(r[0] || ''), h: normTeam(r[1]), a: normTeam(r[2]),
        line: line, uodd: uodd, oodd: oodd, sc: sc, ps: ps, tot: tot, ou: String(r[8] || ''),
        shut: shut, five: five
      };
    });
    var setT = {};
    rows.forEach(function (r) { if (r.h) setT[r.h] = 1; if (r.a) setT[r.a] = 1; });
    var teams = Object.keys(setT).sort(function (a, b) { return a.localeCompare(b, 'ko'); });
    var fin = rows.filter(function (r) { return !!r.ps; });
    var ts = 0, tn = 0, ov = 0, un = 0, dv = 0, dvn = 0;
    fin.forEach(function (r) {
      if (r.tot !== null) { ts += r.tot; tn++; }
      if (r.ou === 'O') ov++;
      else if (r.ou === 'U' || r.ou === 'U3') un++;
      if (r.line > 0 && r.tot !== null && (r.ou === 'O' || r.ou === 'U')) { dv += r.tot - r.line; dvn++; }
    });
    var meta = {
      teams: teams, rows: rows, fin: fin,
      nFin: fin.length, nPending: rows.length - fin.length,
      avgTotal: tn ? ts / tn : 0,
      overRate: (ov + un) ? ov / (ov + un) : null,
      avgDev: dvn ? dv / dvn : null
    };
    _cache[lg] = meta;
    return meta;
  }

  /* 팀의 해당 홈/원정 최근 경기(최대 10경기, 완료 경기만) 통계 */
  function teamVenue(lg, team, venue, limit) {
    limit = limit || 10;
    var m = idx(lg);
    var t = normTeam(team);
    var all = m.rows.filter(function (r) { return venue === 'H' ? r.h === t : r.a === t; });
    var list = m.fin.filter(function (r) { return venue === 'H' ? r.h === t : r.a === t; }).slice(0, limit);
    var n = list.length;
    if (!n) {
      return {
        n: 0, totalAtVenue: all.length, wins: 0, losses: 0, tot: null,
        ov: 0, un: 0, chk: 0, overRate: null, dev: null,
        shut: 0, five: 0, shutRate: null, fullRate: null, setDiff: null
      };
    }
    var st = 0, stn = 0, ov = 0, un = 0, chk = 0, dv = 0, dvn = 0, w = 0, l = 0, sd = 0, shut = 0, five = 0;
    list.forEach(function (r) {
      var own = venue === 'H' ? r.ps.h : r.ps.a;
      var opp = venue === 'H' ? r.ps.a : r.ps.h;
      if (r.tot !== null) { st += r.tot; stn++; }
      if (r.ou === 'O') ov++;
      else if (r.ou === 'U' || r.ou === 'U3') un++;
      else if (r.ou === 'CHK') chk++;
      if (r.line > 0 && r.tot !== null && (r.ou === 'O' || r.ou === 'U')) { dv += r.tot - r.line; dvn++; }
      if (own > opp) w++; else if (own < opp) l++;
      sd += (own - opp);
      if (r.shut) shut++;
      if (r.five) five++;
    });
    return {
      n: n, totalAtVenue: all.length, wins: w, losses: l,
      tot: stn ? st / stn : null,
      ov: ov, un: un, chk: chk, overRate: (ov + un) ? ov / (ov + un) : null,
      dev: dvn ? dv / dvn : null,
      shut: shut, five: five,
      shutRate: shut / n, fullRate: five / n,
      setDiff: sd / n
    };
  }

  function shrink(avg, n, prior, K) {
    if (avg === null || avg === undefined || !n) return prior;
    return (avg * n + prior * K) / (n + K);
  }

  /* 예상 총점 = 홈팀 홈 평균 총점·원정팀 원정 평균 총점을 리그 평균으로 4경기 회귀한 뒤 평균
     예상 세트차 = 홈팀 홈 세트득실 − 원정팀 원정 세트득실 (각각 0으로 4경기 회귀) / 2 */
  function expected(lg, home, away) {
    var m = idx(lg);
    var K = 4;
    var hs = teamVenue(lg, home, 'H');
    var as = teamVenue(lg, away, 'A');
    var hUsed = shrink(hs.tot, hs.n, m.avgTotal, K);
    var aUsed = shrink(as.tot, as.n, m.avgTotal, K);
    var sum = (hUsed + aUsed) / 2;
    var hd = shrink(hs.setDiff, hs.n, 0, K);
    var ad = shrink(as.setDiff, as.n, 0, K);
    var setDiff = (hd - ad) / 2;
    return {
      hUsed: hUsed, aUsed: aUsed, sum: sum, setDiff: setDiff,
      homeN: hs.n, awayN: as.n, k: K,
      homeTotAvg: hs.tot, awayTotAvg: as.tot
    };
  }

  function chipById(id) {
    for (var i = 0; i < CHIPS.length; i++) if (CHIPS[i].id === id) return CHIPS[i];
    return null;
  }

  function computeModel(st) {
    var base = expected(st.lg, st.home, st.away);
    var openLine = lineVal(st.openLine), curLine = lineVal(st.curLine);
    var refLine = curLine !== null ? curLine : openLine;
    var lineDelta = (openLine !== null && curLine !== null) ? curLine - openLine : null;
    var vsLine = refLine !== null ? base.sum - refLine : null;
    var hChip = chipById(st.hChip), aChip = chipById(st.aChip);
    var out = {
      hUsed: base.hUsed, aUsed: base.aUsed, sum: base.sum, setDiff: base.setDiff,
      homeN: base.homeN, awayN: base.awayN,
      hChip: hChip, aChip: aChip,
      openLine: openLine, curLine: curLine, refLine: refLine,
      lineDelta: lineDelta, vsLine: vsLine
    };
    out.ou = ouVerdict(vsLine);
    out.odds = oddsVerdict(st.winOdd);
    out.handiV = handiVerdict(hChip, aChip);
    out.lineMove = lineMoveVerdict(openLine, curLine);
    return out;
  }

  /* ---------------- 판정 규칙 ---------------- */
  function ouVerdict(vsLine) {
    if (vsLine === null || !isFinite(vsLine)) {
      return { key: 'none', label: '기준 입력 전', tone: 'gray', detail: '기준 라인을 입력하면 1차 필터가 켜집니다' };
    }
    if (Math.abs(vsLine) < 0.5) {
      return { key: 'even', label: '박빙 패스', tone: 'gray', detail: '기준 대비 ' + signed(vsLine) + ' → 언오 패스' };
    }
    if (vsLine > 0) {
      return { key: 'over', label: '오버 후보', tone: 'red', detail: '기준 대비 ' + signed(vsLine) + ' → 오버 1차 우세' };
    }
    return { key: 'under', label: '언더 후보', tone: 'blue', detail: '기준 대비 ' + signed(vsLine) + ' → 언더 1차 우세' };
  }

  /* 1강 셧아웃/언더 위험 체크 — 일반 승 배당 1.30 이하이면 초저배당 금지 + 3-0 언더 위험 */
  function oddsVerdict(v) {
    var n = num(v);
    if (n === null || n === 0) {
      return { key: 'none', tone: 'gray', label: '배당 입력 전', detail: '일반 승 배당 입력 전' };
    }
    if (n < 0) {
      return { key: 'invalid', tone: 'gray', label: '배당 확인', detail: '0보다 큰 배당을 입력하세요' };
    }
    if (n <= 1.0) {
      return { key: 'invalid', tone: 'gray', label: '배당 확인', detail: '1.01 이상 배당을 입력하세요' };
    }
    if (n <= 1.30) {
      return {
        key: 'ban', tone: 'red', label: '초저배당 금지 + 3-0 언더 위험',
        detail: '일반 승 ' + n.toFixed(2) + ' (1.30 이하) → 패스 · 핸디/언오버 1.60~1.95 검토'
      };
    }
    return {
      key: 'ok', tone: 'green', label: '초저배당 아님',
      detail: '일반 승 ' + n.toFixed(2) + ' (1.30 초과) → 3-0 셧아웃 시 언더 위험만 참고'
    };
  }

  /* 핸디 -1.5 똥줄 체크 — 위험 칩이 하나라도 체크되면 -1.5 억지 배팅 금지 */
  function handiVerdict(hChip, aChip) {
    var risk = [];
    if (hChip && hChip.risk) risk.push('홈 ' + hChip.label);
    if (aChip && aChip.risk) risk.push('원정 ' + aChip.label);
    if (risk.length) {
      return {
        key: 'ban', tone: 'red', label: '-1.5 억지 배팅 금지',
        detail: risk.join(' · ') + ' → -1.5 패스 · 일반 승/언오버 검토'
      };
    }
    if (hChip || aChip) {
      return {
        key: 'ok', tone: 'green', label: '억지 배팅 아님',
        detail: '위험 칩 없음 · -1.5는 1.5승 저배당 똥줄 구간이라 기본 패스'
      };
    }
    return {
      key: 'none', tone: 'gray', label: '분위기 칩 미입력',
      detail: '연패 늪 · 구단 악재·내분 · 은퇴식·특별 홈 체크 시 경보'
    };
  }

  function lineMoveVerdict(openLine, curLine) {
    if (openLine === null || curLine === null) {
      return { key: 'none', label: '라인 입력 전', tone: 'gray', delta: null, detail: '오프닝·현재 라인을 넣으면 ±3.0↑ 급변 경보가 켜집니다' };
    }
    var d = curLine - openLine;
    if (Math.abs(d) >= 3.0) {
      return { key: 'alert', label: '확인 필수', tone: 'red', delta: d, detail: '라인 ' + signed(d) + ' 이동 원인 확인 (결장 vs 자금)' };
    }
    return {
      key: 'ok', label: '이상 없음', tone: 'green', delta: d,
      detail: Math.abs(d) < 1e-9 ? '오프닝→현재 변동 없음' : '라인 ' + signed(d) + ' 변동 (3.0 미만)'
    };
  }

  function barWidths(a, b) {
    var hasA = (a !== null && a !== undefined && isFinite(a));
    var hasB = (b !== null && b !== undefined && isFinite(b));
    if (!hasA && !hasB) return [0, 0];
    if (!hasB) return [85, 0];
    if (!hasA) return [0, 85];
    if (Math.abs(a - b) < 1e-9) return [50, 50];
    var base = Math.max(Math.abs(a), Math.abs(b), 1);
    var rel = Math.abs(a - b) / base;
    var d = Math.max(2, Math.min(40, Math.round(rel * 500)));
    return a > b ? [50 + d, 50 - d] : [50 - d, 50 + d];
  }

  /* ---------------- 상태 ---------------- */
  var S = { lg: 'KOVO남', home: '', away: '', hChip: '', aChip: '', openLine: '', curLine: '', winOdd: '' };
  var manualMap = {};

  function pickDefault(lg) {
    var m = idx(lg);
    var row = null;
    for (var i = 0; i < m.rows.length; i++) {
      var r = m.rows[i];
      if (!r.ps && r.h && r.a) { row = r; break; }
    }
    if (!row) row = m.rows[0] || { h: '', a: '', line: 0 };
    return { home: row.h, away: row.a, curLine: row.line > 0 ? String(row.line) : '' };
  }
  function saveSession() {
    try {
      if (typeof sessionStorage === 'undefined') return;
      sessionStorage.setItem(SESSION_KEY, JSON.stringify({ s: S, manual: manualMap }));
    } catch (e) {}
  }
  function loadSession() {
    try {
      if (typeof sessionStorage === 'undefined') return null;
      var raw = sessionStorage.getItem(SESSION_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (e) { return null; }
  }
  function initState() {
    var o = loadSession();
    if (o && o.s && LEAGUES.indexOf(o.s.lg) >= 0) {
      var m = idx(o.s.lg);
      if (m.teams.indexOf(o.s.home) >= 0 && m.teams.indexOf(o.s.away) >= 0 && o.s.home !== o.s.away) {
        S = {
          lg: o.s.lg, home: o.s.home, away: o.s.away,
          hChip: o.s.hChip || '', aChip: o.s.aChip || '',
          openLine: o.s.openLine || '', curLine: o.s.curLine || '', winOdd: o.s.winOdd || ''
        };
        manualMap = (o.manual && typeof o.manual === 'object') ? o.manual : {};
        return;
      }
    }
    var d = pickDefault('KOVO남');
    S = { lg: 'KOVO남', home: d.home, away: d.away, hChip: '', aChip: '', openLine: '', curLine: d.curLine, winOdd: '' };
    manualMap = {};
  }
  function manualOf(lg, team, create) {
    var k = lg + '|' + team;
    if (!manualMap[k] && create) manualMap[k] = {};
    return manualMap[k] || {};
  }

  /* ---------------- 렌더 ---------------- */
  function el(id) { return document.getElementById(id); }
  /* 0~1 비율 → 반올림 % 문자열 */
  function pctTxt(v) { return (v === null || v === undefined || !isFinite(v)) ? '—' : Math.round(v * 100) + '%'; }

  function sideTendHtml(st, isHome) {
    if (!st.n) {
      return '<span class="tend none">' + (isHome ? '홈' : '원정') + ' 기록 없음</span>';
    }
    var side = isHome ? '홈' : '원정';
    return '<span class="tend ' + (isHome ? 'home' : 'away') + '">' + side + ' 최근 ' + st.n + 'G</span>' +
      '<span class="tend none">' + st.wins + '승 ' + st.losses + '패</span>' +
      '<span class="side-stat">평균 총점 ' + (st.tot !== null ? st.tot.toFixed(1) : '—') +
      ' · 셧아웃 ' + pctTxt(st.shutRate) + ' · 풀세트 ' + pctTxt(st.fullRate) + '</span>';
  }

  function expBlock(tot, chip, isHome) {
    var tag;
    if (!chip) {
      tag = '<span class="chip-tag none">분위기 미입력 · 통계 그대로</span>';
    } else {
      tag = '<span class="chip-tag ' + chip.tone + '">' + escHtml(chip.label) + ' · ' + escHtml(chip.note) + '</span>';
    }
    return '<div class="exp-main"><span>' + (isHome ? '홈 기준' : '원정 기준') + '</span><b>' + tot.toFixed(1) + '</b><span>점</span></div>' + tag;
  }

  function renderSelects() {
    var m = idx(S.lg);
    var hSel = el('home-sel'), aSel = el('away-sel');
    var opts = m.teams.map(function (t) {
      return '<option value="' + escAttr(t) + '">' + escHtml(t) + '</option>';
    }).join('');
    hSel.innerHTML = opts;
    aSel.innerHTML = opts;
    hSel.value = S.home;
    aSel.value = S.away;
    var tabs = document.querySelectorAll('.lg-tab');
    for (var i = 0; i < tabs.length; i++) {
      var on = tabs[i].getAttribute('data-lg') === S.lg;
      tabs[i].classList.toggle('active', on);
      tabs[i].setAttribute('aria-selected', on ? 'true' : 'false');
    }
  }

  function chipButtonsHtml(side) {
    var cur = side === 'home' ? S.hChip : S.aChip;
    return CHIPS.map(function (c) {
      var on = cur === c.id;
      return '<button type="button" class="chip ' + side + (on ? ' on' : '') + '" data-side="' + side + '" data-chip="' + c.id + '" aria-pressed="' + (on ? 'true' : 'false') + '">' + escHtml(c.label) + '</button>';
    }).join('');
  }
  function renderChips() {
    el('home-chips').innerHTML = chipButtonsHtml('home');
    el('away-chips').innerHTML = chipButtonsHtml('away');
  }

  function renderSummary() {
    var md = computeModel(S);
    var hSt = teamVenue(S.lg, S.home, 'H');
    var aSt = teamVenue(S.lg, S.away, 'A');

    el('home-tend').innerHTML = sideTendHtml(hSt, true);
    el('away-tend').innerHTML = sideTendHtml(aSt, false);
    el('home-exp').innerHTML = expBlock(md.hUsed, md.hChip, true);
    el('away-exp').innerHTML = expBlock(md.aUsed, md.aChip, false);

    /* 기준 라인 박스 */
    var lm = md.lineMove;
    var lineTxt;
    if (md.openLine === null && md.curLine === null) lineTxt = '오프닝·현재 입력 전';
    else if (md.openLine === null) lineTxt = '현재 ' + md.curLine.toFixed(1) + ' · 오프닝 입력 대기';
    else if (md.curLine === null) lineTxt = '오프닝 ' + md.openLine.toFixed(1) + ' · 현재 입력 대기';
    else {
      var d = md.lineDelta;
      lineTxt = signed(d) + ' ' + (d < 0 ? '하락' : (d > 0 ? '상승' : '변동 없음'));
      if (Math.abs(d) >= 3.0) lineTxt += ' ⚠ 급변';
    }
    var lineMoveEl = el('line-move');
    lineMoveEl.textContent = lineTxt;
    lineMoveEl.className = 'box-sub' + (lm.key === 'alert' ? ' alert' : '');
    var alertEl = el('line-alert');
    if (lm.key === 'alert') alertEl.removeAttribute('hidden');
    else alertEl.setAttribute('hidden', '');

    /* 예상 총점 / 세트차 박스 */
    var expSumEl = el('exp-sum');
    expSumEl.textContent = md.sum.toFixed(1) + ' / ' + signed(md.setDiff);
    expSumEl.className = 'box-v ' + (md.ou.key === 'over' ? 'o' : (md.ou.key === 'under' ? 'u' : (md.ou.key === 'even' ? 'even' : '')));
    var ouTxt;
    if (md.ou.key === 'over') ouTxt = '오버 1차 우세';
    else if (md.ou.key === 'under') ouTxt = '언더 1차 우세';
    else if (md.ou.key === 'even') ouTxt = '박빙 · 언오 패스';
    else ouTxt = '기준 라인 입력 전';
    var expOuEl = el('exp-ou');
    expOuEl.textContent = ouTxt;
    expOuEl.className = 'box-sub' + (md.ou.key === 'over' ? ' alert' : '');

    /* 셧아웃 · 풀세트 위험 박스 (두 팀 비율 평균) */
    var rates = [hSt.shutRate, aSt.shutRate].filter(function (v) { return v !== null && isFinite(v); });
    var fiveRates = [hSt.fullRate, aSt.fullRate].filter(function (v) { return v !== null && isFinite(v); });
    var avgOf = function (arr) { if (!arr.length) return null; return arr.reduce(function (x, y) { return x + y; }, 0) / arr.length; };
    var shAvg = avgOf(rates), fvAvg = avgOf(fiveRates);
    el('sum-set').textContent = (shAvg === null && fvAvg === null) ? '—' : ('셧 ' + pctTxt(shAvg) + ' · 5S ' + pctTxt(fvAvg));
    el('sum-set-sub').textContent = '홈 ' + pctTxt(hSt.shutRate) + ' · 원정 ' + pctTxt(aSt.shutRate) + ' (평균)';
  }

  function autoFmt(key, v) {
    if (v === null || v === undefined || !isFinite(v)) return '—';
    if (key === 'tot') return v.toFixed(1);
    if (key === 'dev') return signed(v);
    return Math.round(v) + '%';
  }

  function renderMatrix() {
    var hSt = teamVenue(S.lg, S.home, 'H');
    var aSt = teamVenue(S.lg, S.away, 'A');
    el('mx-home-name').textContent = S.home + ' (홈)';
    el('mx-away-name').textContent = S.away + ' (원정)';
    var metaEl = el('mx-meta');
    if (metaEl) metaEl.textContent = '홈 ' + hSt.n + 'G · 원정 ' + aSt.n + 'G (최근 최대 10G)';

    var autoVals = {
      tot: [hSt.tot, aSt.tot],
      ovr: [hSt.overRate !== null ? hSt.overRate * 100 : null, aSt.overRate !== null ? aSt.overRate * 100 : null],
      dev: [hSt.dev, aSt.dev],
      shut: [hSt.shutRate !== null ? hSt.shutRate * 100 : null, aSt.shutRate !== null ? aSt.shutRate * 100 : null],
      five: [hSt.fullRate !== null ? hSt.fullRate * 100 : null, aSt.fullRate !== null ? aSt.fullRate * 100 : null]
    };
    var html = '';
    AUTO_ROWS.forEach(function (row) {
      var v = autoVals[row.key];
      var a = v[0], b = v[1];
      var w = barWidths(a, b);
      var clsA = (row.key === 'dev' && a !== null) ? (a >= 0 ? ' pos' : ' neg') : (a === null ? ' na' : '');
      var clsB = (row.key === 'dev' && b !== null) ? (b >= 0 ? ' pos' : ' neg') : (b === null ? ' na' : '');
      html += '<div class="mx-row" data-key="' + row.key + '">' +
        '<div class="mx-val home' + clsA + '">' + autoFmt(row.key, a) + '</div>' +
        '<div class="mx-bar left"><div class="mx-fill home" style="width:' + w[0] + '%"></div></div>' +
        '<div class="mx-label">' + row.label + '<small>' + row.sub + '</small></div>' +
        '<div class="mx-bar right"><div class="mx-fill away" style="width:' + w[1] + '%"></div></div>' +
        '<div class="mx-val away' + clsB + '">' + autoFmt(row.key, b) + '</div>' +
        '</div>';
    });
    var mh = manualOf(S.lg, S.home), ma = manualOf(S.lg, S.away);
    MANUAL_ROWS.forEach(function (row) {
      var rawH = mh[row.key] || '', rawA = ma[row.key] || '';
      var nh = num(rawH), na = num(rawA);
      var w = barWidths(nh, na);
      var any = (nh !== null || na !== null);
      html += '<div class="mx-row" data-key="' + row.key + '" data-manual="1">' +
        '<div class="mx-val home manual"><input class="mx-in" data-side="home" data-key="' + row.key + '" inputmode="decimal" placeholder="—" value="' + escAttr(rawH) + '" aria-label="' + escAttr(S.home + ' ' + row.label) + '"></div>' +
        '<div class="mx-bar left"><div class="mx-fill home" data-bar="home-' + row.key + '" style="width:' + w[0] + '%"></div></div>' +
        '<div class="mx-label">' + row.label + '<small class="' + (any ? '' : 'manual-empty') + '" data-ms="' + row.key + '">' + (any ? '수동 입력값' : '수동 입력/수집 전') + '</small></div>' +
        '<div class="mx-bar right"><div class="mx-fill away" data-bar="away-' + row.key + '" style="width:' + w[1] + '%"></div></div>' +
        '<div class="mx-val away manual"><input class="mx-in" data-side="away" data-key="' + row.key + '" inputmode="decimal" placeholder="—" value="' + escAttr(rawA) + '" aria-label="' + escAttr(S.away + ' ' + row.label) + '"></div>' +
        '</div>';
    });
    el('mx-body').innerHTML = html;
  }

  function updateManualRows() {
    var mh = manualOf(S.lg, S.home), ma = manualOf(S.lg, S.away);
    MANUAL_ROWS.forEach(function (row) {
      var nh = num(mh[row.key]), na = num(ma[row.key]);
      var w = barWidths(nh, na);
      var bh = document.querySelector('[data-bar="home-' + row.key + '"]');
      var ba = document.querySelector('[data-bar="away-' + row.key + '"]');
      if (bh) bh.style.width = w[0] + '%';
      if (ba) ba.style.width = w[1] + '%';
      var sm = document.querySelector('[data-ms="' + row.key + '"]');
      if (sm) {
        var any = (nh !== null || na !== null);
        sm.textContent = any ? '수동 입력값' : '수동 입력/수집 전';
        sm.className = any ? '' : 'manual-empty';
      }
    });
  }
  function onManualInput(e) {
    var t = e.target;
    if (!t || !t.classList || !t.classList.contains('mx-in')) return;
    var side = t.getAttribute('data-side'), key = t.getAttribute('data-key');
    var team = side === 'home' ? S.home : S.away;
    var map = manualOf(S.lg, team, true);
    map[key] = t.value;
    saveSession();
    updateManualRows();
  }

  function renderFilters() {
    var md = computeModel(S);
    var hSt = teamVenue(S.lg, S.home, 'H');
    var aSt = teamVenue(S.lg, S.away, 'A');
    var shutTxt = '셧아웃 비율 홈 ' + pctTxt(hSt.shutRate) + ' · 원정 ' + pctTxt(aSt.shutRate);

    var od = md.odds;
    var ouB = el('f-odds-badge');
    ouB.textContent = od.label;
    ouB.className = 'f-badge multi ' + od.tone;
    var odD = el('f-odds-detail');
    if (od.key === 'none') odD.textContent = '일반 승 배당 입력 전 · ' + shutTxt;
    else if (od.key === 'invalid') odD.textContent = od.detail;
    else if (od.key === 'ban') odD.textContent = od.detail;
    else odD.textContent = od.detail + ' · ' + shutTxt;

    var hv = md.handiV;
    el('f-handi-badge').textContent = hv.label;
    el('f-handi-badge').className = 'f-badge multi ' + hv.tone;
    el('f-handi-detail').textContent = hv.detail;

    var oEl = el('open-line'), cEl = el('cur-line'), wEl = el('win-odd');
    if (oEl && document.activeElement !== oEl) oEl.value = S.openLine || '';
    if (cEl && document.activeElement !== cEl) cEl.value = S.curLine || '';
    if (wEl && document.activeElement !== wEl) wEl.value = S.winOdd || '';
  }

  /* ---------------- 복기 태그 (localStorage['vball_reviews_v1']) ---------------- */
  function loadReviews() {
    try {
      var raw = localStorage.getItem(REVIEW_KEY);
      var arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr : [];
    } catch (e) { return []; }
  }
  function saveReviews(arr) {
    try { localStorage.setItem(REVIEW_KEY, JSON.stringify(arr)); } catch (e) {}
  }
  function fmtTs(iso) {
    try {
      var d = new Date(iso);
      if (isNaN(d.getTime())) return '';
      var p2 = function (n) { return (n < 10 ? '0' : '') + n; };
      return (d.getMonth() + 1) + '.' + p2(d.getDate()) + ' ' + p2(d.getHours()) + ':' + p2(d.getMinutes());
    } catch (e) { return ''; }
  }
  function renderReviews() {
    var listEl = el('rev-list');
    if (!listEl) return;
    var list = loadReviews();
    if (!list.length) {
      listEl.innerHTML = '<div class="rev-empty">저장된 복기 태그가 없습니다. 경기 후 [적중/깡] + 주원인을 1줄로 남겨 보세요.</div>';
      return;
    }
    listEl.innerHTML = list.slice().reverse().map(function (it) {
      var ok = it.res !== '깡';
      var tag = '[' + (ok ? '적중' : '깡') + ']';
      var meta = (it.lg ? (LG_LABEL[it.lg] || it.lg) : '') +
        (it.home ? ' · ' + it.home + ' vs ' + it.away : '') +
        (it.ts ? ' · ' + fmtTs(it.ts) : '');
      return '<div class="rev-item">' +
        '<span class="rev-tag ' + (ok ? 'ok' : 'fail') + '">' + escHtml(tag) + '</span>' +
        '<span class="rev-body">' + escHtml(it.memo || '') + '<span class="rev-meta">' + escHtml(meta) + '</span></span>' +
        '<button type="button" class="rev-del" data-del="' + escAttr(it.id) + '" aria-label="복기 삭제">×</button>' +
        '</div>';
    }).join('');
  }
  function addReview() {
    var resEl = el('rev-res'), memoEl = el('rev-memo');
    if (!memoEl) return false;
    var memo = String(memoEl.value || '').trim();
    if (!memo) { memoEl.focus(); return false; }
    var list = loadReviews();
    list.push({
      id: String(Date.now()) + '-' + Math.floor(Math.random() * 1000),
      ts: new Date().toISOString(),
      res: resEl && resEl.value === '깡' ? '깡' : '적중',
      memo: memo.slice(0, 140),
      lg: S.lg, home: S.home, away: S.away
    });
    saveReviews(list);
    memoEl.value = '';
    renderReviews();
    return true;
  }

  /* ---------------- 최근 7경기 국내 베트맨 U/O 표 ---------------- */
  function uoRowHtml(r, focus) {
    var wl = '';
    if (r.ps && focus) {
      if (r.h === focus || r.a === focus) {
        var own = r.h === focus ? r.ps.h : r.ps.a;
        var opp = r.h === focus ? r.ps.a : r.ps.h;
        if (own > opp) wl = '<span class="wl w">승</span>';
        else if (own < opp) wl = '<span class="wl l">패</span>';
      }
    }
    var scHtml;
    if (r.ps) {
      var total = r.tot !== null ? r.tot : null;
      scHtml = escHtml(r.sc) + (total !== null ? '<br><span class="sub">(' + total + ')</span>' : '') +
        (r.shut ? '<br><span class="stag shut">셧</span>' : (r.five ? '<br><span class="stag five">5S</span>' : ''));
    } else {
      scHtml = '<span class="muted">결과 미반영</span>';
    }
    var pill;
    if (r.ou === 'O') pill = '<span class="uo-pill o">오버 O</span>';
    else if (r.ou === 'U' || r.ou === 'U3') pill = '<span class="uo-pill u">언더 U</span>';
    else if (r.ou === 'P') pill = '<span class="uo-pill p">적특</span>';
    else if (r.ou === 'CHK') pill = '<span class="uo-pill c">확인필요</span>';
    else if (!r.ps) pill = '<span class="uo-pill n">미반영</span>';
    else pill = '<span class="uo-pill n">미확인</span>';
    var lineTxt = r.line > 0
      ? (r.ou === 'CHK' ? '<span class="chk-num">' + r.line.toFixed(1) + '?</span>' : r.line.toFixed(1))
      : '-';
    var uCell = r.uodd > 0
      ? ((r.ou === 'U' || r.ou === 'U3') ? '<span class="hit-u">' + r.uodd.toFixed(2) + '</span>' : r.uodd.toFixed(2))
      : '-';
    var oCell = r.oodd > 0
      ? (r.ou === 'O' ? '<span class="hit-o">' + r.oodd.toFixed(2) + '</span>' : r.oodd.toFixed(2))
      : '-';
    return '<tr>' +
      '<td class="dt">' + (wl ? wl + '<br>' : '') + escHtml(r.dt) + '</td>' +
      '<td class="tm"' + (r.h === focus ? ' style="font-weight:900"' : '') + '>' + escHtml(r.h) + '</td>' +
      '<td class="tm"' + (r.a === focus ? ' style="font-weight:900"' : '') + '>' + escHtml(r.a) + '</td>' +
      '<td>' + lineTxt + '</td>' +
      '<td>' + scHtml + '</td>' +
      '<td>' + uCell + '</td>' +
      '<td>' + oCell + '</td>' +
      '<td>' + pill + '</td>' +
      '</tr>';
  }
  function tableBodyHtml(rows, focus, emptyMsg) {
    if (!rows.length) return '<tr class="empty-row"><td colspan="8">' + escHtml(emptyMsg) + '</td></tr>';
    return rows.map(function (r) { return uoRowHtml(r, focus); }).join('');
  }
  function sumRows(rows, focus) {
    var w = 0, l = 0, u = 0, o = 0, chk = 0, ls = 0, ln = 0;
    rows.forEach(function (r) {
      if (r.line > 0) { ls += r.line; ln++; }
      if (r.ou === 'O') o++;
      else if (r.ou === 'U' || r.ou === 'U3') u++;
      else if (r.ou === 'CHK') chk++;
      if (r.ps && focus) {
        var isH = r.h === focus, isA = r.a === focus;
        if (isH || isA) {
          var own = isH ? r.ps.h : r.ps.a, opp = isH ? r.ps.a : r.ps.h;
          if (own > opp) w++; else if (own < opp) l++;
        }
      }
    });
    return { w: w, l: l, u: u, o: o, chk: chk, avgLine: ln ? ls / ln : null, n: rows.length };
  }
  function sumLine(rows, focus) {
    var o = sumRows(rows, focus);
    var parts = ['총 ' + o.n + '경기'];
    if (focus && (o.w + o.l) > 0) parts.push(focus + ' ' + o.w + '승 ' + o.l + '패');
    parts.push('언더 ' + o.u);
    parts.push('오버 ' + o.o);
    if (o.chk) parts.push('확인필요 ' + o.chk);
    if (o.avgLine !== null) parts.push('평균 기준 ' + o.avgLine.toFixed(1));
    return parts.join(' · ');
  }
  function renderTables() {
    var m = idx(S.lg);
    var h2hAll = m.rows.filter(function (r) {
      return (r.h === S.home && r.a === S.away) || (r.h === S.away && r.a === S.home);
    });
    var h2h = h2hAll.slice(0, 7);
    var homeRows = m.rows.filter(function (r) { return r.h === S.home; }).slice(0, 7);
    var awayRows = m.rows.filter(function (r) { return r.a === S.away; }).slice(0, 7);

    el('h2h-title').textContent = '① 상대전적 · ' + S.home + ' vs ' + S.away;
    el('h2h-cnt').textContent = h2hAll.length + '경기' + (h2hAll.length > 7 ? ' (최근 7표시)' : '');
    el('h2h-body').innerHTML = tableBodyHtml(h2h, S.home, 'NB_DATA 범위 안에 두 팀의 맞대결 기록이 없습니다.');
    el('h2h-sum').textContent = h2hAll.length ? sumLine(h2h, S.home) : '맞대결 기록 없음';

    var hSt = teamVenue(S.lg, S.home, 'H');
    var aSt = teamVenue(S.lg, S.away, 'A');
    el('home-tbl-title').textContent = '② ' + S.home + ' 최근 7경기 (홈)';
    el('home-tbl-cnt').textContent = '홈 ' + hSt.n + 'G 완료';
    el('home-body').innerHTML = tableBodyHtml(homeRows, S.home, S.home + ' 홈 경기 기록이 없습니다.');
    el('home-sum').textContent = homeRows.length ? sumLine(homeRows, S.home) : '';

    el('away-tbl-title').textContent = '③ ' + S.away + ' 최근 7경기 (원정)';
    el('away-tbl-cnt').textContent = '원정 ' + aSt.n + 'G 완료';
    el('away-body').innerHTML = tableBodyHtml(awayRows, S.away, S.away + ' 원정 경기 기록이 없습니다.');
    el('away-sum').textContent = awayRows.length ? sumLine(awayRows, S.away) : '';
  }

  function renderAll() {
    renderSelects();
    renderChips();
    renderSummary();
    renderMatrix();
    renderFilters();
    renderTables();
    renderReviews();
    saveSession();
  }
  function renderComputed() {
    renderChips();
    renderSummary();
    renderFilters();
    saveSession();
  }

  /* ---------------- 이벤트 ---------------- */
  function onTeamChange(side, value) {
    if (!value) return;
    if (side === 'home') {
      if (value === S.away) S.away = S.home;
      S.home = value;
    } else {
      if (value === S.home) S.home = S.away;
      S.away = value;
    }
    S.hChip = ''; S.aChip = ''; S.openLine = ''; S.winOdd = '';
    var m = idx(S.lg);
    var match = null;
    for (var i = 0; i < m.rows.length; i++) {
      var r = m.rows[i];
      if (r.h === S.home && r.a === S.away && r.line > 0 && !r.ps) { match = r; break; }
    }
    S.curLine = match ? String(match.line) : '';
    renderAll();
  }
  function swapTeams() {
    var t = S.home; S.home = S.away; S.away = t;
    var c = S.hChip; S.hChip = S.aChip; S.aChip = c;
    renderAll();
  }
  function onChipClick(e) {
    var b = e.target && e.target.closest ? e.target.closest('.chip') : null;
    if (!b) return;
    var side = b.getAttribute('data-side'), id = b.getAttribute('data-chip');
    if (side === 'home') S.hChip = (S.hChip === id) ? '' : id;
    else S.aChip = (S.aChip === id) ? '' : id;
    renderComputed();
  }
  function bindEvents() {
    el('lg-tabs').addEventListener('click', function (e) {
      var b = e.target && e.target.closest ? e.target.closest('.lg-tab') : null;
      if (!b) return;
      var lg = b.getAttribute('data-lg');
      if (!lg || lg === S.lg || LEAGUES.indexOf(lg) < 0) return;
      var d = pickDefault(lg);
      S = { lg: lg, home: d.home, away: d.away, hChip: '', aChip: '', openLine: '', curLine: d.curLine, winOdd: '' };
      renderAll();
    });
    el('home-sel').addEventListener('change', function (e) { onTeamChange('home', e.target.value); });
    el('away-sel').addEventListener('change', function (e) { onTeamChange('away', e.target.value); });
    el('swap-btn').addEventListener('click', swapTeams);
    el('home-chips').addEventListener('click', onChipClick);
    el('away-chips').addEventListener('click', onChipClick);
    el('open-line').addEventListener('input', function (e) {
      S.openLine = e.target.value;
      renderSummary(); renderFilters(); saveSession();
    });
    el('cur-line').addEventListener('input', function (e) {
      S.curLine = e.target.value;
      renderSummary(); renderFilters(); saveSession();
    });
    el('win-odd').addEventListener('input', function (e) {
      S.winOdd = e.target.value;
      renderFilters(); saveSession();
    });
    el('mx-body').addEventListener('input', onManualInput);
    el('rev-save').addEventListener('click', addReview);
    el('rev-memo').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); addReview(); }
    });
    el('rev-list').addEventListener('click', function (e) {
      var b = e.target && e.target.closest ? e.target.closest('[data-del]') : null;
      if (!b) return;
      var id = b.getAttribute('data-del');
      saveReviews(loadReviews().filter(function (it) { return String(it.id) !== String(id); }));
      renderReviews();
    });
  }

  function init() {
    if (typeof document === 'undefined' || !document.getElementById || !el('home-sel')) return;
    initState();
    bindEvents();
    renderAll();
  }

  var VB = {
    LEAGUES: LEAGUES, CHIPS: CHIPS, AUTO_ROWS: AUTO_ROWS, MANUAL_ROWS: MANUAL_ROWS,
    normTeam: normTeam, parseScore: parseScore, idx: idx, teamVenue: teamVenue,
    expected: expected, computeModel: computeModel, ouVerdict: ouVerdict,
    oddsVerdict: oddsVerdict, handiVerdict: handiVerdict, lineMoveVerdict: lineMoveVerdict,
    barWidths: barWidths, signed: signed
  };
  if (typeof window !== 'undefined') window.VB = VB;

  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator && typeof window !== 'undefined') {
    window.addEventListener('load', function () {
      try { navigator.serviceWorker.register('./sw.js').catch(function () {}); } catch (e) {}
    });
  }

  if (typeof document !== 'undefined' && document.getElementById) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
  }
})();
