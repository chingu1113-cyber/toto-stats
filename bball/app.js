/* 농구 전용(/bball/) v3 — NBA · KBL 남농 · WKBL 여농 독립 경량 PWA
   데이터: ./data.js  (window.BB_DATA — 4방통계 hub NB_DATA에서 NBA·KBL·WKBL만 추출)
          ./stats.js (window.BB_STATS — ESPN 공개 API NBA 30팀 고급 지표·최근 10G 폼·KST 일정·샤프픽 자동 라인·해외 라인(ESPN odds))
   저장: 복기 태그 localStorage['bball_reviews_v1'] / 화면 상태는 sessionStorage
   v3: ① 국내 기준점·핸디 직접 수정 + ±0.5 + 자동 복귀(실시간 재계산)
       ② 컴퓨터 예상 스코어 모델 — NBA ORtg·DRtg·Pace·홈이점·일정·최근 폼 / KBL·WKBL NB_DATA 홈·원정 득실 + 리그 평균 보정
       ③ 정규분포 σ 기반 승리 확률·언/오 확률
       ④ 한국(베트맨) vs 해외(ESPN Draft Kings) 라인 비교 + |Δ|≥1.0 경보 + 미수집 리그 수동 비교 칸 */
(function () {
  'use strict';

  var REVIEW_KEY = 'bball_reviews_v1';
  var SESSION_KEY = 'bball_session_v1';
  var LEAGUES = ['NBA', 'KBL', 'WKBL'];
  var LG_LABEL = { NBA: 'NBA', KBL: 'KBL 남농', WKBL: 'WKBL 여농' };
  var DAY = 86400000;
  var GRACE_MS = 45 * 60 * 1000; /* 경기 시작 후 이 시간까지는 '진행 중'으로 보고 기본 매치업에 남긴다 */

  /* v3 모델 상수 */
  var HCA = 2.5;        /* 홈 어드밴티지(점) — 홈 +1.25 / 원정 −1.25 로 나눠 반영 */
  var FORM_W = 0.30;    /* NBA 최근 10G 폼 가중 */
  var FORM_MIN = 8;     /* 폼 표본이 이 경기 수보다 적으면 가중치를 비례 축소 */
  var SIGMA = {
    NBA: { total: 11.5, margin: 11.5 },
    KBL: { total: 11.0, margin: 10.5 },
    WKBL: { total: 11.0, margin: 10.5 }
  };
  var CMP_WARN = 1.0;   /* |Δ| ≥ 1.0 이면 배당/라인 차이 주의 */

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

  /* ESPN 공개 API 실제 집계 (NBA 30팀) — stats.js */
  var ADV_ROWS = [
    { key: 'ortg', label: '공격력', sub: 'ORtg · 높을수록↑' },
    { key: 'drtg', label: '수비력', sub: 'DRtg · 낮을수록↑' },
    { key: 'pace', label: '페이스', sub: '포제션/경기' },
    { key: 'tp3', label: '3점 시도율', sub: '3PA/FGA · %' },
    { key: 'fta', label: '자유투 비율', sub: 'FTA/FGA · %' },
    { key: 'tov', label: '턴오버율', sub: 'TOV · %' }
  ];

  /* ---------------- 데이터 인덱스 ---------------- */
  function getData() {
    return (typeof window !== 'undefined' && window.BB_DATA) ? window.BB_DATA : {};
  }
  function getStats() {
    return (typeof window !== 'undefined' && window.BB_STATS) ? window.BB_STATS : {};
  }
  function statsTeam(lg, team) {
    if (lg !== 'NBA') return null;
    var st = getStats();
    return (st.teams && st.teams[team]) ? st.teams[team] : null;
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

  /* ---------------- v3 숫자·정규분포 도우미 ---------------- */
  function numOrNull(v) {
    if (v === null || v === undefined) return null;
    var s = String(v).replace(/[−–—]/g, '-').replace(/＋/g, '+').replace(/\s+/g, '');
    if (s === '') return null;
    var n = Number(s);
    return isFinite(n) ? n : null;
  }
  function ovNum(v) { return (typeof v === 'number' && isFinite(v)) ? v : null; }
  function round1(v) { return Math.round(v * 10) / 10; }
  function erf(x) {
    var s = x < 0 ? -1 : 1;
    x = Math.abs(x);
    var t = 1 / (1 + 0.3275911 * x);
    var y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
    return s * y;
  }
  function normCdf(z) { return 0.5 * (1 + erf(z / Math.SQRT2)); }
  function sigmasFor(lg) { return SIGMA[lg] || SIGMA.NBA; }
  /* 기준점 대비 언/오 확률 (%) — 정규분포 σ 가정. 정수 라인이면 푸시 확률도 계산 */
  function ouProbs(mu, line, sigma) {
    if (line === null || line === undefined || !isFinite(line) || mu === null || mu === undefined || !isFinite(mu)) return null;
    sigma = sigma || 11.5;
    var isInt = Math.abs(line - Math.round(line)) < 1e-9;
    var over, under, push = 0;
    if (isInt) {
      over = 1 - normCdf((line + 0.5 - mu) / sigma);
      under = normCdf((line - 0.5 - mu) / sigma);
      push = 1 - over - under;
      if (push < 0) push = 0;
    } else {
      over = 1 - normCdf((line - mu) / sigma);
      under = 1 - over;
    }
    return { over: over * 100, under: under * 100, push: push * 100, sigma: sigma, line: line, mu: mu };
  }
  function formBlend(season, form, w) {
    if (season === null || season === undefined || !isFinite(season)) return null;
    if (form === null || form === undefined || !isFinite(form) || !w) return season;
    return season + (form - season) * w;
  }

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

  /* ---------------- 날짜 도우미 ---------------- */
  function nowDate() { return new Date(); }
  function startOfDay(d) { return new Date(d.getFullYear(), d.getMonth(), d.getDate()); }
  function fmtMD(d) { return (d.getMonth() + 1) + '/' + d.getDate(); }
  function isoToDate(s) {
    var p = String(s || '').split('-');
    if (p.length !== 3) return null;
    var y = Number(p[0]), mo = Number(p[1]), da = Number(p[2]);
    if (!isFinite(y) || !isFinite(mo) || !isFinite(da)) return null;
    var d = new Date(y, mo - 1, da);
    if (d.getMonth() !== mo - 1 || d.getDate() !== da) return null;
    return d;
  }
  /* '12.30' 처럼 연도 없는 날짜를 ref와 가장 가까운 연도로 해석 */
  function mdToDate(md, ref) {
    var p = String(md || '').split('.');
    if (p.length !== 2) return null;
    var mo = Number(p[0]), da = Number(p[1]);
    if (!isFinite(mo) || !isFinite(da)) return null;
    var base = ref || nowDate();
    var ry = base.getFullYear();
    var best = null, bestD = Infinity;
    for (var i = -1; i <= 1; i++) {
      var cand = new Date(ry + i, mo - 1, da);
      if (cand.getMonth() !== mo - 1 || cand.getDate() !== da) continue;
      var dd = Math.abs(cand.getTime() - base.getTime());
      if (dd < bestD) { bestD = dd; best = cand; }
    }
    return best;
  }
  function entryDateTime(e) {
    var d = isoToDate(e && e.date);
    if (!d) return null;
    var hm = String((e && e.time) || '00:00').split(':');
    return new Date(d.getFullYear(), d.getMonth(), d.getDate(), Number(hm[0]) || 0, Number(hm[1]) || 0);
  }

  /* ---------------- 자동 라인 (샤프픽 캐시 → NB_DATA 폴백) ---------------- */
  function sortedLines() {
    var arr = (getStats().lines || []).slice();
    arr.sort(function (a, b) {
      var ka = String(a.date || '') + ' ' + String(a.time || '');
      var kb = String(b.date || '') + ' ' + String(b.time || '');
      if (ka !== kb) return ka < kb ? -1 : 1;
      if (a.lg !== b.lg) return String(a.lg) < String(b.lg) ? -1 : 1;
      if (a.home !== b.home) return String(a.home) < String(b.home) ? -1 : 1;
      return 0;
    });
    return arr;
  }
  function matchEntries(lg, home, away) {
    var h = normTeam(home), a = normTeam(away);
    return sortedLines().filter(function (e) {
      return e.lg === lg && ((e.home === h && e.away === a) || (e.home === a && e.away === h));
    });
  }
  function pickLineEntry(lg, home, away) {
    var list = matchEntries(lg, home, away);
    if (!list.length) return null;
    var now = nowDate().getTime();
    var up = list.filter(function (e) {
      var dt = entryDateTime(e);
      return !e.res && dt && dt.getTime() >= now - GRACE_MS;
    });
    if (up.length) return up[0];
    var up2 = list.filter(function (e) { return !e.res; });
    if (up2.length) return up2[up2.length - 1];
    return list[list.length - 1];
  }
  function autoMatch(lg, home, away) {
    var e = pickLineEntry(lg, home, away);
    if (e) {
      var flip = e.home !== normTeam(home);
      var handi = (e.handi !== null && e.handi !== undefined) ? e.handi : null;
      if (handi !== null && flip) handi = -handi;
      var hodd = (e.hodd !== null && e.hodd !== undefined) ? e.hodd : null;
      var aodd = (e.aodd !== null && e.aodd !== undefined) ? e.aodd : null;
      if (flip) { var tmpO = hodd; hodd = aodd; aodd = tmpO; }
      var line = (e.line !== null && e.line !== undefined && e.line > 0) ? e.line : null;
      if (line === null && handi === null) return null;
      return {
        line: line, handi: handi,
        firstLine: (e.firstLine !== null && e.firstLine !== undefined) ? e.firstLine : null,
        firstAt: e.firstAt || null,
        date: isoToDate(e.date), time: e.time || '',
        dt: entryDateTime(e),
        uodd: e.uodd, oodd: e.oodd, hodd: hodd, aodd: aodd, res: e.res || '',
        src: '샤프픽 ' + (getStats().linesSnap || '')
      };
    }
    var m = idx(lg);
    var t = normTeam(home), a2 = normTeam(away);
    for (var i = 0; i < m.rows.length; i++) {
      var r = m.rows[i];
      if (r.h === t && r.a === a2 && !r.ps && r.line > 0) {
        return {
          line: r.line, handi: null, firstLine: null, firstAt: null,
          date: mdToDate(r.dt, nowDate()), time: '', dt: null,
          uodd: r.uodd, oodd: r.oodd, hodd: null, aodd: null, res: '', src: '베트맨 NB_DATA'
        };
      }
    }
    return null;
  }

  /* ---------------- 일정 자동 감지 ---------------- */
  /* 팀 경기 목록 [{d: Date, ven:'H'|'A', opp, done}] — NBA는 ESPN 정규시즌 일정, KBL·WKBL은 NB_DATA */
  function teamGames(lg, team) {
    var t = normTeam(team);
    var st = getStats();
    if (lg === 'NBA' && st.sched && st.sched[t] && st.sched[t].length) {
      var out = [];
      st.sched[t].forEach(function (g) {
        var d = isoToDate(g[0]);
        if (d) out.push({ d: d, ven: g[1], opp: g[2], done: !!g[3] });
      });
      out.sort(function (a, b) { return a.d - b.d; });
      return out;
    }
    var m = idx(lg);
    var ref = nowDate();
    var res = [];
    m.rows.forEach(function (r) {
      var d = mdToDate(r.dt, ref);
      if (!d) return;
      if (r.h === t) res.push({ d: d, ven: 'H', opp: r.a, done: !!r.ps });
      else if (r.a === t) res.push({ d: d, ven: 'A', opp: r.h, done: !!r.ps });
    });
    res.sort(function (a, b) { return a.d - b.d; });
    return res;
  }

  function targetDateFor(lg, home, away, am) {
    if (am && am.date) return startOfDay(am.date);
    var today = startOfDay(nowDate());
    var h = normTeam(home), a = normTeam(away);
    if (lg === 'NBA') {
      var hg = teamGames(lg, home);
      var i;
      for (i = 0; i < hg.length; i++) {
        if (hg[i].ven === 'H' && hg[i].opp === a && hg[i].d.getTime() >= today.getTime()) return hg[i].d;
      }
      var ag = teamGames(lg, away);
      for (i = 0; i < ag.length; i++) {
        if (ag[i].ven === 'A' && ag[i].opp === h && ag[i].d.getTime() >= today.getTime()) return ag[i].d;
      }
      for (i = 0; i < hg.length; i++) {
        if (hg[i].d.getTime() >= today.getTime()) return hg[i].d;
      }
      return today;
    }
    var m = idx(lg);
    for (var k = 0; k < m.rows.length; k++) {
      var r = m.rows[k];
      if (r.h === h && r.a === a && !r.ps) {
        var d = mdToDate(r.dt, nowDate());
        if (d) return d;
      }
    }
    return today;
  }

  /* 이 경기(선택한 대진) 기준 일정 칩 자동 판정
     어제 경기(간격 1일)=B2B · 간격 2일=1일 휴식 · 3일+=2일+ 휴식
     연속 원정 3경기 이상 또는 4일 안 원정 3경기(이번 경기 포함)=원정 3연전 (최우선) */
  function autoChipFor(lg, team, isHomeSide, target) {
    if (!target) return null;
    var games = teamGames(lg, team);
    if (!games.length) return null;
    var tds = startOfDay(target).getTime();
    var prior = games.filter(function (g) { return g.d.getTime() < tds; });
    if (!prior.length) return null;
    var last = prior[prior.length - 1].d.getTime();
    var gap = Math.round((tds - last) / DAY);
    var targetVen = isHomeSide ? 'H' : 'A';
    var seq = 0;
    for (var i = prior.length - 1; i >= 0; i--) {
      if (prior[i].ven === 'A') seq++; else break;
    }
    if (targetVen === 'A') {
      if (seq + 1 >= 3) return 'road3';
      var cnt = 1; /* 이번 원정 포함 */
      for (var j = 0; j < prior.length; j++) {
        if (prior[j].ven === 'A' && prior[j].d.getTime() >= tds - 3 * DAY) cnt++;
      }
      if (cnt >= 3) return 'road3';
    } else if (seq >= 3) {
      return 'road3';
    }
    if (gap <= 1) return 'b2b';
    if (gap === 2) return 'rest1';
    return 'rest2';
  }

  /* 자동 감지 근거 문구 */
  function autoDetail(lg, team, isHomeSide, target) {
    if (!target) return { chip: null, lead: '예정 경기 없음' };
    var games = teamGames(lg, team);
    var tds = startOfDay(target).getTime();
    var prior = games.filter(function (g) { return g.d.getTime() < tds; });
    if (!prior.length) return { chip: null, lead: '직전 경기 기록 없음' };
    var lastG = prior[prior.length - 1];
    var gap = Math.round((tds - lastG.d.getTime()) / DAY);
    var chip = autoChipFor(lg, team, isHomeSide, target);
    var lead = '직전 ' + fmtMD(lastG.d) + '(' + (lastG.ven === 'H' ? '홈' : '원정') + ') → ' + fmtMD(target);
    if (chip === 'road3') {
      var cnt = 0;
      for (var i = prior.length - 1; i >= 0; i--) {
        if (prior[i].ven === 'A') cnt++; else break;
      }
      var consec = cnt + (isHomeSide ? 0 : 1);
      if (consec >= 3) lead += ' · 원정 ' + consec + '연속';
      else lead += ' · 4일 안 원정 3경기';
    } else {
      lead += ' · 간격 ' + gap + '일';
    }
    return { chip: chip, lead: lead };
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

  /* ---------------- v3 예상 스코어 모델 ---------------- */
  /* NBA: ESPN ORtg·DRtg·Pace(시즌 + 최근 10G 폼 가중) × 홈이점 +2.5 × 일정 보정
     KBL·WKBL: NB_DATA 홈/원정 득실 + 리그 평균 회귀 + 일정 보정 */
  function modelScores(lg, home, away, hChipId, aChipId) {
    var hc = chipById(hChipId), ac = chipById(aChipId);
    var hAdj = hc ? hc.adj : 0, aAdj = ac ? ac.adj : 0;
    var sig = sigmasFor(lg);
    var res = {
      lg: lg, hAdj: hAdj, aAdj: aAdj, hChip: hc, aChip: ac,
      sigmaTotal: sig.total, sigmaMargin: sig.margin, hca: 0, pace: null, formW: 0, src: '', basis: ''
    };

    if (lg === 'NBA') {
      var th = statsTeam('NBA', home), ta = statsTeam('NBA', away);
      var st = getStats(), L = st.league || {};
      var lavg = (L.ortg !== null && L.ortg !== undefined && L.drtg !== null && L.drtg !== undefined) ? (L.ortg + L.drtg) / 2 : null;
      if (th && ta && lavg && th.ortg !== null && th.ortg !== undefined && th.drtg !== null && th.drtg !== undefined && th.pace !== null && th.pace !== undefined &&
          ta.ortg !== null && ta.ortg !== undefined && ta.drtg !== null && ta.drtg !== undefined && ta.pace !== null && ta.pace !== undefined) {
        var fh = th.form10, fa = ta.form10;
        var wh = (fh && fh.n) ? FORM_W * Math.min(1, fh.n / FORM_MIN) : 0;
        var wa = (fa && fa.n) ? FORM_W * Math.min(1, fa.n / FORM_MIN) : 0;
        var oh = formBlend(th.ortg, fh && fh.ortg, wh);
        var dh = formBlend(th.drtg, fh && fh.drtg, wh);
        var ph = formBlend(th.pace, fh && fh.pace, wh);
        var oa = formBlend(ta.ortg, fa && fa.ortg, wa);
        var da = formBlend(ta.drtg, fa && fa.drtg, wa);
        var pa = formBlend(ta.pace, fa && fa.pace, wa);
        var pace = (ph + pa) / 2;
        var homeBase = (oh * da / lavg) * pace / 100;
        var awayBase = (oa * dh / lavg) * pace / 100;
        var homeExp = homeBase + HCA / 2 + hAdj;
        var awayExp = awayBase - HCA / 2 + aAdj;
        res.homeBase = homeBase; res.awayBase = awayBase;
        res.homeExp = homeExp; res.awayExp = awayExp;
        res.total = homeExp + awayExp; res.diff = homeExp - awayExp;
        res.hca = HCA; res.pace = pace; res.formW = Math.round(FORM_W * 100);
        res.src = 'ESPN ORtg·DRtg·Pace';
        res.basis = '포제션 ' + pace.toFixed(1) + ' · 홈이점 +' + HCA.toFixed(1) + ' · 최근 10G 폼 ' + res.formW + '% 가중' +
          ' · 일정 홈 ' + signed(hAdj) + ' / 원정 ' + signed(aAdj);
        res.winHome = normCdf(res.diff / sig.margin) * 100;
        res.winAway = 100 - res.winHome;
        return res;
      }
    }

    /* KBL·WKBL (또는 NBA 지표 누락 시 폴백): NB_DATA 홈/원정 득실 + 리그 평균 보정 */
    var m = idx(lg);
    var base = expected(lg, home, away);
    var hb = base.homeBase, ab = base.awayBase;
    var homeExp2 = hb + hAdj;
    var awayExp2 = ab + aAdj;
    var hcaObs = (m.homeAvg || 0) - (m.awayAvg || 0);
    res.homeBase = hb; res.awayBase = ab;
    res.homeExp = homeExp2; res.awayExp = awayExp2;
    res.total = homeExp2 + awayExp2; res.diff = homeExp2 - awayExp2;
    res.hca = round1(hcaObs);
    res.src = (lg === 'NBA') ? 'NB_DATA 폴백(NBA 지표 없음)' : 'NB_DATA 홈/원정 득실';
    res.basis = 'NB_DATA 홈/원정 득실(표본 홈 ' + base.homeN + 'G · 원정 ' + base.awayN + 'G · 리그평균 회귀 ' + base.k + 'G)' +
      ' · 홈이점 ' + signed(hcaObs) + '(리그 홈−원정) · 일정 홈 ' + signed(hAdj) + ' / 원정 ' + signed(aAdj);
    res.winHome = normCdf(res.diff / sig.margin) * 100;
    res.winAway = 100 - res.winHome;
    return res;
  }

  /* ---------------- v3 한국 vs 해외 라인 비교 ---------------- */
  function findUsOdds(lg, home, away) {
    var st = getStats();
    var list = (st.usOdds && st.usOdds.items) ? st.usOdds.items : [];
    var h = normTeam(home), a = normTeam(away);
    var best = null, bestScore = Infinity;
    var today = startOfDay(nowDate()).getTime();
    for (var i = 0; i < list.length; i++) {
      var e = list[i];
      if (e.lg !== lg) continue;
      var swap;
      if (e.home === h && e.away === a) swap = false;
      else if (e.home === a && e.away === h) swap = true;
      else continue;
      var d = isoToDate(e.date);
      var sc = d ? Math.abs(d.getTime() - today) : 1e12;
      if (sc < bestScore) { bestScore = sc; best = { e: e, swap: swap }; }
    }
    if (!best) return null;
    var ev = best.e, sgn = best.swap ? -1 : 1;
    var usHomeSpread = (ev.homeSpreadOdds === undefined) ? null : ev.homeSpreadOdds;
    var usAwaySpread = (ev.awaySpreadOdds === undefined) ? null : ev.awaySpreadOdds;
    if (best.swap) { var sw = usHomeSpread; usHomeSpread = usAwaySpread; usAwaySpread = sw; }
    return {
      line: (ev.line === null || ev.line === undefined) ? null : ev.line,
      handi: (ev.handi === null || ev.handi === undefined) ? null : (sgn * ev.handi),
      underOdds: (ev.underOdds === undefined) ? null : ev.underOdds,
      overOdds: (ev.overOdds === undefined) ? null : ev.overOdds,
      homeSpreadOdds: usHomeSpread,
      awaySpreadOdds: usAwaySpread,
      provider: ev.provider || '', details: ev.details || '', status: ev.status || '',
      date: ev.date || '', time: ev.time || '', eventId: ev.eventId || '', swapped: best.swap,
      snap: st.usOdds ? (st.usOdds.snap || '') : ''
    };
  }

  /* 정배 방향: 두 배당 중 낮은(확률 높은) 쪽 — a(첫째) / b(둘째) / even(동일) / null(배당 없음) */
  function favSide(a, b) {
    var x = numOrNull(a), y = numOrNull(b);
    if (x === null || y === null || x < 1.01 || y < 1.01) return null;
    if (Math.abs(x - y) < 1e-6) return 'even';
    return x < y ? 'first' : 'second';
  }

  function compareLines(md, st) {
    var us = findUsOdds(md.lg, st.home, st.away);
    var usLineAuto = us ? us.line : null;
    var usHandiAuto = us ? us.handi : null;
    var mLine = ovNum(st.usLineOv), mHandi = ovNum(st.usHandiOv);
    var usLine = mLine !== null ? mLine : usLineAuto;
    var usHandi = mHandi !== null ? mHandi : usHandiAuto;
    var dLine = (md.curLine !== null && usLine !== null) ? round1(md.curLine - usLine) : null;
    var dHandi = (md.handi !== null && usHandi !== null) ? round1(md.handi - usHandi) : null;

    /* 신호등: 국내 정배 방향 vs 해외 정배 방향 (배당 낮은 쪽 = 정배) */
    var mt = md.match;
    function sigFor(isHandi) {
      if (!us) return { key: 'na', label: '⚪ 신호등 판정 불가', detail: '해외 미수집' };
      var d = mt ? (isHandi ? favSide(mt.hodd, mt.aodd) : favSide(mt.uodd, mt.oodd)) : null;
      var o = isHandi ? favSide(us.homeSpreadOdds, us.awaySpreadOdds) : favSide(us.underOdds, us.overOdds);
      var nm = isHandi ? { first: '홈 승', second: '원정 패' } : { first: '언더', second: '오버' };
      if (d === null || o === null) {
        return { key: 'na', label: '⚪ 신호등 판정 불가', detail: (d === null ? '국내 배당 없음' : '해외 배당 없음') };
      }
      if (d === 'even' || o === 'even') {
        return { key: 'even', label: '⚪ 배당 동일 — 판정 보류', detail: (d === 'even' ? '국내' : '해외') + ' 양쪽 배당이 같아 정배 방향 없음' };
      }
      if (d === o) return { key: 'match', label: '🟢 정석 일치', detail: '국내 ' + nm[d] + ' 정배 ↔ 해외 ' + nm[o] + ' 정배' };
      return { key: 'reverse', label: '🔴 역전 이상', detail: '국내 ' + nm[d] + ' 정배 ↔ 해외 ' + nm[o] + ' 정배 (해외 반대 정배!)' };
    }
    var sigHandi = sigFor(true), sigLine = sigFor(false);

    return {
      available: (usLineAuto !== null || usHandiAuto !== null),
      us: us, usLineAuto: usLineAuto, usHandiAuto: usHandiAuto,
      mLine: mLine, mHandi: mHandi, usLine: usLine, usHandi: usHandi,
      dLine: dLine, dHandi: dHandi,
      warnLine: (dLine !== null && Math.abs(dLine) >= CMP_WARN),
      warnHandi: (dHandi !== null && Math.abs(dHandi) >= CMP_WARN),
      sigHandi: sigHandi, sigLine: sigLine
    };
  }

  function computeModel(st) {
    var base = expected(st.lg, st.home, st.away);
    var am = autoMatch(st.lg, st.home, st.away);
    var td = targetDateFor(st.lg, st.home, st.away, am);
    var autoH = autoChipFor(st.lg, st.home, true, td);
    var autoA = autoChipFor(st.lg, st.away, false, td);
    var hId = st.hChip || autoH;
    var aId = st.aChip || autoA;
    var hc = chipById(hId), ac = chipById(aId);
    var model = modelScores(st.lg, st.home, st.away, hId, aId);
    var homeExp = model.homeExp, awayExp = model.awayExp;
    var sum = model.total, diff = model.diff;

    var openLine = (am && am.firstLine !== null && am.firstLine !== undefined) ? am.firstLine : null;
    var autoLine = (am && am.line !== null && am.line !== undefined) ? am.line : null;
    var autoHandi = (am && am.handi !== null && am.handi !== undefined) ? am.handi : null;
    var lineOv = ovNum(st.lineOv), handiOv = ovNum(st.handiOv);
    var curLine = lineOv !== null ? lineOv : autoLine;
    var handi = handiOv !== null ? handiOv : autoHandi;
    var lineDelta = (openLine !== null && autoLine !== null) ? autoLine - openLine : null;
    var refLine = curLine;
    var vsLine = refLine !== null ? sum - refLine : null;
    var sig = sigmasFor(st.lg);

    var out = {
      lg: st.lg,
      homeBase: model.homeBase, awayBase: model.awayBase,
      homeN: base.homeN, awayN: base.awayN,
      hChip: hc, aChip: ac, hAdj: model.hAdj, aAdj: model.aAdj,
      autoH: autoH, autoA: autoA,
      hOverride: !!st.hChip, aOverride: !!st.aChip,
      target: td, match: am,
      model: model,
      homeExp: homeExp, awayExp: awayExp, sum: sum, diff: diff,
      openLine: openLine, autoLine: autoLine, autoHandi: autoHandi,
      curLine: curLine, refLine: refLine, lineDelta: lineDelta, vsLine: vsLine, handi: handi,
      lineOv: lineOv, handiOv: handiOv,
      sigmaTotal: sig.total, sigmaMargin: sig.margin,
      ouProb: ouProbs(sum, refLine, sig.total),
      winHome: model.winHome, winAway: model.winAway
    };
    out.ou = ouVerdict(vsLine);
    out.handiV = handiVerdict(handi);
    out.garbage = garbageVerdict(diff, handi);
    out.lineMove = lineMoveVerdict(openLine, autoLine);
    out.cmp = compareLines(out, st);
    return out;
  }

  /* ---------------- 판정 규칙 ---------------- */
  function ouVerdict(vsLine) {
    if (vsLine === null || !isFinite(vsLine)) {
      return { key: 'none', label: '기준선 없음', tone: 'gray', detail: '국내 기준 라인 데이터가 없습니다' };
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
      return { key: 'none', label: '핸디 없음', tone: 'gray', short: '없음', detail: '핸디 라인 데이터가 없습니다' };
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
      return { key: 'none', label: '오프닝 없음', tone: 'gray', delta: null, detail: '첫 관측 라인 데이터가 없습니다' };
    }
    var d = curLine - openLine;
    if (Math.abs(d) >= 3.0) {
      return { key: 'alert', label: '확인 필수', tone: 'red', delta: d, detail: '첫 관측→현재 라인 ' + signed(d) + ' 이동 원인 확인 (결장 vs 자금)' };
    }
    return {
      key: 'ok', label: '이상 없음', tone: 'green', delta: d,
      detail: Math.abs(d) < 1e-9 ? '첫 관측→현재 변동 없음 (3.0 미만)' : '첫 관측→현재 라인 ' + signed(d) + ' 변동 (3.0 미만)'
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
  /* hChip / aChip: 사용자가 직접 고른 일정 칩(수동 변경)만 저장. 비어 있으면 자동 감지값 사용
     lineOv / handiOv: 사용자가 직접 고친 국내 기준점 / 핸디(홈 기준). null이면 자동값
     usLineOv / usHandiOv: 해외 라인 수동 비교값(해외 미수집 리그·경기용). null이면 없음 */
  var S = { lg: 'NBA', home: '', away: '', hChip: '', aChip: '', lineOv: null, handiOv: null, usLineOv: null, usHandiOv: null };
  function freshOverrides() { S.lineOv = null; S.handiOv = null; S.usLineOv = null; S.usHandiOv = null; }

  function pickDefault(lg) {
    var m = idx(lg);
    var now = nowDate().getTime();
    var cands = sortedLines().filter(function (e) {
      return e.lg === lg && m.teams.indexOf(e.home) >= 0 && m.teams.indexOf(e.away) >= 0 && e.home !== e.away &&
        ((e.line !== null && e.line !== undefined && e.line > 0) || (e.handi !== null && e.handi !== undefined));
    });
    if (cands.length) {
      var up = cands.filter(function (e) {
        var dt = entryDateTime(e);
        return !e.res && dt && dt.getTime() >= now - GRACE_MS;
      });
      if (up.length) return { home: up[0].home, away: up[0].away };
      var up2 = cands.filter(function (e) { return !e.res; });
      if (up2.length) return { home: up2[up2.length - 1].home, away: up2[up2.length - 1].away };
      var sorted = cands.slice().sort(function (a, b) {
        return Math.abs((entryDateTime(a) || 0) - now) - Math.abs((entryDateTime(b) || 0) - now);
      });
      return { home: sorted[0].home, away: sorted[0].away };
    }
    var row = null;
    for (var i = 0; i < m.rows.length; i++) {
      var r = m.rows[i];
      if (!r.ps && r.h && r.a) { row = r; break; }
    }
    if (!row) row = m.rows[0] || { h: '', a: '' };
    return { home: row.h, away: row.a };
  }
  function saveSession() {
    try {
      if (typeof sessionStorage === 'undefined') return;
      sessionStorage.setItem(SESSION_KEY, JSON.stringify({ s: S }));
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
          hChip: chipById(o.s.hChip) ? o.s.hChip : '',
          aChip: chipById(o.s.aChip) ? o.s.aChip : '',
          lineOv: ovNum(o.s.lineOv), handiOv: ovNum(o.s.handiOv),
          usLineOv: ovNum(o.s.usLineOv), usHandiOv: ovNum(o.s.usHandiOv)
        };
        return;
      }
    }
    var d = pickDefault('NBA');
    S = { lg: 'NBA', home: d.home, away: d.away, hChip: '', aChip: '', lineOv: null, handiOv: null, usLineOv: null, usHandiOv: null };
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
      tag = '<span class="chip-tag none">일정 미감지 · 보정 0.0</span>';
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

  function chipButtonsHtml(side, effId, autoId, hasOverride) {
    return CHIPS.map(function (c) {
      var on = effId === c.id;
      var auto = (!hasOverride && autoId === c.id);
      var cls = 'chip ' + side + (on ? ' on' : '') + (auto ? ' auto' : '');
      return '<button type="button" class="' + cls + '" data-side="' + side + '" data-chip="' + c.id + '" aria-pressed="' + (on ? 'true' : 'false') + '">' + escHtml(c.label) + '</button>';
    }).join('');
  }
  function schedNoteHtml(detail, autoId, overrideId) {
    var autoChip = chipById(autoId);
    var autoTxt = autoChip ? autoChip.short : '감지 불가';
    if (overrideId) {
      var oc = chipById(overrideId);
      return '수동 ' + escHtml(oc ? oc.short : overrideId) + ' · 자동 감지 ' + escHtml(autoTxt) + ' (' + escHtml(detail.lead) + ')';
    }
    return escHtml(detail.lead) + (autoChip ? ' → 자동 ' + escHtml(autoTxt) : ' · 자동 감지 불가');
  }
  function renderChips(md) {
    md = md || computeModel(S);
    var hEff = S.hChip || md.autoH, aEff = S.aChip || md.autoA;
    el('home-chips').innerHTML = chipButtonsHtml('home', hEff, md.autoH, !!S.hChip);
    el('away-chips').innerHTML = chipButtonsHtml('away', aEff, md.autoA, !!S.aChip);
    var badge = el('sched-badge'), reset = el('sched-reset');
    var anyOverride = !!(S.hChip || S.aChip);
    if (badge) {
      badge.textContent = anyOverride ? '수동 변경' : '자동 감지됨';
      badge.className = 'sched-badge ' + (anyOverride ? 'manual' : 'auto');
    }
    if (reset) {
      if (anyOverride) reset.removeAttribute('hidden'); else reset.setAttribute('hidden', '');
    }
    var hd = autoDetail(S.lg, S.home, true, md.target);
    var ad = autoDetail(S.lg, S.away, false, md.target);
    var hn = el('home-sched-note'), an = el('away-sched-note');
    if (hn) hn.innerHTML = schedNoteHtml(hd, md.autoH, S.hChip);
    if (an) an.innerHTML = schedNoteHtml(ad, md.autoA, S.aChip);
  }

  function renderSummary(md) {
    md = md || computeModel(S);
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

    renderLineControls(md);

    /* 예상 합/차 박스 */
    var expSumEl = el('exp-sum');
    expSumEl.textContent = md.sum.toFixed(1) + ' / ' + signed(md.diff);
    expSumEl.className = 'box-v ' + (md.ou.key === 'over' ? 'o' : (md.ou.key === 'under' ? 'u' : (md.ou.key === 'even' ? 'even' : '')));
    var ouTxt;
    if (md.ou.key === 'over') ouTxt = '오버 1차 우세';
    else if (md.ou.key === 'under') ouTxt = '언더 1차 우세';
    else if (md.ou.key === 'even') ouTxt = '박빙 · 언오 패스';
    else ouTxt = '국내 기준선 없음';
    var expOuEl = el('exp-ou');
    expOuEl.textContent = ouTxt;
    expOuEl.className = 'box-sub' + (md.ou.key === 'over' ? ' alert' : '');

    /* 핸디 박스 */
    var hv = md.handiV, gv = md.garbage;
    var sumHandiEl = el('sum-handi');
    sumHandiEl.textContent = md.handi === null ? '핸디 없음' : (fmtHandi(md.handi) + ' (' + hv.short + ')');
    el('sum-handi-sub').textContent = '가비지 타임 ' + gv.label + (md.handi === null ? ' · 핸디 없음' : '');

    /* 언/오 확률 박스 */
    var probEl = el('ou-prob'), probSub = el('ou-prob-sub'), probSig = el('ou-prob-sig');
    if (probSig) probSig.textContent = 'σ ' + md.sigmaTotal.toFixed(1);
    if (probEl) {
      if (md.ouProb) {
        var oPct = Math.round(md.ouProb.over), uPct = Math.round(md.ouProb.under);
        var favU = uPct >= oPct;
        probEl.textContent = (favU ? '언더 ' : '오버 ') + (favU ? uPct : oPct) + '%';
        probEl.className = 'box-v small ' + (favU ? 'u' : 'o');
        if (probSub) probSub.textContent = (favU ? '오버 ' : '언더 ') + (favU ? oPct : uPct) + '% · 기준 ' + md.curLine.toFixed(1) + (md.ouProb.push >= 0.5 ? ' · 푸시 ' + Math.round(md.ouProb.push) + '%' : '');
      } else {
        probEl.textContent = '기준점 없음';
        probEl.className = 'box-v small even';
        if (probSub) probSub.textContent = '기준점을 입력하면 확률 계산';
      }
    }
    renderModel(md);
  }

  /* v3: 기준점·핸디 직접 수정 칸 — 입력 중인 칸은 건드리지 않는다 */
  function setInputValue(input, text) {
    if (!input) return;
    if (typeof document !== 'undefined' && document.activeElement === input) return;
    if (input.value !== text) input.value = text;
  }
  function renderLineControls(md) {
    var lineIn = el('line-in'), handiIn = el('handi-in');
    setInputValue(lineIn, md.curLine !== null ? md.curLine.toFixed(1) : '');
    setInputValue(handiIn, md.handi !== null ? fmtHandi(md.handi) : '');
    if (lineIn) lineIn.placeholder = md.autoLine !== null ? '예: ' + md.autoLine.toFixed(1) : '직접 입력';
    if (handiIn) handiIn.placeholder = md.autoHandi !== null ? '예: ' + fmtHandi(md.autoHandi) : '예: -3.5';

    var anyOv = (md.lineOv !== null || md.handiOv !== null);
    var badge = el('edit-badge'), reset = el('edit-reset');
    if (badge) {
      badge.textContent = anyOv ? '수동 수정됨' : '자동 채움';
      badge.className = 'edit-badge ' + (anyOv ? 'manual' : 'auto');
    }
    if (reset) {
      if (anyOv) reset.removeAttribute('hidden'); else reset.setAttribute('hidden', '');
    }

    var lsub = el('line-edit-sub');
    if (lsub) {
      if (md.lineOv !== null) lsub.textContent = '수동 입력 ' + md.curLine.toFixed(1) + ' · 자동 ' + (md.autoLine !== null ? md.autoLine.toFixed(1) : '없음');
      else if (md.autoLine !== null) lsub.textContent = '자동 ' + md.autoLine.toFixed(1) + ' · 첫관측 ' + (md.openLine !== null ? md.openLine.toFixed(1) : '—');
      else lsub.textContent = '자동 기준선 없음 — 숫자를 직접 입력';
    }
    var hsub = el('handi-edit-sub');
    if (hsub) {
      var hp = [];
      if (md.handiOv !== null) hp.push('수동 입력 ' + fmtHandi(md.handi) + ' · 자동 ' + (md.autoHandi !== null ? fmtHandi(md.autoHandi) : '없음'));
      else if (md.autoHandi !== null) hp.push('자동 ' + fmtHandi(md.autoHandi) + ' (＋=홈이 받음)');
      else hp.push('자동 핸디 없음 — 숫자를 직접 입력');
      hsub.textContent = hp.join(' · ');
    }

    /* 라인 이동(첫 관측 → 자동 현재) — 시장 자동값 기준 */
    var lm = md.lineMove;
    var lineMoveEl = el('line-move'), alertEl = el('line-alert'), srcEl = el('line-src');
    if (lineMoveEl) {
      var lineTxt;
      if (md.autoLine === null) lineTxt = '국내 기준선 없음';
      else if (md.openLine === null) lineTxt = '첫 관측선 없음';
      else {
        var d = md.lineDelta;
        lineTxt = '첫관측 ' + md.openLine.toFixed(1) + ' → 자동 현재 ' + md.autoLine.toFixed(1) + ' · ' + signed(d) + ' ' + (d < 0 ? '하락' : (d > 0 ? '상승' : '변동 없음'));
      }
      lineMoveEl.textContent = lineTxt;
      lineMoveEl.className = 'edit-move' + (lm.key === 'alert' ? ' alert' : '');
    }
    if (alertEl) {
      if (lm.key === 'alert') alertEl.removeAttribute('hidden');
      else alertEl.setAttribute('hidden', '');
    }
    if (srcEl) {
      if (md.match) {
        srcEl.textContent = md.match.src;
        srcEl.title = md.match.src + (md.match.firstAt ? ' · 첫 관측 ' + md.match.firstAt : '');
      } else {
        srcEl.textContent = '자동 라인 없음';
        srcEl.title = '';
      }
    }
  }

  function renderModel(md) {
    var m = md.model;
    el('mdl-home').textContent = md.homeExp.toFixed(1);
    el('mdl-away').textContent = md.awayExp.toFixed(1);
    el('mdl-total').textContent = md.sum.toFixed(1);
    el('mdl-win-h').textContent = Math.round(md.winHome) + '%';
    el('mdl-win-a').textContent = Math.round(md.winAway) + '%';
    var tag = el('model-tag');
    if (tag) tag.textContent = m.src;
    var op = el('mdl-over'), up = el('mdl-under');
    if (md.ouProb) {
      op.textContent = Math.round(md.ouProb.over) + '%';
      up.textContent = Math.round(md.ouProb.under) + '%';
    } else {
      op.textContent = '—';
      up.textContent = '—';
    }
    var pl = el('mdl-prob-line');
    if (pl) {
      if (md.ouProb) {
        pl.textContent = '기준점 ' + md.curLine.toFixed(1) + ' 대비 · 예상 ' + md.sum.toFixed(1) + ' (차 ' + signed(md.vsLine) + ') · 정규분포 σ ' + md.sigmaTotal.toFixed(1) +
          (md.ouProb.push >= 0.5 ? ' · 푸시 ' + Math.round(md.ouProb.push) + '%' : '');
      } else {
        pl.textContent = '기준점이 없어 언/오 확률을 계산하지 않습니다';
      }
    }
    var basis = el('mdl-basis');
    if (basis) basis.textContent = '근거: ' + m.basis;
  }

  function fmtDelta(v) {
    if (v === null || v === undefined || !isFinite(v)) return '—';
    var r = round1(v);
    if (Math.abs(r) < 0.05) return '0.0';
    return (r > 0 ? '+' : '-') + Math.abs(r).toFixed(1);
  }
  function dirWord(v) {
    var r = round1(v);
    if (Math.abs(r) < 0.05) return '한국 = 해외';
    return '한국이 ' + Math.abs(r).toFixed(1) + (r > 0 ? ' 높음' : ' 낮음');
  }
  function shortSnap(s) {
    var m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})/.exec(String(s || ''));
    if (!m) return String(s || '');
    return Number(m[2]) + '/' + Number(m[3]) + ' ' + m[4] + ':' + m[5];
  }

  function renderCompare(md) {
    var c = md.cmp;
    var meta = el('cmp-meta');
    var us = c.us;
    if (meta) meta.textContent = c.available ? ((us.provider || 'ESPN') + ' · ' + shortSnap(us.snap) + ' 수집') : '해외 미수집';

    var cells = [
      { key: 'handi', kr: md.handi !== null ? fmtHandi(md.handi) : null, us: c.usHandi, d: c.dHandi, warn: c.warnHandi },
      { key: 'line', kr: md.curLine !== null ? md.curLine.toFixed(1) : null, us: c.usLine, d: c.dLine, warn: c.warnLine }
    ];
    var warns = [];
    cells.forEach(function (x) {
      var krEl = el('cmp-' + x.key + '-kr'), usEl = el('cmp-' + x.key + '-us'), dEl = el('cmp-' + x.key + '-d'), rowEl = el('cmp-' + x.key + '-row');
      if (krEl) krEl.textContent = x.kr !== null ? x.kr : '기준선 없음';
      if (usEl) usEl.textContent = x.us !== null ? (x.key === 'handi' ? fmtHandi(x.us) : x.us.toFixed(1)) : '미수집';
      if (dEl) {
        if (x.d === null) dEl.innerHTML = '<b>—</b>';
        else dEl.innerHTML = '<b>' + fmtDelta(x.d) + (x.warn ? ' ⚠️' : '') + '</b><small>' + escHtml(dirWord(x.d)) + '</small>';
      }
      if (rowEl) rowEl.className = 'cmp-row' + (x.warn ? ' warn' : '');
      if (x.warn) warns.push((x.key === 'handi' ? '핸디 ' : '언오바 ') + Math.abs(x.d).toFixed(1) + ' 차 — ' + dirWord(x.d));
    });

    var warnEl = el('cmp-warn');
    if (warnEl) {
      if (warns.length) {
        warnEl.innerHTML = '<b>⚠️ 배당/라인 차이 주의</b><span>' + escHtml(warns.join(' · ')) + '</span>';
        warnEl.removeAttribute('hidden');
      } else {
        warnEl.setAttribute('hidden', '');
      }
    }

    var manualEl = el('cmp-manual');
    if (manualEl) {
      if (c.available) manualEl.setAttribute('hidden', '');
      else manualEl.removeAttribute('hidden');
    }
    var usHandiIn = el('us-handi-in'), usLineIn = el('us-line-in');
    setInputValue(usHandiIn, c.mHandi !== null ? fmtHandi(c.mHandi) : '');
    setInputValue(usLineIn, c.mLine !== null ? String(c.mLine) : '');

    var stEl = el('cmp-status');
    if (stEl) {
      if (c.available) {
        var stt = us && us.status ? ('ESPN 상태 ' + us.status + (us.status !== 'Scheduled' ? ' · 경기 전 마지막 값' : '')) : '';
        stEl.textContent = '해외 출처: ' + (us.provider || 'ESPN') + (us.details ? ' (' + us.details + ')' : '') + (stt ? ' · ' + stt : '') + ' · ' + us.date + ' ' + us.time + ' (KST)' + (us.swapped ? ' · 홈·원정 반전 보정' : '');
      } else {
        stEl.textContent = md.lg === 'NBA'
          ? '이 경기는 ESPN에 해외 배당이 없습니다 — 아래 수동 비교 칸에 해외 배당사 값을 넣으면 Δ를 계산합니다.'
          : 'KBL·WKBL은 무료 공개 해외 배당 API가 없어 해외 미수집입니다 — 아래 수동 비교 칸에 해외 배당사 값을 넣으면 Δ를 계산합니다.';
      }
    }

    /* 신호등: 국내 정배 vs 해외 정배 (배당 낮은 쪽 = 정배) */
    function sigHtml(s) {
      return '<b class="sig-l ' + s.key + '">' + escHtml(s.label) + '</b>' + (s.detail ? '<span class="sig-d">' + escHtml(s.detail) + '</span>' : '');
    }
    var sigH = el('cmp-handi-sig'), sigL = el('cmp-line-sig');
    if (sigH) sigH.innerHTML = sigHtml(c.sigHandi);
    if (sigL) sigL.innerHTML = sigHtml(c.sigLine);
  }

  /* ---------------- v3: 정석 일치 vs 역전 이상 누적 통계 (2×2 매트릭스) ---------------- */
  /* 코드 초기 시드 = 2027-01-02 조느님이 보낸 배당정보 캡처 3경기(결과 미정 = 대기). 결과는 localStorage에만 저장
     type: 'uo' | 'handi' · signal: 'match'(한국·해외 정배 같음) | 'reverse'(다름)
     favDom / favOvs: 정배 방향 (U/O = 언더·오버, H/A = 홈 승·홈 패) */
  var REV_KEY = 'bball_reversals_v1';
  var REV_SEED = [
    {
      id: 'seed-1', date: '1/2', matchup: '휴스로케 vs 댈러매버', type: 'uo', market: 'U/O', signal: 'match',
      favDom: 'U', favOvs: 'U',
      dom: 'U221.5 (언더 1.77 / 오버 1.79)', ovs: 'U219.5 (언더 1.88▼ / 오버 1.94▲)',
      note: '구매율 오버 59.4%', result: ''
    },
    {
      id: 'seed-2', date: '1/2', matchup: '디트피스 vs 올랜매직', type: 'uo', market: 'U/O', signal: 'reverse',
      favDom: 'U', favOvs: 'O',
      dom: 'U213.5 (언더 1.76 / 오버 1.80)', ovs: 'U212.5 (언더 1.95▲ / 오버 1.87▼)',
      note: '국내 언더 정배 ↔ 해외 오버 정배 · 구매율 오버 71.0%', result: ''
    },
    {
      id: 'seed-3', date: '1/2', matchup: '밀워벅스 vs 필라76s', type: 'handi', market: '핸디 +11.5', signal: 'reverse',
      favDom: 'H', favOvs: 'A',
      dom: '승 1.72 / 패 1.84', ovs: '승 1.93▲ / 패 1.88▼',
      note: '국내 승 정배 ↔ 해외 패 정배 · 구매율 패 60.4%', result: ''
    }
  ];
  function loadReversals() {
    try {
      var raw = localStorage.getItem(REV_KEY);
      if (raw) {
        var arr = JSON.parse(raw);
        if (Array.isArray(arr) && arr.length) return arr;
      }
    } catch (e) {}
    var seed = REV_SEED.map(function (x) { var o = {}; for (var k in x) o[k] = x[k]; return o; });
    saveReversals(seed);
    return seed;
  }
  function saveReversals(arr) {
    try { localStorage.setItem(REV_KEY, JSON.stringify(arr)); } catch (e) {}
  }
  function revBucket() {
    return {
      handi: { match: { n: 0, fav: 0, dog: 0, void: 0, wait: 0 }, reverse: { n: 0, dom: 0, ovs: 0, void: 0, wait: 0 } },
      uo: { match: { n: 0, fav: 0, dog: 0, void: 0, wait: 0, under: 0, over: 0 }, reverse: { n: 0, dom: 0, ovs: 0, void: 0, wait: 0 } }
    };
  }
  /* 집계: 일치 = 정배 적중(fav) / 역배 적중(dog) · 역전 = 국내정배(dom) / 해외정배(ovs) · 무효는 N에서 제외 */
  function revStats(list) {
    var out = revBucket();
    (list || []).forEach(function (it) {
      var type = (it.type === 'handi') ? 'handi' : 'uo';
      var sig = (it.signal === 'reverse') ? 'reverse' : 'match';
      var g = out[type][sig];
      var r = it.result || '';
      if (!r) { g.wait++; return; }
      if (r === 'void') { g.void++; return; }
      if (sig === 'match') {
        if (r === 'fav' || r === 'dog') {
          g.n++; g[r]++;
          if (type === 'uo') {
            var favIsU = (it.favDom === 'U');
            if ((r === 'fav') === favIsU) g.under++; else g.over++;
          }
        }
      } else {
        if (r === 'dom' || r === 'ovs') { g.n++; g[r]++; }
      }
    });
    return out;
  }
  function revResultOptions(it) {
    if (it.signal === 'reverse') return [['dom', '국내정배'], ['ovs', '해외정배'], ['void', '무효']];
    return [['fav', '정배 적중'], ['dog', '역배 적중'], ['void', '무효']];
  }
  function revStateText(it) {
    var r = it.result || '';
    if (!r) return '결과 대기';
    if (r === 'void') return '무효 (집계 제외)';
    if (it.signal === 'reverse') return (r === 'dom' ? '국내정배 적중' : '해외정배 적중');
    return r === 'fav' ? '정배 적중' : '역배 적중';
  }
  function revCellMatch(g, isUo) {
    var pct = g.n ? Math.round(g.fav / g.n * 100) + '%' : '—%';
    return '<div class="rc-line">정배 적중 <b>' + g.fav + '</b> <i>/</i> 역배 적중 <b>' + g.dog + '</b></div>' +
      '<div class="rc-pct">정배 적중률 <b>' + pct + '</b> <span>(' + g.n + '전)</span></div>' +
      (isUo ? '<div class="rc-sub">언더 ' + g.under + ' · 오버 ' + g.over + '</div>' : '');
  }
  function revCellReverse(g) {
    var pOvs = g.n ? Math.round(g.ovs / g.n * 100) + '%' : '—%';
    var pDom = g.n ? Math.round(g.dom / g.n * 100) + '%' : '—%';
    return '<div class="rc-line">국내정배 <b>' + g.dom + '</b> <i>/</i> 해외정배 <b>' + g.ovs + '</b></div>' +
      '<div class="rc-pct">해외 <b>' + pOvs + '</b> · 국내 <b>' + pDom + '</b> <span>(' + g.n + '전)</span></div>';
  }
  function renderReversal() {
    var box = el('revlog-list'), sum = el('revlog-sum');
    if (!box) return;
    var list = loadReversals();
    box.innerHTML = list.map(function (it, i) {
      var r = it.result || '';
      var rev = it.signal === 'reverse';
      var opts = revResultOptions(it);
      var btns = opts.map(function (o) {
        return '<button type="button" class="rv-btn' + (r === o[0] ? ' on' : '') + '" data-rev-idx="' + i + '" data-rev-res="' + o[0] + '">' + o[1] + '</button>';
      }).join('');
      return '<div class="rv-item ' + (rev ? 'rev' : 'match') + '">' +
        '<div class="rv-top"><span class="rv-sig ' + (rev ? 'reverse' : 'match') + '">' + (rev ? '🔴 역전 이상' : '🟢 정석 일치') + '</span>' +
          '<span class="rv-meta">' + escHtml(it.date + ' · ' + it.matchup + ' · ' + it.market) + '</span></div>' +
        '<div class="rv-line"><span class="rv-kr">국내 ' + escHtml(it.dom) + '</span><span class="rv-vs">↔</span><span class="rv-us">해외 ' + escHtml(it.ovs) + '</span></div>' +
        (it.note ? '<div class="rv-note">' + escHtml(it.note) + '</div>' : '') +
        '<div class="rv-res">' + btns +
          '<span class="rv-state" id="rv-state-' + i + '">' + escHtml(revStateText(it)) + '</span></div>' +
        '</div>';
    }).join('');

    var st = revStats(list);
    if (sum) {
      var waitN = st.handi.match.wait + st.handi.reverse.wait + st.uo.match.wait + st.uo.reverse.wait;
      var voidN = st.handi.match.void + st.handi.reverse.void + st.uo.match.void + st.uo.reverse.void;
      sum.innerHTML =
        '<div class="revmat">' +
          '<div class="rm-row rm-head"><div class="rm-k"></div>' +
            '<div class="rm-h">한국·해외 같을 때<small>일치</small></div>' +
            '<div class="rm-h">한국·해외 다를 때<small>역전</small></div></div>' +
          '<div class="rm-row"><div class="rm-k">핸디</div>' +
            '<div class="rm-c match" id="rm-handi-match">' + revCellMatch(st.handi.match, false) + '</div>' +
            '<div class="rm-c reverse" id="rm-handi-rev">' + revCellReverse(st.handi.reverse) + '</div></div>' +
          '<div class="rm-row"><div class="rm-k">언오바<small>U/O</small></div>' +
            '<div class="rm-c match" id="rm-uo-match">' + revCellMatch(st.uo.match, true) + '</div>' +
            '<div class="rm-c reverse" id="rm-uo-rev">' + revCellReverse(st.uo.reverse) + '</div></div>' +
        '</div>' +
        '<div class="revmat-wait">대기 ' + waitN + '건' + (voidN ? ' · 무효 ' + voidN + '건' : '') + '</div>';
    }
  }
  function onRevlogClick(e) {
    var b = e.target && e.target.closest ? e.target.closest('.rv-btn') : null;
    if (!b) return;
    var idx = Number(b.getAttribute('data-rev-idx'));
    var res = b.getAttribute('data-rev-res');
    if (!isFinite(idx)) return;
    var list = loadReversals();
    if (!list[idx]) return;
    var allowed = revResultOptions(list[idx]).map(function (o) { return o[0]; });
    if (allowed.indexOf(res) < 0) return;
    list[idx].result = (list[idx].result === res) ? '' : res; /* 같은 버튼 다시 탭 → 대기로 되돌림 */
    saveReversals(list);
    renderReversal();
  }


  /* 수동 수정: 기준점·핸디 입력 → 상태 반영 후 즉시 재계산 */
  function setLineOverride(which, raw) {
    var empty = (raw === '' || raw === null || raw === undefined);
    var v = numOrNull(raw);
    if (which === 'line') {
      if (empty) { S.lineOv = null; return true; }
      if (v === null || v < 1) return false;
      S.lineOv = round1(v);
      return true;
    }
    if (which === 'handi') {
      if (empty) { S.handiOv = null; return true; }
      if (v === null) return false;
      S.handiOv = round1(v);
      return true;
    }
    return false;
  }
  function setUsOverride(which, raw) {
    var empty = (raw === '' || raw === null || raw === undefined);
    var v = numOrNull(raw);
    if (which === 'line') {
      if (empty) { S.usLineOv = null; return true; }
      if (v === null || v < 1) return false;
      S.usLineOv = round1(v);
      return true;
    }
    if (which === 'handi') {
      if (empty) { S.usHandiOv = null; return true; }
      if (v === null) return false;
      S.usHandiOv = round1(v);
      return true;
    }
    return false;
  }
  function onManualInput(which, raw) {
    var ok = setLineOverride(which, raw);
    if (ok) renderComputed();
    return ok;
  }
  function onUsInput(which, raw) {
    var ok = setUsOverride(which, raw);
    if (ok) renderComputed();
    return ok;
  }
  function stepValue(which, delta) {
    var md = computeModel(S);
    var cur = (which === 'line') ? md.curLine : md.handi;
    var base = (cur !== null) ? cur : (which === 'handi' ? 0 : null);
    if (base === null) return false; /* 기준선 없음 → 직접 입력 */
    var nv = round1(base + Number(delta));
    if (which === 'line') { if (nv < 1) return false; S.lineOv = nv; }
    else S.handiOv = nv;
    renderComputed();
    return true;
  }
  function resetLineOverrides() {
    S.lineOv = null; S.handiOv = null;
    renderComputed();
  }

  function autoFmt(key, v) {
    if (v === null || v === undefined || !isFinite(v)) return '—';
    if (key === 'pts' || key === 'opp' || key === 'tot') return v.toFixed(1);
    if (key === 'ovr') return Math.round(v) + '%';
    if (key === 'dev') return signed(v);
    return String(v);
  }
  function advFmt(row, v) {
    if (v === null || v === undefined || !isFinite(v)) return '—';
    if (row.key === 'tp3' || row.key === 'fta' || row.key === 'tov') return v.toFixed(1) + '%';
    return v.toFixed(1);
  }

  function renderMatrix() {
    var hSt = teamVenue(S.lg, S.home, 'H');
    var aSt = teamVenue(S.lg, S.away, 'A');
    el('mx-home-name').textContent = S.home + ' (홈)';
    el('mx-away-name').textContent = S.away + ' (원정)';
    var metaEl = el('mx-meta');
    if (metaEl) metaEl.textContent = '홈 ' + hSt.n + 'G · 원정 ' + aSt.n + 'G (NB_DATA 최근 최대 10G)';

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

    /* NBA 고급 지표 6행 (ESPN 공개 API 실제 집계) — KBL·WKBL은 ESPN 미지원이라 숨김 */
    var th = statsTeam(S.lg, S.home), ta = statsTeam(S.lg, S.away);
    var stObj = getStats();
    if (S.lg === 'NBA' && (th || ta)) {
      ADV_ROWS.forEach(function (row) {
        var a = th ? th[row.key] : null, b = ta ? ta[row.key] : null;
        if (a === undefined) a = null;
        if (b === undefined) b = null;
        var w = barWidths(a, b);
        html += '<div class="mx-row adv" data-key="' + row.key + '">' +
          '<div class="mx-val home">' + advFmt(row, a) + '</div>' +
          '<div class="mx-bar left"><div class="mx-fill home" style="width:' + w[0] + '%"></div></div>' +
          '<div class="mx-label">' + row.label + '<small>' + row.sub + '</small></div>' +
          '<div class="mx-bar right"><div class="mx-fill away" style="width:' + w[1] + '%"></div></div>' +
          '<div class="mx-val away">' + advFmt(row, b) + '</div>' +
          '</div>';
      });
    }
    el('mx-body').innerHTML = html;

    var noteEl = el('mx-note');
    if (noteEl) {
      if (S.lg === 'NBA') {
        var lg = stObj.league || {};
        noteEl.textContent = '공격력·수비력·페이스·3점 시도율·자유투 비율·턴오버율 = ESPN 공개 API 실제 집계(' +
          (stObj.season || '-') + ' 정규시즌 · 30팀 ' + (lg.games || '-') + '경기). ' +
          'ORtg=100×득점/추정포제션 · DRtg=100×실점/상대 추정포제션 · Pace=경기당 (팀+상대 포제션)/2 · ' +
          '3PA%=3PA/FGA · FTA%=FTA/FGA · TOV%=TOV/(FGA+0.44×FTA+TOV). 값이 없는 항목은 —로 비웁니다.';
      } else {
        noteEl.textContent = 'KBL·WKBL은 ESPN 미지원이라 고급 지표 6개(공격력·수비력·페이스·3점 시도율·자유투 비율·턴오버율)는 표시하지 않고 위 5개 지표만 보여 줍니다.';
      }
    }
  }

  function renderFilters(md) {
    md = md || computeModel(S);
    var ouB = el('f-ou-badge'), ouD = el('f-ou-detail');
    ouB.textContent = md.ou.label;
    ouB.className = 'f-badge ' + md.ou.tone;
    ouD.textContent = md.vsLine === null
      ? '예상합 ' + md.sum.toFixed(1) + ' · 국내 기준선 없음'
      : '예상합 ' + md.sum.toFixed(1) + ' vs 기준 ' + md.refLine.toFixed(1) + ' (차 ' + signed(md.vsLine) + ')';

    var hAutoEl = el('f-handi-auto');
    if (hAutoEl) {
      hAutoEl.textContent = md.handi === null ? '—' : fmtHandi(md.handi);
      hAutoEl.className = 'handi-auto' + (md.handi === null ? ' none' : '');
    }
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
    var todayMs = startOfDay(nowDate()).getTime();
    /* 날짜가 이미 지난 '결과 미반영 예정' 행(NB_DATA 미갱신분)은 최근 7경기 표에서 제외 */
    var rowsOk = m.rows.filter(function (r) {
      if (r.ps) return true;
      var d = mdToDate(r.dt, nowDate());
      return !d || d.getTime() >= todayMs;
    });
    var h2hAll = rowsOk.filter(function (r) {
      return (r.h === S.home && r.a === S.away) || (r.h === S.away && r.a === S.home);
    });
    var h2h = h2hAll.slice(0, 7);
    var homeRows = rowsOk.filter(function (r) { return r.h === S.home; }).slice(0, 7);
    var awayRows = rowsOk.filter(function (r) { return r.a === S.away; }).slice(0, 7);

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
    var md = computeModel(S);
    renderChips(md);
    renderSummary(md);
    renderCompare(md);
    renderMatrix();
    renderFilters(md);
    renderTables();
    renderReviews();
    renderReversal();
    saveSession();
  }
  function renderComputed() {
    var md = computeModel(S);
    renderChips(md);
    renderSummary(md);
    renderCompare(md);
    renderFilters(md);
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
    S.hChip = ''; S.aChip = '';
    freshOverrides();
    renderAll();
  }
  function swapTeams() {
    var t = S.home; S.home = S.away; S.away = t;
    var c = S.hChip; S.hChip = S.aChip; S.aChip = c;
    /* 홈 기준 핸디는 홈·원정이 바뀌면 부호가 반대가 된다 */
    if (S.handiOv !== null) S.handiOv = round1(-S.handiOv);
    if (S.usHandiOv !== null) S.usHandiOv = round1(-S.usHandiOv);
    renderAll();
  }
  function onChipClick(e) {
    var b = e.target && e.target.closest ? e.target.closest('.chip') : null;
    if (!b) return;
    var side = b.getAttribute('data-side'), id = b.getAttribute('data-chip');
    if (!chipById(id)) return;
    if (side === 'home') S.hChip = (S.hChip === id) ? '' : id;
    else S.aChip = (S.aChip === id) ? '' : id;
    renderComputed();
  }
  function resetAutoChips() {
    S.hChip = ''; S.aChip = '';
    renderComputed();
  }
  function bindEvents() {
    el('lg-tabs').addEventListener('click', function (e) {
      var b = e.target && e.target.closest ? e.target.closest('.lg-tab') : null;
      if (!b) return;
      var lg = b.getAttribute('data-lg');
      if (!lg || lg === S.lg || LEAGUES.indexOf(lg) < 0) return;
      var d = pickDefault(lg);
      S = { lg: lg, home: d.home, away: d.away, hChip: '', aChip: '', lineOv: null, handiOv: null, usLineOv: null, usHandiOv: null };
      renderAll();
    });
    el('home-sel').addEventListener('change', function (e) { onTeamChange('home', e.target.value); });
    el('away-sel').addEventListener('change', function (e) { onTeamChange('away', e.target.value); });
    el('swap-btn').addEventListener('click', swapTeams);
    el('home-chips').addEventListener('click', onChipClick);
    el('away-chips').addEventListener('click', onChipClick);
    var reset = el('sched-reset');
    if (reset) reset.addEventListener('click', resetAutoChips);
    /* v3: 기준점·핸디 직접 수정 */
    function bindManualInput(id, which, isUs) {
      var inp = el(id);
      if (!inp) return;
      inp.addEventListener('input', function (e) {
        if (isUs) onUsInput(which, e.target.value); else onManualInput(which, e.target.value);
      });
      inp.addEventListener('blur', function () { renderComputed(); });
      inp.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') { e.preventDefault(); if (e.target.blur) e.target.blur(); }
      });
    }
    bindManualInput('line-in', 'line', false);
    bindManualInput('handi-in', 'handi', false);
    bindManualInput('us-line-in', 'line', true);
    bindManualInput('us-handi-in', 'handi', true);
    var editBox = el('edit-box');
    if (editBox) {
      editBox.addEventListener('click', function (e) {
        var b = e.target && e.target.closest ? e.target.closest('.step-btn') : null;
        if (!b) return;
        var tgt = b.getAttribute('data-target'), stp = Number(b.getAttribute('data-step'));
        if (!isFinite(stp)) return;
        stepValue(tgt, stp);
      });
    }
    var ereset = el('edit-reset');
    if (ereset) ereset.addEventListener('click', resetLineOverrides);
    var revlog = el('revlog-list');
    if (revlog) revlog.addEventListener('click', onRevlogClick);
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
    LEAGUES: LEAGUES, CHIPS: CHIPS, AUTO_ROWS: AUTO_ROWS, ADV_ROWS: ADV_ROWS,
    normTeam: normTeam, parseScore: parseScore, idx: idx, teamVenue: teamVenue,
    classify: classify, expected: expected, computeModel: computeModel,
    ouVerdict: ouVerdict, handiVerdict: handiVerdict, garbageVerdict: garbageVerdict,
    lineMoveVerdict: lineMoveVerdict, barWidths: barWidths, signed: signed, fmtHandi: fmtHandi,
    mdToDate: mdToDate, isoToDate: isoToDate, teamGames: teamGames,
    autoMatch: autoMatch, autoChipFor: autoChipFor, autoDetail: autoDetail, targetDateFor: targetDateFor,
    statsTeam: statsTeam, pickDefault: pickDefault, pickLineEntry: pickLineEntry,
    modelScores: modelScores, findUsOdds: findUsOdds, compareLines: compareLines,
    ouProbs: ouProbs, normCdf: normCdf, numOrNull: numOrNull, sigmasFor: sigmasFor,
    onManualInput: onManualInput, onUsInput: onUsInput, stepValue: stepValue,
    resetLineOverrides: resetLineOverrides, renderComputed: renderComputed, renderAll: renderAll,
    favSide: favSide, loadReversals: loadReversals, saveReversals: saveReversals, revStats: revStats,
    renderReversal: renderReversal, onRevlogClick: onRevlogClick, REV_KEY: REV_KEY, REV_SEED: REV_SEED,
    state: function () { return S; }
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
