/* 농구 전용(/bball/) — NBA · KBL 남농 · WKBL 여농 독립 경량 PWA
   데이터: ./data.js (window.BB_DATA — 4방통계 hub NB_DATA에서 NBA·KBL·WKBL만 추출)
   저장: 복기 태그 localStorage['bball_reviews_v1'] / 화면 상태는 sessionStorage */
(function () {
  'use strict';

  var REVIEW_KEY = 'bball_reviews_v1';
  var SESSION_KEY = 'bball_session_v1';
  var LEAGUES = ['NBA', 'KBL', 'WKBL'];
  var LG_LABEL = { NBA: 'NBA', KBL: 'KBL 남농', WKBL: 'WKBL 여농' };

  /* 일정 칩 — 예상 득점 보정치(점)와 피로도(0~100) */
  var CHIPS = [
    { id: 'rest2', label: '2일+ 휴식', short: '2일+ 휴식', adj: 0, fatigue: 0, tone: 'ok' },
    { id: 'rest1', label: '1일 휴식', short: '1일 휴식', adj: -0.5, fatigue: 15, tone: 'mild' },
    { id: 'b2b', label: 'B2B', short: 'B2B', adj: -2.5, fatigue: 70, tone: 'high' },
    { id: 'road3', label: '원정 3연전', short: '원정 3연전', adj: -3.5, fatigue: 90, tone: 'max' }
  ];

  /* NB_DATA로 실제 계산하는 비교 행 */
  var AUTO_ROWS = [
    { key: 'pts', label: '평균 득점', sub: '높을수록↑' },
    { key: 'opp', label: '평균 실점', sub: '낮을수록↑' },
    { key: 'tot', label: '평균 총점', sub: '높을수록↑' },
    { key: 'ovr', label: '오버율', sub: '높을수록 오버↑' },
    { key: 'dev', label: '기준 대비', sub: '+오버 · −언더' }
  ];

  /* NB_DATA에 없는 값 — 수동 입력 전에는 '데이터 수집 전' */
  var MANUAL_ROWS = [
    { key: 'ortg', label: '공격력', sub: 'ORtg' },
    { key: 'drtg', label: '수비력', sub: 'DRtg' },
    { key: 'pace', label: '페이스', sub: 'Pace' },
    { key: 'tp3', label: '3점 시도율', sub: '%' },
    { key: 'ft', label: '자유투 비율', sub: '%' },
    { key: 'tov', label: '턴오버율', sub: '%' }
  ];

  /* ---------------- 데이터 인덱스 ---------------- */
  function getData() {
    return (typeof window !== 'undefined' && window.BB_DATA) ? window.BB_DATA : {};
  }
  function normTeam(t) { return String(t === null || t === undefined ? '' : t).replace(/\s+/g, ''); }
  function parseScore(sc) {
    if (!sc) return null;
    var p = String(sc).split(':');
    if (p.length !== 2) return null;
    var h = Number(p[0]), a = Number(p[1]);
    if (!isFinite(h) || !isFinite(a)) return null;
    return { h: h, a: a };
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
  function handiVal(v) {
    if (v === '' || v === null || v === undefined) return null;
    if (String(v).trim() === '') return null;
    return num(v);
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
      if (tot !== null && !isFinite(tot)) tot = ps ? ps.h + ps.a : null;
      return {
        dt: String(r[0] || ''), h: normTeam(r[1]), a: normTeam(r[2]),
        line: line, uodd: uodd, oodd: oodd, sc: sc, ps: ps, tot: tot, ou: String(r[8] || '')
      };
    });
    var setT = {};
    rows.forEach(function (r) { if (r.h) setT[r.h] = 1; if (r.a) setT[r.a] = 1; });
    var teams = Object.keys(setT).sort(function (a, b) { return a.localeCompare(b, 'ko'); });
    var fin = rows.filter(function (r) { return !!r.ps; });
    var hs = 0, as = 0, ov = 0, un = 0, dv = 0, dvn = 0;
    fin.forEach(function (r) {
      hs += r.ps.h; as += r.ps.a;
      if (r.ou === 'O') ov++;
      else if (r.ou === 'U' || r.ou === 'U3') un++;
      if (r.line > 0 && r.tot !== null && (r.ou === 'O' || r.ou === 'U')) { dv += r.tot - r.line; dvn++; }
    });
    var meta = {
      teams: teams, rows: rows, fin: fin,
      nFin: fin.length, nPending: rows.length - fin.length,
      homeAvg: fin.length ? hs / fin.length : 0,
      awayAvg: fin.length ? as / fin.length : 0,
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
      return { n: 0, totalAtVenue: all.length, pts: null, opp: null, tot: null, ov: 0, un: 0, overRate: null, dev: null, wins: 0, losses: 0 };
    }
    var sp = 0, so = 0, st = 0, ov = 0, un = 0, dv = 0, dvn = 0, w = 0, l = 0;
    list.forEach(function (r) {
      var own = venue === 'H' ? r.ps.h : r.ps.a;
      var opp = venue === 'H' ? r.ps.a : r.ps.h;
      sp += own; so += opp; st += r.ps.h + r.ps.a;
      if (r.ou === 'O') ov++;
      else if (r.ou === 'U' || r.ou === 'U3') un++;
      if (r.line > 0 && (r.ou === 'O' || r.ou === 'U')) { dv += (r.ps.h + r.ps.a) - r.line; dvn++; }
      if (own > opp) w++; else if (own < opp) l++;
    });
    return {
      n: n, totalAtVenue: all.length,
      pts: sp / n, opp: so / n, tot: st / n,
      ov: ov, un: un, overRate: (ov + un) ? ov / (ov + un) : null,
      dev: dvn ? dv / dvn : null, wins: w, losses: l
    };
  }

  /* 팀 성향 4분류 (축구 전력 탭과 같은 방식): 홈/원정별 공격지표 vs 수비지표 */
  function classify(lg, team) {
    var m = idx(lg);
    var h = teamVenue(lg, team, 'H');
    var a = teamVenue(lg, team, 'A');
    var side = function (s, venue) {
      if (!s.n || s.pts === null) return '-';
      var Lp = venue === 'H' ? m.homeAvg : m.awayAvg;
      var Lopp = venue === 'H' ? m.awayAvg : m.homeAvg;
      var att = Lp ? s.pts / Lp : 0;
      var dfn = s.opp > 0 ? Lopp / s.opp : 0;
      if (Math.abs(att - dfn) > 1e-9) return att > dfn ? '공' : '수';
      if (s.overRate !== null && m.overRate !== null) return s.overRate > m.overRate ? '공' : '수';
      return '공';
    };
    var hc = side(h, 'H'), ac = side(a, 'A');
    return {
      home: hc, away: ac, h: h, a: a,
      label: (hc === '-' ? '홈-' : '홈' + hc) + ' · ' + (ac === '-' ? '원-' : '원' + ac)
    };
  }

  /* 보정 전 기대 득점: 자기 공격력(해당 홈/원정) + 상대 수비력(해당 원정/홈) 평균, 4경기 리그평균 회귀 */
  function expected(lg, home, away) {
    var m = idx(lg);
    var K = 4;
    var hs = teamVenue(lg, home, 'H');
    var as = teamVenue(lg, away, 'A');
    var shrink = function (avg, n, prior) {
      if (!n || avg === null) return prior;
      return (avg * n + prior * K) / (n + K);
    };
    var hOwn = shrink(hs.pts, hs.n, m.homeAvg);
    var aAllow = shrink(as.opp, as.n, m.homeAvg);
    var homeBase = (hOwn + aAllow) / 2;
    var aOwn = shrink(as.pts, as.n, m.awayAvg);
    var hAllow = shrink(hs.opp, hs.n, m.awayAvg);
    var awayBase = (aOwn + hAllow) / 2;
    return {
      homeBase: homeBase, awayBase: awayBase,
      homeN: hs.n, awayN: as.n, k: K,
      homePtsAvg: hs.pts, awayPtsAvg: as.pts, homeOppAvg: hs.opp, awayOppAvg: as.opp
    };
  }

  function chipById(id) {
    for (var i = 0; i < CHIPS.length; i++) if (CHIPS[i].id === id) return CHIPS[i];
    return null;
  }
  function chipName(chip, isHome) {
    if (!chip) return '';
    if (chip.id === 'b2b') return isHome ? 'B2B' : 'B2B 원정';
    if (chip.id === 'road3') return isHome ? '원정 3연전(직전)' : '원정 3연전';
    return chip.label;
  }

  function computeModel(st) {
    var base = expected(st.lg, st.home, st.away);
    var hc = chipById(st.hChip), ac = chipById(st.aChip);
    var hAdj = hc ? hc.adj : 0, aAdj = ac ? ac.adj : 0;
    var homeExp = base.homeBase + hAdj;
    var awayExp = base.awayBase + aAdj;
    var sum = homeExp + awayExp;
    var diff = homeExp - awayExp;
    var openLine = lineVal(st.openLine), curLine = lineVal(st.curLine);
    var refLine = curLine !== null ? curLine : openLine;
    var lineDelta = (openLine !== null && curLine !== null) ? curLine - openLine : null;
    var vsLine = refLine !== null ? sum - refLine : null;
    var handi = handiVal(st.handi);
    var out = {
      homeBase: base.homeBase, awayBase: base.awayBase,
      homeN: base.homeN, awayN: base.awayN,
      hChip: hc, aChip: ac, hAdj: hAdj, aAdj: aAdj,
      homeExp: homeExp, awayExp: awayExp, sum: sum, diff: diff,
      openLine: openLine, curLine: curLine, refLine: refLine,
      lineDelta: lineDelta, vsLine: vsLine, handi: handi
    };
    out.ou = ouVerdict(vsLine);
    out.handiV = handiVerdict(handi);
    out.garbage = garbageVerdict(diff, handi);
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
  function fmtHandi(h) { return (Number(h) > 0 ? '+' : '') + Number(h).toFixed(1); }
  function handiVerdict(h) {
    if (h === null || h === undefined || !isFinite(h)) {
      return { key: 'none', label: '핸디 입력 전', tone: 'gray', short: '입력 전', detail: '핸디를 넣으면 1.5~4.5 노이즈 / 5.5↑ 선별을 가립니다' };
    }
    var a = Math.abs(h);
    if (a < 1.5) {
      return { key: 'low', label: '접전 패스', tone: 'gray', short: '접전 패스', detail: fmtHandi(h) + ' (1.5 미만 · 초접전 패스)' };
    }
    if (a <= 4.5) {
      return { key: 'noise', label: '노이즈 패스', tone: 'gray', short: '노이즈 패스', detail: fmtHandi(h) + ' (노이즈 1.5~4.5 제외 통과)' };
    }
    if (a < 5.5) {
      return { key: 'edge', label: '경계 보류', tone: 'amber', short: '경계 보류', detail: fmtHandi(h) + ' (5.0 경계 · 5.5↑ 아님)' };
    }
    return { key: 'ok', label: '선별 통과', tone: 'green', short: '5.5↑ 통과', detail: fmtHandi(h) + ' (노이즈 1.5~4.5 제외 통과)' };
  }
  function garbageVerdict(diff, h) {
    var gapScore = Math.abs(diff || 0);
    var gapHandi = (h !== null && h !== undefined && isFinite(h)) ? Math.abs(h) : 0;
    var gap = Math.max(gapScore, gapHandi);
    if (gap >= 12) {
      return { key: 'warn', label: '주의', tone: 'amber', gap: gap, detail: '점수차 ' + gap.toFixed(1) + '점↑ 예상 → 4Q 주전 이탈 시 언더↑' };
    }
    if (gap >= 8) {
      return { key: 'watch', label: '관찰', tone: 'gray', gap: gap, detail: '점수차 ' + gap.toFixed(1) + '점 예상 → 4Q 흐름 확인' };
    }
    return { key: 'ok', label: '안정', tone: 'green', gap: gap, detail: '예상 점수차 ' + gapScore.toFixed(1) + '점 (12점 미만)' };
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
    /* 두 값의 상대 차이에 비례한 좌우 대칭 막대 — 차이가 작으면 막대도 비슷하게 */
    var base = Math.max(Math.abs(a), Math.abs(b), 1);
    var rel = Math.abs(a - b) / base;
    var d = Math.max(2, Math.min(40, Math.round(rel * 500)));
    return a > b ? [50 + d, 50 - d] : [50 - d, 50 + d];
  }

  /* ---------------- 상태 ---------------- */
  var S = { lg: 'NBA', home: '', away: '', hChip: '', aChip: '', openLine: '', curLine: '', handi: '' };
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
          openLine: o.s.openLine || '', curLine: o.s.curLine || '', handi: o.s.handi || ''
        };
        manualMap = (o.manual && typeof o.manual === 'object') ? o.manual : {};
        return;
      }
    }
    var d = pickDefault('NBA');
    S = { lg: 'NBA', home: d.home, away: d.away, hChip: '', aChip: '', openLine: '', curLine: d.curLine, handi: '' };
    manualMap = {};
  }
  function manualOf(lg, team, create) {
    var k = lg + '|' + team;
    if (!manualMap[k] && create) manualMap[k] = {};
    return manualMap[k] || {};
  }

  /* ---------------- 렌더 ---------------- */
  function el(id) { return document.getElementById(id); }

  function tendHtml(cls) {
    var a = cls.home, b = cls.away;
    var h = a === '-' ? '<span class="tend none">홈-</span>' : '<span class="tend ' + (a === '공' ? 'att' : 'def') + '">홈' + a + '</span>';
    var w = b === '-' ? '<span class="tend none">원-</span>' : '<span class="tend ' + (b === '공' ? 'att' : 'def') + '">원' + b + '</span>';
    return h + ' ' + w;
  }

  function expBlock(exp, chip, isHome) {
    var tag;
    if (!chip) {
      tag = '<span class="chip-tag none">일정 미입력 · 보정 0.0</span>';
    } else {
      tag = '<span class="chip-tag ' + chip.tone + '">' + escHtml(chipName(chip, isHome)) + ' · 보정 ' + signed(chip.adj) + '<br>피로 ' + chip.fatigue + '/100</span>';
    }
    return '<div class="exp-main"><span>예상</span><b>' + exp.toFixed(1) + '</b><span>점</span></div>' + tag;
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
    var hCls = classify(S.lg, S.home);
    var aCls = classify(S.lg, S.away);
    var hSt = hCls.h, aSt = aCls.a;

    el('home-tend').innerHTML = tendHtml(hCls) +
      '<div class="side-stat">홈 최근 ' + hSt.n + 'G ' + hSt.wins + '승' + hSt.losses + '패 · ' +
      (hSt.pts !== null ? hSt.pts.toFixed(1) + '득 ' + hSt.opp.toFixed(1) + '실' : '기록 없음') + '</div>';
    el('away-tend').innerHTML = tendHtml(aCls) +
      '<div class="side-stat">원정 최근 ' + aSt.n + 'G ' + aSt.wins + '승' + aSt.losses + '패 · ' +
      (aSt.pts !== null ? aSt.pts.toFixed(1) + '득 ' + aSt.opp.toFixed(1) + '실' : '기록 없음') + '</div>';
    el('home-exp').innerHTML = expBlock(md.homeExp, md.hChip, true);
    el('away-exp').innerHTML = expBlock(md.awayExp, md.aChip, false);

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

    /* 예상 합/차 박스 */
    var expSumEl = el('exp-sum');
    expSumEl.textContent = md.sum.toFixed(1) + ' / ' + signed(md.diff);
    expSumEl.className = 'box-v ' + (md.ou.key === 'over' ? 'o' : (md.ou.key === 'under' ? 'u' : (md.ou.key === 'even' ? 'even' : '')));
    var ouTxt;
    if (md.ou.key === 'over') ouTxt = '오버 1차 우세';
    else if (md.ou.key === 'under') ouTxt = '언더 1차 우세';
    else if (md.ou.key === 'even') ouTxt = '박빙 · 언오 패스';
    else ouTxt = '기준 라인 입력 전';
    var expOuEl = el('exp-ou');
    expOuEl.textContent = ouTxt;
    expOuEl.className = 'box-sub' + (md.ou.key === 'over' ? ' alert' : '');

    /* 핸디 박스 */
    var hv = md.handiV, gv = md.garbage;
    var sumHandiEl = el('sum-handi');
    sumHandiEl.textContent = md.handi === null ? '핸디 입력 전' : (fmtHandi(md.handi) + ' (' + hv.short + ')');
    el('sum-handi-sub').textContent = '가비지 타임 ' + gv.label + (md.handi === null ? ' · 핸디 입력 전' : '');
  }

  function autoFmt(key, v) {
    if (v === null || v === undefined || !isFinite(v)) return '—';
    if (key === 'pts' || key === 'opp' || key === 'tot') return v.toFixed(1);
    if (key === 'ovr') return Math.round(v) + '%';
    if (key === 'dev') return signed(v);
    return String(v);
  }

  function renderMatrix() {
    var hSt = teamVenue(S.lg, S.home, 'H');
    var aSt = teamVenue(S.lg, S.away, 'A');
    el('mx-home-name').textContent = S.home + ' (홈)';
    el('mx-away-name').textContent = S.away + ' (원정)';
    var metaEl = el('mx-meta');
    if (metaEl) metaEl.textContent = '홈 ' + hSt.n + 'G · 원정 ' + aSt.n + 'G (최근 최대 10G)';

    var autoVals = {
      pts: [hSt.pts, aSt.pts],
      opp: [hSt.opp, aSt.opp],
      tot: [hSt.tot, aSt.tot],
      ovr: [hSt.overRate !== null ? hSt.overRate * 100 : null, aSt.overRate !== null ? aSt.overRate * 100 : null],
      dev: [hSt.dev, aSt.dev]
    };
    var html = '';
    AUTO_ROWS.forEach(function (row) {
      var v = autoVals[row.key];
      var a = v[0], b = v[1];
      var w = barWidths(a, b);
      var clsA = (row.key === 'dev' && a !== null) ? (a >= 0 ? ' pos' : ' neg') : '';
      var clsB = (row.key === 'dev' && b !== null) ? (b >= 0 ? ' pos' : ' neg') : '';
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
        '<div class="mx-label">' + row.label + '<small class="' + (any ? '' : 'manual-empty') + '" data-ms="' + row.key + '">' + row.sub + ' · ' + (any ? '수동 입력값' : '데이터 수집 전') + '</small></div>' +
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
        sm.textContent = row.sub + ' · ' + (any ? '수동 입력값' : '데이터 수집 전');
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
    var ouB = el('f-ou-badge'), ouD = el('f-ou-detail');
    ouB.textContent = md.ou.label;
    ouB.className = 'f-badge ' + md.ou.tone;
    ouD.textContent = md.vsLine === null
      ? '예상합 ' + md.sum.toFixed(1) + ' · 기준선 입력 전'
      : '예상합 ' + md.sum.toFixed(1) + ' vs 기준 ' + md.refLine.toFixed(1) + ' (차 ' + signed(md.vsLine) + ')';

    var hv = md.handiV;
    el('f-handi-badge').textContent = hv.label;
    el('f-handi-badge').className = 'f-badge ' + hv.tone;
    el('f-handi-detail').textContent = hv.detail;

    var gv = md.garbage;
    el('f-garbage-badge').textContent = gv.label;
    el('f-garbage-badge').className = 'f-badge ' + gv.tone;
    el('f-garbage-detail').textContent = gv.detail;

    var lv = md.lineMove;
    el('f-line-badge').textContent = lv.label;
    el('f-line-badge').className = 'f-badge ' + lv.tone;
    el('f-line-detail').textContent = lv.detail;

    var oEl = el('open-line'), cEl = el('cur-line'), hEl = el('handi-in');
    if (oEl && document.activeElement !== oEl) oEl.value = S.openLine || '';
    if (cEl && document.activeElement !== cEl) cEl.value = S.curLine || '';
    if (hEl && document.activeElement !== hEl) hEl.value = S.handi || '';
  }

  /* ---------------- 복기 태그 (localStorage['bball_reviews_v1']) ---------------- */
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

  /* ---------------- U/O 표 ---------------- */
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
      scHtml = r.sc + '<br><span class="sub">(' + (r.tot !== null ? r.tot : (r.ps.h + r.ps.a)) + ')</span>';
    } else {
      scHtml = '<span class="muted">예정</span>';
    }
    var pill;
    if (r.ou === 'O') pill = '<span class="uo-pill o">오버 O</span>';
    else if (r.ou === 'U' || r.ou === 'U3') pill = '<span class="uo-pill u">언더 U</span>';
    else if (r.ou === 'P') pill = '<span class="uo-pill p">적특</span>';
    else if (r.ou === 'CHK') pill = '<span class="uo-pill c">확인필요</span>';
    else if (!r.ps) pill = '<span class="uo-pill n">예정</span>';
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
    S.hChip = ''; S.aChip = ''; S.openLine = ''; S.handi = '';
    var m = idx(S.lg);
    var match = null;
    for (var i = 0; i < m.rows.length; i++) {
      var r = m.rows[i];
      if (r.h === S.home && r.a === S.away && r.line > 0 && !r.ps) { match = r; break; }
    }
    if (!match) {
      for (var j = 0; j < m.rows.length; j++) {
        var r2 = m.rows[j];
        if (r2.h === S.home && r2.a === S.away && r2.line > 0) { match = r2; break; }
      }
    }
    S.curLine = match ? String(match.line) : '';
    renderAll();
  }
  function swapTeams() {
    var t = S.home; S.home = S.away; S.away = t;
    var c = S.hChip; S.hChip = S.aChip; S.aChip = c;
    var h = handiVal(S.handi);
    if (h !== null) S.handi = (h === 0 ? '0' : String(-h));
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
      S = { lg: lg, home: d.home, away: d.away, hChip: '', aChip: '', openLine: '', curLine: d.curLine, handi: '' };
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
    el('handi-in').addEventListener('input', function (e) {
      S.handi = e.target.value;
      renderSummary(); renderFilters(); saveSession();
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

  var BB = {
    LEAGUES: LEAGUES, CHIPS: CHIPS, AUTO_ROWS: AUTO_ROWS, MANUAL_ROWS: MANUAL_ROWS,
    normTeam: normTeam, parseScore: parseScore, idx: idx, teamVenue: teamVenue,
    classify: classify, expected: expected, computeModel: computeModel,
    ouVerdict: ouVerdict, handiVerdict: handiVerdict, garbageVerdict: garbageVerdict,
    lineMoveVerdict: lineMoveVerdict, barWidths: barWidths, signed: signed, fmtHandi: fmtHandi
  };
  if (typeof window !== 'undefined') window.BB = BB;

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
