/* 토토 통계 — app logic (no external dependencies) */
(function () {
  'use strict';

  var DATA = window.TOTO_DATA || { leagues: [] };
  var LEAGUES = DATA.leagues || [];
  var byId = {};
  LEAGUES.forEach(function (l) { byId[l.id] = l; });

  var PATTERNS = ['123', '132', '321', '312'];
  var PATTERN_NAMES = { '123': '승무패', '132': '승패무', '321': '패무승', '312': '패승무', '213': '무승패', '231': '무패승' };
  var DIGITS = {
    '1': { name: '승', long: '홈승', dot: 'win' },
    '2': { name: '무', long: '무승부', dot: 'draw' },
    '3': { name: '패', long: '원정승', dot: 'loss' }
  };

  var state = {
    view: 'home',
    sortMetric: 'draw',
    leagueId: LEAGUES[0] ? LEAGUES[0].id : '',
    detailSplit: 'overall',
    detailSort: { key: 'pos', dir: 'asc' },
    search: '',
    compareLeague: LEAGUES[0] ? LEAGUES[0].id : '',
    compareHome: 0,
    compareAway: 1,
    patternLeague: LEAGUES[0] ? LEAGUES[0].id : '',
    crossPattern: '123',
    calcPattern: null,
    deferredPrompt: null,
    justInstalled: false,
    standalone: false,
    installTrigger: null
  };

  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function fmtDate(iso) { return String(iso || '').replace(/-/g, '.'); }
  function fmtInt(n) { return Number(n).toLocaleString('ko-KR'); }
  function pct(n, d) { return d > 0 ? (n / d) * 100 : 0; }
  function p1(x) { return (Math.round(x * 10) / 10).toFixed(1); }
  function pctStr(n, d) { return p1(pct(n, d)) + '%'; }
  function ppg(stat) { return stat.p > 0 ? stat.pts / stat.p : 0; }
  function gdStr(v) { return (v > 0 ? '+' : '') + v; }
  function formName(r) { return r === 'W' ? '승' : r === 'D' ? '무' : '패'; }
  function formPoints(form) {
    return (form || []).reduce(function (sum, r) { return sum + (r === 'W' ? 3 : r === 'D' ? 1 : 0); }, 0);
  }

  function statFor(team, split) {
    if (split === 'overall' || !team[split]) {
      return { p: team.p, w: team.w, d: team.d, l: team.l, gf: team.gf, ga: team.ga, pts: team.pts };
    }
    var s = team[split];
    return { p: s.p, w: s.w, d: s.d, l: s.l, gf: s.gf, ga: s.ga, pts: 3 * s.w + s.d };
  }

  function summaryFor(league) {
    var totalP = 0, goals = 0, hasSplits = true;
    var sumW = 0, sumD = 0, sumL = 0;
    var sumHW = 0, sumHD = 0, sumAW = 0;
    league.teams.forEach(function (t) {
      totalP += t.p; goals += t.gf;
      sumW += t.w; sumD += t.d; sumL += t.l;
      if (t.home && t.away) {
        sumHW += t.home.w; sumHD += t.home.d; sumAW += t.away.w;
      } else {
        hasSplits = false;
      }
    });
    var matches = totalP / 2;
    var segs, rates;
    if (hasSplits) {
      var hp = pct(sumHW, matches), dp = pct(sumHD, matches), ap = pct(sumAW, matches);
      segs = [
        { key: 'home', label: '홈승', pct: hp, count: sumHW, dot: 'home' },
        { key: 'draw', label: '무승부', pct: dp, count: sumHD, dot: 'draw' },
        { key: 'away', label: '원정승', pct: ap, count: sumAW, dot: 'away' }
      ];
      rates = { draw: dp, home: hp, away: ap };
    } else {
      var w = sumW, d = sumD / 2, l = sumL;
      var wp = pct(w, matches), dp2 = pct(d, matches), lp = pct(l, matches);
      segs = [
        { key: 'win', label: '승', pct: wp, count: w, dot: 'win' },
        { key: 'draw', label: '무승부', pct: dp2, count: d, dot: 'draw' },
        { key: 'loss', label: '패', pct: lp, count: l, dot: 'loss' }
      ];
      rates = { draw: dp2, home: null, away: null };
    }
    return {
      matches: matches,
      goals: goals,
      avgGoals: matches > 0 ? goals / matches : 0,
      hasSplits: hasSplits,
      segs: segs,
      rates: rates
    };
  }

  function teamSegments(stat) {
    return [
      { key: 'win', label: '승', pct: pct(stat.w, stat.p) },
      { key: 'draw', label: '무', pct: pct(stat.d, stat.p) },
      { key: 'loss', label: '패', pct: pct(stat.l, stat.p) }
    ];
  }

  function wlBar(segs, extraClass) {
    var aria = segs.map(function (s) { return s.label + ' ' + p1(s.pct) + '%'; }).join(', ');
    return '<div class="wl-bar ' + (extraClass || '') + '" role="img" aria-label="' + esc(aria) + '">' +
      segs.map(function (s) {
        return '<span class="' + s.key + '" style="width:' + Math.max(0, s.pct).toFixed(2) + '%"></span>';
      }).join('') + '</div>';
  }

  function legend(segs, compact) {
    return '<div class="wl-legend' + (compact ? ' compact' : '') + '">' + segs.map(function (s) {
      return '<div class="wl-legend-item"><span class="dot ' + (s.dot || s.key) + '"></span>' +
        '<span class="lbl">' + esc(s.label) + '</span><strong>' + p1(s.pct) + '%</strong></div>';
    }).join('') + '</div>';
  }

  function formDots(form, size) {
    if (!form || !form.length) return '';
    var label = form.map(function (r) { return formName(r); }).join(' ');
    return '<span class="form-dots" role="img" aria-label="최근 경기 폼: ' + esc(label) + '">' +
      form.map(function (r) {
        var cls = r === 'W' ? 'w' : r === 'D' ? 'd' : 'l';
        return '<span class="form-dot ' + (size || '') + ' ' + cls + '" aria-hidden="true">' + formName(r) + '</span>';
      }).join('') + '</span>';
  }

  function miniBar(stat) {
    var segs = teamSegments(stat);
    return '<span class="mini-bar" aria-hidden="true">' + segs.map(function (s) {
      return '<span class="' + s.key + '" style="width:' + Math.max(0, s.pct).toFixed(2) + '%"></span>';
    }).join('') + '</span>';
  }

  /* ── Home / overview ───────────────────────────── */
  var SORT_DEFS = [
    { key: 'draw', label: '무승부율' },
    { key: 'home', label: '홈승률' },
    { key: 'goals', label: '평균득점' },
    { key: 'matches', label: '경기수' }
  ];

  function renderSortBar() {
    var el = $('#sortBar');
    if (!el) return;
    el.innerHTML = SORT_DEFS.map(function (d) {
      var active = state.sortMetric === d.key;
      return '<button type="button" class="seg-btn' + (active ? ' active' : '') + '" data-sort="' + d.key +
        '" aria-pressed="' + active + '">' + d.label + '</button>';
    }).join('');
  }

  function overviewSortVal(item, metric) {
    if (metric === 'home') return item.summary.rates.home == null ? -1 : item.summary.rates.home;
    if (metric === 'goals') return item.summary.avgGoals;
    if (metric === 'matches') return item.summary.matches;
    return item.summary.rates.draw;
  }

  function renderHomeList() {
    var el = $('#leagueList');
    if (!el) return;
    var items = LEAGUES.map(function (l, i) { return { league: l, idx: i, summary: summaryFor(l) }; });
    items.sort(function (a, b) {
      return (overviewSortVal(b, state.sortMetric) - overviewSortVal(a, state.sortMetric)) || (a.idx - b.idx);
    });
    el.innerHTML = items.map(function (item, rankIdx) {
      var l = item.league, s = item.summary;
      return '<button type="button" class="league-card" data-league="' + l.id + '" aria-label="' + esc(l.ko) + ' 상세 통계 보기">' +
        '<div class="lc-top">' +
          '<div class="lc-left"><span class="lc-rank">' + (rankIdx + 1) + '</span>' +
            '<div class="min0"><div class="lc-name-row"><span class="lc-name">' + esc(l.ko) + '</span>' +
              '<span class="season-tag">' + esc(l.season) + '</span></div>' +
              '<div class="lc-meta">' + esc(l.country) + ' · ' + fmtInt(s.matches) + '경기 · 경기당 ' + s.avgGoals.toFixed(2) + '골</div>' +
            '</div>' +
          '</div>' +
          '<svg class="lc-chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 7 7-7 7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>' +
        '</div>' +
        wlBar(s.segs) +
        legend(s.segs) +
      '</button>';
    }).join('');
  }

  function renderHome() {
    if (!LEAGUES.length) return;
    var summaries = LEAGUES.map(function (l) { return { league: l, summary: summaryFor(l) }; });
    var totalTeams = LEAGUES.reduce(function (n, l) { return n + l.teams.length; }, 0);
    var totalMatches = summaries.reduce(function (n, x) { return n + x.summary.matches; }, 0);
    var heroSub = $('#heroSub');
    if (heroSub) heroSub.textContent = LEAGUES.length + '개 리그 · ' + totalTeams + '개 팀 · ' + fmtInt(totalMatches) + '경기 누적';

    var drawLeader = summaries.slice().sort(function (a, b) {
      return (b.summary.rates.draw - a.summary.rates.draw) || (b.summary.matches - a.summary.matches);
    })[0];
    var homeLeader = summaries.filter(function (x) { return x.summary.hasSplits; }).sort(function (a, b) {
      return (b.summary.rates.home - a.summary.rates.home) || (b.summary.matches - a.summary.matches);
    })[0];
    var goalsLeader = summaries.slice().sort(function (a, b) {
      return (b.summary.avgGoals - a.summary.avgGoals) || (b.summary.matches - a.summary.matches);
    })[0];

    var kpi = $('#kpiGrid');
    if (kpi) {
      kpi.innerHTML =
        '<div class="kpi-card"><div class="kpi-label"><i class="draw"></i>무승부율 1위</div>' +
          '<div class="kpi-value">' + p1(drawLeader.summary.rates.draw) + '<small>%</small></div>' +
          '<div class="kpi-league">' + esc(drawLeader.league.ko) + '</div></div>' +
        '<div class="kpi-card"><div class="kpi-label"><i class="home"></i>홈승률 1위</div>' +
          '<div class="kpi-value">' + (homeLeader ? p1(homeLeader.summary.rates.home) + '<small>%</small>' : '-') + '</div>' +
          '<div class="kpi-league">' + esc(homeLeader ? homeLeader.league.ko : '분리 데이터 없음') + '</div></div>' +
        '<div class="kpi-card"><div class="kpi-label"><i class="goal"></i>평균 득점 1위</div>' +
          '<div class="kpi-value">' + goalsLeader.summary.avgGoals.toFixed(2) + '<small>골</small></div>' +
          '<div class="kpi-league">' + esc(goalsLeader.league.ko) + '</div></div>';
    }
    renderSortBar();
    renderHomeList();
  }

  /* ── League detail ─────────────────────────────── */
  function renderChips() {
    ['europe', 'asia'].forEach(function (group) {
      var el = $(group === 'europe' ? '#chipsEurope' : '#chipsAsia');
      if (!el) return;
      el.innerHTML = LEAGUES.filter(function (l) { return l.group === group; }).map(function (l) {
        var active = l.id === state.leagueId;
        return '<button type="button" class="chip' + (active ? ' active' : '') + '" data-league="' + l.id +
          '" aria-pressed="' + active + '">' + esc(l.shortKo || l.ko) + '</button>';
      }).join('');
    });
  }

  function topDrawTeams(league) {
    return league.teams.slice().sort(function (a, b) {
      return (pct(b.d, b.p) - pct(a.d, a.p)) || (b.d - a.d) || (a.pos - b.pos);
    }).slice(0, 3);
  }
  function topScoringTeams(league) {
    return league.teams.slice().sort(function (a, b) {
      return ((b.gf / b.p) - (a.gf / a.p)) || (b.gf - a.gf) || (a.pos - b.pos);
    }).slice(0, 3);
  }
  function strongestVenue(league, split) {
    return league.teams.filter(function (t) { return !!t[split]; }).slice().sort(function (a, b) {
      var as = a[split], bs = b[split];
      return (pct(bs.w, bs.p) - pct(as.w, as.p)) ||
        (ppg(statFor(b, split)) - ppg(statFor(a, split))) || (a.pos - b.pos);
    })[0];
  }
  function topFormTeams(league) {
    return league.teams.filter(function (t) { return t.form && t.form.length; }).map(function (t) {
      return {
        t: t,
        pts: formPoints(t.form),
        wins: t.form.filter(function (r) { return r === 'W'; }).length
      };
    }).sort(function (a, b) {
      return (b.pts - a.pts) || (b.wins - a.wins) || (a.t.pos - b.t.pos);
    }).slice(0, 3);
  }

  function renderLeagueHeader(league) {
    var s = summaryFor(league);
    var leader = league.teams.filter(function (t) { return t.pos === 1; })[0] || league.teams[0];
    var segmentHint = s.hasSplits ? '홈승 · 무승부 · 원정승' : '승 · 무승부 · 패';
    var barTitle = s.hasSplits ? '전체 결과 비율' : '전체 승·무·패 비율';
    $('#leagueHeader').innerHTML =
      '<div class="lg-card">' +
        '<div class="lg-top">' +
          '<div class="min0">' +
            '<span class="country-badge">' + esc(league.country) + '</span>' +
            '<h2 class="lg-title" id="leagueTitle">' + esc(league.ko) + '</h2>' +
            '<p class="lg-en">' + esc(league.en) + ' · ' + esc(league.season) + ' 시즌 · ' + league.teams.length + '개 팀</p>' +
          '</div>' +
          '<span class="cutoff-chip">' + fmtDate(league.cutoff) + ' 기준</span>' +
        '</div>' +
        '<div class="lg-meta">' +
          '<div class="hmeta"><div class="k">반영 경기</div><div class="v">' + fmtInt(s.matches) + '<small>경기</small></div></div>' +
          '<div class="hmeta"><div class="k">평균 득점</div><div class="v">' + s.avgGoals.toFixed(2) + '<small>골</small></div></div>' +
          '<div class="hmeta"><div class="k">데이터 기준일</div><div class="v date">' + fmtDate(league.cutoff) + '</div></div>' +
        '</div>' +
        '<div class="lg-bar-head"><span>' + barTitle + '</span><span class="tiny">' + segmentHint + '</span></div>' +
        wlBar(s.segs, 'lg') +
        legend(s.segs) +
        '<div class="lg-leader-line">선두 <strong>' + esc(leader.ko) + '</strong> · 승점 ' + leader.pts +
          (leader.deduction ? ' (감점 ' + leader.deduction + ' 반영)' : '') +
          ' · 경기당 ' + (leader.pts / leader.p).toFixed(2) + '점</div>' +
      '</div>';
  }

  function renderInsights(league) {
    var draws = topDrawTeams(league);
    var homeStrong = strongestVenue(league, 'home');
    var awayStrong = strongestVenue(league, 'away');
    var scoring = topScoringTeams(league);
    var formTeams = topFormTeams(league);
    var leader = league.teams.filter(function (t) { return t.pos === 1; })[0] || league.teams[0];

    var drawCard =
      '<div class="insight-card">' +
        '<div class="ic-head"><h4>무승부 최다 팀</h4><span class="ic-label draw">TOP 3</span></div>' +
        '<ol class="rank-list">' +
          draws.map(function (t, i) {
            return '<li><span class="rl-pos">' + (i + 1) + '</span>' +
              '<div class="rl-main"><span class="rl-name" title="' + esc(t.ko) + '">' + esc(t.ko) + '</span>' +
              '<span class="rl-sub">' + t.d + '무 · ' + t.p + '경기</span></div>' +
              '<strong>' + p1(pct(t.d, t.p)) + '%</strong></li>';
          }).join('') +
        '</ol>' +
      '</div>';

    var strengthCard =
      '<div class="insight-card">' +
        '<div class="ic-head"><h4>홈·원정 최강 팀</h4><span class="ic-label win">승률 1위</span></div>' +
        (homeStrong && awayStrong
          ? '<div class="strength-list">' +
              '<div class="strength-item"><div class="st-head"><span class="venue-pill home">홈</span><span class="st-name" title="' + esc(homeStrong.ko) + '">' + esc(homeStrong.ko) + '</span></div>' +
                '<div class="st-stat"><strong>' + p1(pct(homeStrong.home.w, homeStrong.home.p)) + '%</strong><span>홈승률 · ' + ppg(statFor(homeStrong, 'home')).toFixed(2) + '점/경기</span></div></div>' +
              '<div class="strength-item"><div class="st-head"><span class="venue-pill away">원정</span><span class="st-name" title="' + esc(awayStrong.ko) + '">' + esc(awayStrong.ko) + '</span></div>' +
                '<div class="st-stat"><strong>' + p1(pct(awayStrong.away.w, awayStrong.away.p)) + '%</strong><span>원정승률 · ' + ppg(statFor(awayStrong, 'away')).toFixed(2) + '점/경기</span></div></div>' +
            '</div>'
          : '<div class="form-empty">홈·원정 분리 데이터가 없어 전체 성적만 제공합니다.</div>') +
      '</div>';

    var scoringCard =
      '<div class="insight-card">' +
        '<div class="ic-head"><h4>다득점 팀</h4><span class="ic-label away">경기당</span></div>' +
        '<ol class="rank-list">' +
          scoring.map(function (t, i) {
            return '<li><span class="rl-pos">' + (i + 1) + '</span>' +
              '<div class="rl-main"><span class="rl-name" title="' + esc(t.ko) + '">' + esc(t.ko) + '</span>' +
              '<span class="rl-sub">' + t.gf + '골 · ' + t.p + '경기</span></div>' +
              '<strong>' + (t.gf / t.p).toFixed(2) + '</strong></li>';
          }).join('') +
        '</ol>' +
      '</div>';

    var fourthCard;
    if (formTeams.length) {
      fourthCard =
        '<div class="insight-card">' +
          '<div class="ic-head"><h4>최근 폼 좋은 팀</h4><span class="ic-label win">최근 5경기</span></div>' +
          '<ol class="rank-list">' +
            formTeams.map(function (row, i) {
              return '<li><span class="rl-pos">' + (i + 1) + '</span>' +
                '<div class="rl-main"><span class="rl-name" title="' + esc(row.t.ko) + '">' + esc(row.t.ko) + '</span>' +
                formDots(row.t.form, 'sm') + '</div>' +
                '<strong>' + row.pts + '점</strong></li>';
            }).join('') +
          '</ol>' +
        '</div>';
    } else {
      fourthCard =
        '<div class="insight-card">' +
          '<div class="ic-head"><h4>리그 선두</h4><span class="ic-label">승점</span></div>' +
          '<div class="leader-block">' +
            '<div class="lb-rank">' + esc(league.season) + ' 시즌 1위</div>' +
            '<div class="lb-name">' + esc(leader.ko) + '</div>' +
            '<div class="lb-points"><strong>' + leader.pts + '</strong><span>점</span></div>' +
            '<div class="lb-sub">' + leader.p + '경기 · 경기당 ' + (leader.pts / leader.p).toFixed(2) + '점 · 득실 ' + gdStr(leader.gf - leader.ga) + '</div>' +
          '</div>' +
        '</div>';
    }

    $('#insightGrid').innerHTML = drawCard + strengthCard + scoringCard + fourthCard;
  }

  function renderSplitToggle(league) {
    var hasSplits = league.teams.every(function (t) { return t.home && t.away; });
    if (!hasSplits) state.detailSplit = 'overall';
    var defs = [
      { key: 'overall', label: '전체' },
      { key: 'home', label: '홈' },
      { key: 'away', label: '원정' }
    ];
    $('#splitToggle').innerHTML = defs.map(function (d) {
      var disabled = d.key !== 'overall' && !hasSplits;
      var active = state.detailSplit === d.key;
      return '<button type="button" class="seg-btn' + (active ? ' active' : '') + '" data-split="' + d.key + '"' +
        (disabled ? ' disabled aria-disabled="true" title="홈·원정 분리 데이터 없음"' : '') +
        ' aria-pressed="' + active + '">' + d.label + '</button>';
    }).join('');
    var note = $('#splitNote');
    if (note) {
      note.hidden = hasSplits;
      note.textContent = hasSplits ? '' : '이 리그는 홈·원정 분리 데이터가 없어 전체 성적만 제공합니다.';
    }
  }

  var TEAM_COLS = [
    { key: 'pos', label: '순위' },
    { key: 'p', label: '경기' },
    { key: 'pts', label: '승점' },
    { key: 'w', label: '승' },
    { key: 'd', label: '무' },
    { key: 'l', label: '패' },
    { key: 'winPct', label: '승률' },
    { key: 'drawPct', label: '무승부율' },
    { key: 'lossPct', label: '패율' },
    { key: 'gf', label: '득점' },
    { key: 'ga', label: '실점' },
    { key: 'gd', label: '득실' }
  ];

  function colValue(team, split, key) {
    var s = statFor(team, split);
    switch (key) {
      case 'pos': return team.pos;
      case 'p': return s.p;
      case 'pts': return s.pts;
      case 'w': return s.w;
      case 'd': return s.d;
      case 'l': return s.l;
      case 'winPct': return pct(s.w, s.p);
      case 'drawPct': return pct(s.d, s.p);
      case 'lossPct': return pct(s.l, s.p);
      case 'gf': return s.gf;
      case 'ga': return s.ga;
      case 'gd': return s.gf - s.ga;
      default: return 0;
    }
  }

  function renderTeamTable(league) {
    var hasSplits = league.teams.every(function (t) { return t.home && t.away; });
    var split = hasSplits ? state.detailSplit : 'overall';
    var rawQuery = state.search.trim().toLowerCase();
    var q = rawQuery.replace(/\s+/g, '');
    var filtered = league.teams.filter(function (t) {
      if (!q) return true;
      return (t.ko + ' ' + t.en).toLowerCase().replace(/\s+/g, '').indexOf(q) !== -1;
    });
    var sortKey = state.detailSort.key;
    var sortDir = state.detailSort.dir;
    var sorted = filtered.slice().sort(function (a, b) {
      var va = colValue(a, split, sortKey);
      var vb = colValue(b, split, sortKey);
      if (va !== vb) return sortDir === 'asc' ? va - vb : vb - va;
      return a.pos - b.pos;
    });

    function headerFor(col) {
      var active = sortKey === col.key;
      var ariaSort = active ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none';
      return '<th scope="col" aria-sort="' + ariaSort + '">' +
        '<button type="button" class="sort-btn' + (active ? ' active' : '') + '" data-sort-key="' + col.key + '" title="' + col.label + ' 기준 정렬">' +
        col.label + '<span class="sort-arrow" aria-hidden="true">' + (active ? (sortDir === 'asc' ? '▲' : '▼') : '↕') + '</span></button></th>';
    }

    var header = '<tr>' + headerFor(TEAM_COLS[0]) + '<th scope="col" class="th-team">팀</th>' +
      TEAM_COLS.slice(1).map(headerFor).join('') + '</tr>';

    var body;
    if (!sorted.length) {
      body = '<tr class="empty-row"><td colspan="13">' +
        (q ? '검색 결과가 없습니다. 다른 팀 이름으로 찾아보세요.' : '표시할 팀이 없습니다.') + '</td></tr>';
    } else {
      body = sorted.map(function (t) {
        var s = statFor(t, split);
        var gd = s.gf - s.ga;
        var gdClass = gd > 0 ? 'gd-pos' : gd < 0 ? 'gd-neg' : '';
        var cut = (split === 'overall' && t.deduction)
          ? '<span class="cut-badge" title="승점 ' + t.deduction + '점 감점 반영">-' + t.deduction + '</span>' : '';
        var dots = t.form && t.form.length ? formDots(t.form, 'sm') : '';
        return '<tr>' +
          '<td>' + t.pos + '</td>' +
          '<td><div class="team-cell-name"><span class="team-ko" title="' + esc(t.ko) + ' · ' + esc(t.en) + '">' + esc(t.ko) + '</span></div>' +
            '<div class="tea-sub">' + miniBar(s) + dots + '</div></td>' +
          '<td>' + s.p + '</td>' +
          '<td class="pts">' + s.pts + cut + '</td>' +
          '<td>' + s.w + '</td><td>' + s.d + '</td><td>' + s.l + '</td>' +
          '<td class="pct">' + p1(pct(s.w, s.p)) + '%</td>' +
          '<td class="pct">' + p1(pct(s.d, s.p)) + '%</td>' +
          '<td class="pct">' + p1(pct(s.l, s.p)) + '%</td>' +
          '<td>' + s.gf + '</td><td>' + s.ga + '</td>' +
          '<td class="' + gdClass + '">' + gdStr(gd) + '</td>' +
        '</tr>';
      }).join('');
    }

    $('#teamTableWrap').innerHTML = '<table class="team-table" id="teamTable"><thead>' + header + '</thead><tbody>' + body + '</tbody></table>';
    var countEl = $('#teamCount');
    if (countEl) countEl.textContent = q ? (sorted.length + '개 팀 검색됨') : (league.teams.length + '개 팀 · 정렬 가능');
  }

  function renderSource(league) {
    var links = [{ url: league.sourceUrl, label: '순위·승무패 원문' }];
    if (league.splitsSourceUrl && league.splitsSourceUrl !== league.sourceUrl) {
      links.push({ url: league.splitsSourceUrl, label: '홈·원정 분리 출처' });
    }
    if (league.formSourceUrl && !links.some(function (x) { return x.url === league.formSourceUrl; })) {
      links.push({ url: league.formSourceUrl, label: '최근 폼 출처' });
    }
    var notes = league.notes || [];
    $('#leagueSource').innerHTML =
      '<div class="source-title">데이터 출처 · ' + fmtDate(league.cutoff) + ' 기준</div>' +
      '<div class="source-meta">' + esc(league.sourceNote || '') + '</div>' +
      (notes.length ? '<ul class="source-notes">' + notes.map(function (n) { return '<li>' + esc(n) + '</li>'; }).join('') + '</ul>' : '') +
      '<div class="source-links">' + links.map(function (link) {
        return '<a class="src-link" href="' + esc(link.url) + '" target="_blank" rel="noopener noreferrer">' + esc(link.label) + ' <span aria-hidden="true">↗</span></a>';
      }).join('') + '</div>';
  }

  function renderDetail() {
    var league = byId[state.leagueId];
    if (!league) return;
    renderChips();
    renderLeagueHeader(league);
    renderInsights(league);
    renderSplitToggle(league);
    renderTeamTable(league);
    renderSource(league);
    var input = $('#teamSearch');
    if (input && input.value !== state.search) input.value = state.search;
    var clear = $('#searchClear');
    if (clear) clear.hidden = !state.search;
  }

  function openLeague(id) {
    state.leagueId = byId[id] ? id : (LEAGUES[0] ? LEAGUES[0].id : '');
    state.detailSplit = 'overall';
    state.detailSort = { key: 'pos', dir: 'asc' };
    state.search = '';
    var input = $('#teamSearch');
    if (input) input.value = '';
  }

  /* ── Compare tab ───────────────────────────────── */
  function initCompareSelectors() {
    var ls = $('#compareLeague');
    if (!ls) return;
    ls.innerHTML = ['europe', 'asia'].map(function (group) {
      return '<optgroup label="' + (group === 'europe' ? '유럽 6대' : '한·일 3대') + '">' +
        LEAGUES.filter(function (l) { return l.group === group; }).map(function (l) {
          return '<option value="' + l.id + '">' + esc(l.ko) + ' (' + esc(l.season) + ')</option>';
        }).join('') + '</optgroup>';
    }).join('');
    ls.value = state.compareLeague;
  }

  function syncCompareSelects() {
    var l = byId[state.compareLeague];
    if (!l) return;
    $('#compareLeague').value = state.compareLeague;
    $('#compareHome').value = String(state.compareHome);
    $('#compareAway').value = String(state.compareAway);
  }

  function fillCompareTeams() {
    var l = byId[state.compareLeague];
    if (!l) return;
    var opts = l.teams.map(function (t, i) {
      return '<option value="' + i + '">' + t.pos + '. ' + esc(t.ko) + '</option>';
    }).join('');
    $('#compareHome').innerHTML = opts;
    $('#compareAway').innerHTML = opts;
    syncCompareSelects();
  }

  function duelTable(leftName, rightName, rows) {
    return '<div class="duel-list">' +
      '<div class="duel-head"><span>' + esc(leftName) + '</span><span>지표</span><span>' + esc(rightName) + '</span></div>' +
      rows.map(function (r) {
        var lc = 'duel-val', rc = 'duel-val right';
        if ((r.higher === true || r.higher === false) && Math.abs(r.lv - r.rv) > 1e-9) {
          var leftBetter = r.higher ? r.lv > r.rv : r.lv < r.rv;
          if (leftBetter) lc += ' lead'; else rc += ' lead';
        }
        return '<div class="duel-row"><div class="' + lc + '">' + r.lf + '</div>' +
          '<div class="duel-label">' + esc(r.label) + '</div>' +
          '<div class="' + rc + '">' + r.rf + '</div></div>';
      }).join('') + '</div>';
  }

  function venueBlock(team, stat, cls, label, blockTitle) {
    var pills = cls ? 'venue-pill ' + cls : 'venue-pill';
    return '<div class="venue-block">' +
      '<div class="vb-head"><span class="' + pills + '">' + label + '</span><strong title="' + esc(team.ko) + '">' + esc(team.ko) + '</strong></div>' +
      '<div class="vb-games tiny">' + blockTitle + ' ' + stat.p + '경기</div>' +
      wlBar(teamSegments(stat), 'cmp') +
      '<div class="vb-stats">' +
        '<div><span>승</span><strong>' + p1(pct(stat.w, stat.p)) + '%</strong></div>' +
        '<div><span>무</span><strong>' + p1(pct(stat.d, stat.p)) + '%</strong></div>' +
        '<div><span>패</span><strong>' + p1(pct(stat.l, stat.p)) + '%</strong></div>' +
      '</div>' +
    '</div>';
  }

  function venueMetricRows(left, right, lStat, rStat) {
    return [
      { label: '승률', lv: pct(lStat.w, lStat.p), rv: pct(rStat.w, rStat.p), lf: p1(pct(lStat.w, lStat.p)) + '%', rf: p1(pct(rStat.w, rStat.p)) + '%', higher: true },
      { label: '무승부율', lv: pct(lStat.d, lStat.p), rv: pct(rStat.d, rStat.p), lf: p1(pct(lStat.d, lStat.p)) + '%', rf: p1(pct(rStat.d, rStat.p)) + '%', higher: null },
      { label: '패율', lv: pct(lStat.l, lStat.p), rv: pct(rStat.l, rStat.p), lf: p1(pct(lStat.l, lStat.p)) + '%', rf: p1(pct(rStat.l, rStat.p)) + '%', higher: false },
      { label: '경기당 득점', lv: lStat.gf / lStat.p, rv: rStat.gf / rStat.p, lf: (lStat.gf / lStat.p).toFixed(2), rf: (rStat.gf / rStat.p).toFixed(2), higher: true },
      { label: '경기당 실점', lv: lStat.ga / lStat.p, rv: rStat.ga / rStat.p, lf: (lStat.ga / lStat.p).toFixed(2), rf: (rStat.ga / rStat.p).toFixed(2), higher: false },
      { label: '경기당 승점', lv: ppg(lStat), rv: ppg(rStat), lf: ppg(lStat).toFixed(2), rf: ppg(rStat).toFixed(2), higher: true }
    ];
  }

  function referenceFor(hasSplit, hStat, aStat) {
    var hWin = pct(hStat.w, hStat.p), hDraw = pct(hStat.d, hStat.p), hLoss = pct(hStat.l, hStat.p);
    var aWin = pct(aStat.w, aStat.p), aDraw = pct(aStat.d, aStat.p), aLoss = pct(aStat.l, aStat.p);
    var rawHome = (hWin + aLoss) / 2;
    var rawDraw = (hDraw + aDraw) / 2;
    var rawAway = (hLoss + aWin) / 2;
    var total = rawHome + rawDraw + rawAway || 1;
    var home = Math.round((rawHome / total) * 1000) / 10;
    var draw = Math.round((rawDraw / total) * 1000) / 10;
    var away = Math.round((100 - home - draw) * 10) / 10;
    if (away < 0) away = 0;
    return {
      home: home, draw: draw, away: away,
      rawHome: rawHome, rawDraw: rawDraw, rawAway: rawAway,
      hWin: hWin, aLoss: aLoss, hDraw: hDraw, aDraw: aDraw, hLoss: hLoss, aWin: aWin
    };
  }

  function buildCompareHtml(league) {
    var h = league.teams[state.compareHome];
    var a = league.teams[state.compareAway];
    if (!h || !a) return '';
    var hasSplit = !!(h.home && h.away && a.home && a.away);
    var ho = statFor(h, 'overall'), ao = statFor(a, 'overall');
    var hs = hasSplit ? statFor(h, 'home') : ho;
    var as = hasSplit ? statFor(a, 'away') : ao;
    var homeLabel = hasSplit ? '홈' : '전체';
    var awayLabel = hasSplit ? '원정' : '전체';
    var homeScope = hasSplit ? '홈 경기' : '전체 경기';
    var awayScope = hasSplit ? '원정 경기' : '전체 경기';

    var hero =
      '<div class="cmp-card hero-match">' +
        '<div class="matchup">' +
          '<div class="m-team home"><span class="venue-pill home">홈</span><strong title="' + esc(h.ko) + '">' + esc(h.ko) + '</strong><small>리그 ' + h.pos + '위 · 승점 ' + h.pts + '</small></div>' +
          '<div class="m-vs" aria-hidden="true">VS</div>' +
          '<div class="m-team away"><span class="venue-pill away">원정</span><strong title="' + esc(a.ko) + '">' + esc(a.ko) + '</strong><small>리그 ' + a.pos + '위 · 승점 ' + a.pts + '</small></div>' +
        '</div>' +
        '<div class="matchup-meta">' + esc(league.ko) + ' · ' + esc(league.season) + ' 시즌 · ' + fmtDate(league.cutoff) + ' 기준</div>' +
      '</div>';

    var venueCard =
      '<div class="cmp-card">' +
        '<div class="cmp-head"><h3>' + (hasSplit ? '홈팀 홈 경기 vs 원정팀 원정 경기' : '전체 성적 비교') + '</h3>' +
          '<span class="tiny">' + (hasSplit ? '시즌 누적 홈·원정 성적' : '홈·원정 분리 없음') + '</span></div>' +
        '<div class="venue-grid">' +
          venueBlock(h, hs, hasSplit ? 'home' : '', homeLabel, hasSplit ? '홈' : '전체') +
          venueBlock(a, as, hasSplit ? 'away' : '', awayLabel, hasSplit ? '원정' : '전체') +
        '</div>' +
        duelTable(h.ko, a.ko, venueMetricRows(h.ko, a.ko, hs, as)) +
      '</div>';

    var overallCard =
      '<div class="cmp-card">' +
        '<div class="cmp-head"><h3>전체 리그 성적 비교</h3><span class="tiny">리그 전체 경기 기준</span></div>' +
        '<div class="venue-grid">' +
          venueBlock(h, ho, '', '전체', '전체') +
          venueBlock(a, ao, '', '전체', '전체') +
        '</div>' +
        duelTable(h.ko, a.ko, venueMetricRows(h.ko, a.ko, ho, ao)) +
      '</div>';

    var hasForm = !!(h.form && h.form.length && a.form && a.form.length);
    var formCard;
    if (hasForm) {
      function formSide(t) {
        var pts = formPoints(t.form);
        var w = t.form.filter(function (r) { return r === 'W'; }).length;
        var d = t.form.filter(function (r) { return r === 'D'; }).length;
        var l = t.form.filter(function (r) { return r === 'L'; }).length;
        return '<div class="form-side">' +
          '<div class="fs-head"><strong title="' + esc(t.ko) + '">' + esc(t.ko) + '</strong><span>' + pts + '점</span></div>' +
          formDots(t.form, 'lg') +
          '<div class="fs-sub">' + w + '승 ' + d + '무 ' + l + '패 · 제공처 표기 순</div>' +
        '</div>';
      }
      formCard =
        '<div class="cmp-card">' +
          '<div class="cmp-head"><h3>최근 5경기 폼</h3><span class="tiny">제공처 표기 순</span></div>' +
          '<div class="form-grid">' + formSide(h) + formSide(a) + '</div>' +
        '</div>';
    } else {
      formCard =
        '<div class="cmp-card">' +
          '<div class="cmp-head"><h3>최근 5경기 폼</h3><span class="tiny">제공 리그 한정</span></div>' +
          '<div class="form-empty">이 리그는 최근 5경기 폼 데이터가 제공되지 않습니다.<br>최근 폼은 K리그1·K리그2·J1리그에서 확인할 수 있어요.</div>' +
        '</div>';
    }

    var ref = referenceFor(hasSplit, hs, as);
    var refSegs = [
      { key: 'home', label: '홈 승리 참고', pct: ref.home, dot: 'home' },
      { key: 'draw', label: '무승부 참고', pct: ref.draw, dot: 'draw' },
      { key: 'away', label: '원정 승리 참고', pct: ref.away, dot: 'away' }
    ];
    var refCard =
      '<div class="cmp-card">' +
        '<div class="cmp-head"><h3>과거 성적 기반 참고 성향</h3><span class="tiny">단순 통계 조합</span></div>' +
        wlBar(refSegs, 'lg ref-bar') +
        '<div class="ref-legend">' + refSegs.map(function (s) {
          return '<div class="ref-legend-item"><div class="lbl"><i style="background:var(--' + s.dot + ')"></i>' + s.label + '</div><strong>' + p1(s.pct) + '%</strong></div>';
        }).join('') + '</div>' +
        '<p class="ref-explain"><b>' + esc(h.ko) + '</b>의 ' + homeScope + ' 승률 ' + p1(ref.hWin) + '%와 <b>' + esc(a.ko) + '</b>의 ' + awayScope + ' 패율 ' + p1(ref.aLoss) + '%를 단순 평균해 <b>홈 승리 참고</b> 지표를 만들었습니다. ' +
          '무승부 참고는 두 팀의 무승부율 평균(' + p1(ref.hDraw) + '% · ' + p1(ref.aDraw) + '%), 원정 승리 참고는 홈팀 홈 패율(' + p1(ref.hLoss) + '%)과 원정팀 원정 승률(' + p1(ref.aWin) + '%)의 평균입니다. 세 값을 합이 100%가 되도록 정규화했습니다.</p>' +
        '<div class="ref-disclaimer"><strong>단순 과거 통계 참고용 · 결과 보장 아님</strong>부상, 라인업, 일정, 최근 전력 변화 등 현재 조건은 반영하지 않습니다. 경기 결과를 예측하거나 적중을 보장하는 지표가 아닙니다.</div>' +
      '</div>';

    return hero + venueCard + overallCard + formCard + refCard;
  }

  function renderCompareContent() {
    var l = byId[state.compareLeague];
    if (!l) return;
    var html = buildCompareHtml(l);
    var el = $('#compareContent');
    if (el) el.innerHTML = html;
  }

  function setCompareLeague(id) {
    if (!byId[id]) return;
    state.compareLeague = id;
    state.compareHome = 0;
    state.compareAway = 1;
    fillCompareTeams();
    renderCompareContent();
  }

  function bindCompareEvents() {
    var ls = $('#compareLeague');
    if (ls) ls.addEventListener('change', function () { setCompareLeague(ls.value); });

    var hs = $('#compareHome');
    if (hs) hs.addEventListener('change', function () {
      var prevHome = state.compareHome;
      var next = Number(hs.value);
      if (next === state.compareAway) state.compareAway = prevHome;
      state.compareHome = next;
      syncCompareSelects();
      renderCompareContent();
    });

    var as = $('#compareAway');
    if (as) as.addEventListener('change', function () {
      var prevAway = state.compareAway;
      var next = Number(as.value);
      if (next === state.compareHome) state.compareHome = prevAway;
      state.compareAway = next;
      syncCompareSelects();
      renderCompareContent();
    });

    var swap = $('#swapBtn');
    if (swap) swap.addEventListener('click', function () {
      var tmp = state.compareHome;
      state.compareHome = state.compareAway;
      state.compareAway = tmp;
      syncCompareSelects();
      renderCompareContent();
    });
  }

  /* ── Odds pattern tab ──────────────────────────── */
  function patternLeagueOptions(full) {
    return ['europe', 'asia'].map(function (group) {
      return '<optgroup label="' + (group === 'europe' ? '유럽 6대' : '한·일 3대') + '">' +
        LEAGUES.filter(function (l) { return l.group === group; }).map(function (l) {
          var label = full ? (l.ko + ' (' + l.season + ')') : (l.shortKo || l.ko);
          return '<option value="' + l.id + '">' + esc(label) + '</option>';
        }).join('') + '</optgroup>';
    }).join('');
  }

  function initPatternSelectors() {
    var calc = $('#calcLeague');
    var dist = $('#patternLeagueSelect');
    if (calc) calc.innerHTML = patternLeagueOptions(true);
    if (dist) dist.innerHTML = patternLeagueOptions(false);
    syncPatternSelects();
  }

  function syncPatternSelects() {
    var calc = $('#calcLeague');
    var dist = $('#patternLeagueSelect');
    if (calc) calc.value = state.patternLeague;
    if (dist) dist.value = state.patternLeague;
  }

  function readOddsInput(selector) {
    var el = $(selector);
    if (!el) return { state: 'empty', value: null, raw: '' };
    var raw = el.value.trim().replace(',', '.');
    if (raw === '') return { state: 'empty', value: null, raw: raw };
    if (!/^\d+(?:\.\d*)?$/.test(raw)) return { state: 'invalid', value: null, raw: raw };
    var v = Number(raw);
    if (!isFinite(v) || v <= 1) return { state: 'invalid', value: null, raw: raw };
    return { state: 'ok', value: v, raw: raw };
  }

  function oddsText(o) {
    return o.raw.replace(',', '.').replace(/\.$/, '');
  }

  function setPatternLeague(id) {
    if (!byId[id]) return;
    state.patternLeague = id;
    syncPatternSelects();
    updateCalculator();
    renderCrossList();
  }

  function updateCalculator() {
    var el = $('#calcResult');
    if (!el) return;
    var inputs = [readOddsInput('#oddHome'), readOddsInput('#oddDraw'), readOddsInput('#oddAway')];
    if (inputs.some(function (x) { return x.state === 'empty'; })) {
      state.calcPattern = null;
      el.innerHTML = '<p class="calc-hint">승·무·패 배당을 입력하면 배당이 낮은 순서로 패턴 코드를 계산합니다.</p>';
      renderPatternRows();
      return;
    }
    if (inputs.some(function (x) { return x.state === 'invalid'; })) {
      state.calcPattern = null;
      el.innerHTML = '<p class="calc-hint error">배당은 1보다 큰 숫자로 입력해 주세요. 예: 2.20 / 2.80 / 2.40</p>';
      renderPatternRows();
      return;
    }
    var vals = inputs.map(function (x) { return x.value; });
    var digits = ['1', '2', '3'];
    var idx = [0, 1, 2].sort(function (i, j) { return (vals[i] - vals[j]) || (i - j); });
    var sorted = idx.map(function (i) {
      return { digit: digits[i], val: vals[i], text: oddsText(inputs[i]), name: DIGITS[digits[i]].name };
    });
    var tie = Math.abs(vals[0] - vals[1]) < 0.0005 || Math.abs(vals[1] - vals[2]) < 0.0005 || Math.abs(vals[0] - vals[2]) < 0.0005;
    var code = sorted.map(function (x) { return x.digit; }).join('');
    var isBasic = !tie && PATTERNS.indexOf(code) !== -1;
    state.calcPattern = isBasic ? code : 'other';
    var name = tie ? '동배당' : (PATTERN_NAMES[code] || '기타 패턴');

    var orderHtml = '';
    for (var k = 0; k < sorted.length; k++) {
      if (k > 0) {
        var same = Math.abs(sorted[k].val - sorted[k - 1].val) < 0.0005;
        orderHtml += '<span class="lt">' + (same ? '=' : '&lt;') + '</span>';
      }
      orderHtml += '<b>' + esc(sorted[k].name + ' ' + sorted[k].text) + '</b>';
    }

    var league = byId[state.patternLeague];
    var o = league.odds || { available: false };
    var actual = '';
    if (!o.available) {
      actual = '<div class="calc-actual">' + esc(league.ko) + '는 배당 데이터가 미포함되어 실제 패턴 통계를 강조할 수 없습니다. <span class="muted">다른 리그를 선택해 보세요.</span></div>';
    } else if (isBasic) {
      var b = o.patterns[code];
      actual = '<div class="calc-actual"><strong>' + esc(league.ko) + ' · ' + code + ' ' + esc(PATTERN_NAMES[code]) + ' · ' + b.n + '경기</strong>' +
        '<div class="stat-line"><span>승 <b>' + p1(pct(b.w, b.n)) + '%</b> (' + b.w + ')</span>' +
        '<span>무 <b>' + p1(pct(b.d, b.n)) + '%</b> (' + b.d + ')</span>' +
        '<span>패 <b>' + p1(pct(b.l, b.n)) + '%</b> (' + b.l + ')</span></div></div>';
    } else {
      var ob = o.other;
      actual = '<div class="calc-actual"><strong>' + esc(league.ko) + ' · 기타/동배당 · ' + ob.n + '경기</strong>' +
        (ob.n
          ? '<div class="stat-line"><span>승 <b>' + p1(pct(ob.w, ob.n)) + '%</b> (' + ob.w + ')</span>' +
            '<span>무 <b>' + p1(pct(ob.d, ob.n)) + '%</b> (' + ob.d + ')</span>' +
            '<span>패 <b>' + p1(pct(ob.l, ob.n)) + '%</b> (' + ob.l + ')</span></div>'
          : '<span class="muted"> 이 리그 표본에는 기타/동배당 사례가 없습니다.</span>') + '</div>';
    }

    var codeDisplay = tie ? '동배당' : code;
    var codeCls = isBasic ? '' : ' other';
    var suffix = isBasic ? '' : (tie ? '기타 분류' : '기타 패턴');
    el.innerHTML = '<div class="calc-out' + (isBasic ? '' : ' is-other') + '">' +
      '<div class="calc-code-wrap"><span class="calc-code' + codeCls + '">' + esc(codeDisplay) + '</span>' +
        '<div class="calc-title-block"><div class="calc-pattern-name">' + esc(name) + (isBasic ? '' : ' <span class="tiny">' + suffix + '</span>') + '</div>' +
          '<div class="calc-order">' + orderHtml + '</div></div>' +
      '</div>' + actual + '</div>';
    renderPatternRows();
  }

  function patternRowHtml(p, b, isOther) {
    if (!b) return '';
    var n = b.n;
    var w = pct(b.w, n), d = pct(b.d, n), l = pct(b.l, n);
    var segs = [
      { key: 'win', label: '승', pct: w },
      { key: 'draw', label: '무', pct: d },
      { key: 'loss', label: '패', pct: l }
    ];
    var highlight = state.calcPattern === (isOther ? 'other' : p);
    var badge = highlight ? '<span class="pr-calc-badge">계산기 선택</span>' : '';
    var code = isOther ? '<span class="pr-code small">기타</span>' : '<span class="pr-code">' + p + '</span>';
    var name = isOther ? '기타/동배당' : PATTERN_NAMES[p];
    return '<div class="pattern-row' + (isOther ? ' other-row' : '') + (highlight ? ' is-highlight' : '') + '">' +
      '<div class="pr-head"><div class="pr-title">' + code + '<span class="pr-name">' + esc(name) + '</span></div>' +
        '<div class="pr-right">' + badge + '<span class="pr-n">N ' + n + '</span></div></div>' +
      wlBar(segs, 'cmp') +
      '<div class="pr-stats">' +
        '<div class="pr-stat"><span class="ps-label"><i class="dot win"></i>승</span><strong>' + p1(w) + '%</strong><small>' + b.w + '경기</small></div>' +
        '<div class="pr-stat"><span class="ps-label"><i class="dot draw"></i>무</span><strong>' + p1(d) + '%</strong><small>' + b.d + '경기</small></div>' +
        '<div class="pr-stat"><span class="ps-label"><i class="dot loss"></i>패</span><strong>' + p1(l) + '%</strong><small>' + b.l + '경기</small></div>' +
      '</div>' +
    '</div>';
  }

  function renderPatternRows() {
    var league = byId[state.patternLeague];
    if (!league) return;
    var o = league.odds || { available: false };
    var sub = $('#patternDistSub');
    var summary = $('#patternSummary');
    var rows = $('#patternRows');
    var unavail = $('#patternUnavailable');
    var recon = $('#patternRecon');
    var note = $('#patternLeagueNote');
    if (!sub || !summary || !rows || !unavail || !recon || !note) return;

    if (!o.available) {
      sub.textContent = '배당 데이터 미포함';
      summary.innerHTML = '';
      rows.innerHTML = '';
      recon.textContent = '';
      note.hidden = true;
      note.textContent = '';
      unavail.innerHTML = '<div class="pattern-unavailable"><strong>배당 데이터 수집 필요 · 미포함</strong>' +
        '<p>' + esc(o.reason || '이 리그는 배당 데이터가 미포함되어 있습니다.') + '</p>' +
        '<p>' + esc(league.ko) + '의 순위·승무패 통계는 ‘리그’ 탭에서 그대로 확인할 수 있습니다.</p>' +
        '<button type="button" class="mini-link-btn" data-open-league="' + league.id + '">' + esc(league.ko) + ' 순위 보기</button></div>';
      return;
    }

    sub.textContent = o.validOddsMatches + '경기 · ' + fmtDate(o.cutoff) + ' 기준';
    unavail.innerHTML = '';
    summary.innerHTML =
      '<span class="meta-pill accent">' + esc(o.oddsLabel) + '</span>' +
      '<span class="meta-pill">' + esc(o.oddsColumns) + '</span>' +
      '<span class="meta-pill">N=' + o.validOddsMatches + '</span>' +
      '<span class="meta-pill">' + fmtDate(o.cutoff) + ' 기준</span>';

    var html = PATTERNS.map(function (p) { return patternRowHtml(p, o.patterns[p], false); }).join('');
    if (o.other && o.other.n > 0) html += patternRowHtml('other', o.other, true);
    rows.innerHTML = html;

    var details = [];
    if (o.otherDetail) {
      if (o.otherDetail.tie) details.push('동배당 ' + o.otherDetail.tie);
      if (o.otherDetail['213']) details.push('213(무승패) ' + o.otherDetail['213']);
      if (o.otherDetail['231']) details.push('231(무패승) ' + o.otherDetail['231']);
      Object.keys(o.otherDetail).forEach(function (key) {
        if (['tie', '213', '231'].indexOf(key) === -1 && o.otherDetail[key]) details.push(key + ' ' + o.otherDetail[key]);
      });
    }
    if (o.other && o.other.n > 0) {
      rows.insertAdjacentHTML('beforeend', '<p class="other-empty">기타 내역 — ' + esc(details.join(' · ')) + '</p>');
    } else {
      rows.insertAdjacentHTML('beforeend', '<p class="other-empty">기타/동배당 0경기 — 4개 기본 패턴에 모든 경기가 분류되었습니다.</p>');
    }

    var sumParts = PATTERNS.map(function (p) { return p + ' ' + o.patterns[p].n; }).join(' + ');
    var missing = o.missingOdds ? ' · 배당 누락 ' + o.missingOdds + '경기(원본 ' + o.totalMatches + ')' : '';
    recon.textContent = '집계 N=' + o.validOddsMatches + ' = ' + sumParts + ' + 기타 ' + o.other.n + missing;

    var notes = o.notes || [];
    note.hidden = !notes.length;
    note.textContent = notes.join(' ');
  }

  function renderCrossTabs() {
    var el = $('#crossPatternTabs');
    if (!el) return;
    el.innerHTML = PATTERNS.map(function (p) {
      var active = state.crossPattern === p;
      return '<button type="button" class="seg-btn' + (active ? ' active' : '') + '" data-cross-pattern="' + p + '" aria-pressed="' + active + '">' +
        '<span class="p-code">' + p + '</span><span class="p-name">' + PATTERN_NAMES[p] + '</span></button>';
    }).join('');
  }

  function renderCrossList() {
    var listEl = $('#crossList');
    var descEl = $('#crossDesc');
    if (!listEl || !descEl) return;
    var p = state.crossPattern;
    var fav = DIGITS[p[0]], dog = DIGITS[p[2]];
    var orderText = p.split('').map(function (d) { return DIGITS[d].name; }).join(' < ');
    var overlap = (p === '132' || p === '312') ? ' 이 패턴은 최고배당이 무승부라 무승부율과 역배 적중률이 같은 값입니다.' : '';
    descEl.innerHTML = '<span class="code">' + p + '</span> = <b>' + esc(orderText) + '</b> · 정배(최저배당)는 ' + fav.name +
      ', 역배(최고배당)는 ' + dog.name + '입니다. 아래는 각 리그의 ' + p + ' 표본에서 정배 적중률·무승부율·역배 적중률을 비교한 값입니다.' + overlap;

    var items = [];
    LEAGUES.forEach(function (l, idx) {
      var o = l.odds;
      if (!o || !o.available) return;
      var b = o.patterns[p];
      if (!b || !b.n) return;
      var byDigit = { '1': b.w, '2': b.d, '3': b.l };
      var favCount = byDigit[p[0]], dogCount = byDigit[p[2]];
      items.push({
        l: l, o: o, b: b, idx: idx, n: b.n, favCount: favCount, dogCount: dogCount,
        favRate: pct(favCount, b.n), drawRate: pct(b.d, b.n), dogRate: pct(dogCount, b.n)
      });
    });
    items.sort(function (a, b) {
      return (b.favRate - a.favRate) || (b.drawRate - a.drawRate) || (a.idx - b.idx);
    });

    var html = items.map(function (x) {
      var selected = x.l.id === state.patternLeague;
      return '<button type="button" class="cross-row' + (selected ? ' is-selected' : '') + '" data-cross-league="' + x.l.id + '" aria-pressed="' + selected + '">' +
        '<div class="xr-head"><div class="xr-league"><strong>' + esc(x.l.ko) + '</strong>' +
          '<span>' + esc(x.o.oddsShort) + ' · N ' + x.n + ' · ' + fmtDate(x.o.cutoff) + ' 기준</span></div>' +
          '<span class="xr-badge">' + (selected ? '현재 선택' : '정배 ' + fav.name) + '</span></div>' +
        '<div class="xr-metrics">' +
          '<div class="xr-metric fav"><span>정배(' + fav.name + ') 적중률</span><strong>' + p1(x.favRate) + '%</strong><small>' + x.favCount + '/' + x.n + '경기</small></div>' +
          '<div class="xr-metric draw"><span>무승부율</span><strong>' + p1(x.drawRate) + '%</strong><small>' + x.b.d + '/' + x.n + '경기</small></div>' +
          '<div class="xr-metric dog"><span>역배(' + dog.name + ') 적중률</span><strong>' + p1(x.dogRate) + '%</strong><small>' + x.dogCount + '/' + x.n + '경기</small></div>' +
        '</div></button>';
    }).join('');

    var unavailable = LEAGUES.filter(function (l) { return !(l.odds && l.odds.available); });
    if (unavailable.length) {
      html += '<div class="cross-unavailable"><strong>비교 제외</strong> — ' + unavailable.map(function (l) { return esc(l.ko); }).join(', ') +
        '는 배당 데이터가 미포함되어 교차 비교에서 제외했습니다.</div>';
    }
    html += '<p class="cross-note">리그 카드를 누르면 위 선택 리그가 함께 바뀝니다. K리그1은 초기 배당, 나머지는 시장 평균 마감 배당 기준이라 배당 절대값은 서로 직접 비교하지 마세요.</p>';
    listEl.innerHTML = html;
  }

  function renderPatternSource() {
    var el = $('#patternSource');
    if (!el) return;
    var rows = LEAGUES.filter(function (l) { return l.odds && l.odds.available; }).map(function (l) {
      var o = l.odds;
      var url = o.csvUrl || o.sourceUrl;
      return '<div class="odds-src-row"><div><strong>' + esc(l.ko) + '</strong><span>' + esc(o.oddsLabel) + ' · N=' + o.validOddsMatches +
        ' · ' + fmtDate(o.cutoff) + ' 기준</span></div>' +
        (url ? '<a class="src-link" href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">' + (o.sourceName === 'football-data.co.uk' ? 'CSV' : '데이터') + ' ↗</a>' : '') + '</div>';
    }).join('');
    el.innerHTML = '<div class="source-title">배당 데이터 출처 · 기준</div>' +
      '<div class="source-meta">유럽 6대 리그와 J1은 <strong>시장 평균 마감 배당</strong>(AvgCH/CD/CA), K리그1은 <strong>초기 1X2 배당</strong>(sgodds Ft1X2_01~03)입니다. 베트맨·국내 프로토 배당과는 제공처·시점 차이로 달라질 수 있습니다.</div>' +
      '<ul class="source-notes">' +
        '<li>패턴 코드는 배당이 낮은 순서이며 1=승(홈), 2=무, 3=패(원정)입니다.</li>' +
        '<li>동률 배당과 213·231 같은 희귀 순서는 ‘기타/동배당’으로 묶어 합계를 맞췄습니다.</li>' +
        '<li>배당 원본의 기준일은 리그별로 다르며, EPL(12.27)·챔피언십(12.26)은 순위표 기준일(12.29)보다 이릅니다.</li>' +
        '<li>K리그2는 직접 검증 가능한 배당 CSV를 확보하지 못해 패턴 통계에서 제외했습니다.</li>' +
      '</ul>' +
      '<details class="odds-sources"><summary>리그별 배당 출처·기준일 보기</summary><div class="odds-source-list">' + rows + '</div></details>';
  }

  function renderPatterns() {
    syncPatternSelects();
    updateCalculator();
    renderCrossTabs();
    renderCrossList();
    renderPatternSource();
  }

  function bindPatternEvents() {
    ['#oddHome', '#oddDraw', '#oddAway'].forEach(function (sel) {
      var el = $(sel);
      if (el) el.addEventListener('input', updateCalculator);
    });
    var calcLeague = $('#calcLeague');
    if (calcLeague) calcLeague.addEventListener('change', function () { setPatternLeague(calcLeague.value); });
    var distLeague = $('#patternLeagueSelect');
    if (distLeague) distLeague.addEventListener('change', function () { setPatternLeague(distLeague.value); });

    var tabs = $('#crossPatternTabs');
    if (tabs) tabs.addEventListener('click', function (e) {
      var btn = e.target.closest('[data-cross-pattern]');
      if (!btn) return;
      state.crossPattern = btn.getAttribute('data-cross-pattern');
      renderCrossTabs();
      renderCrossList();
    });

    var crossList = $('#crossList');
    if (crossList) crossList.addEventListener('click', function (e) {
      var row = e.target.closest('.cross-row[data-cross-league]');
      if (!row) return;
      setPatternLeague(row.getAttribute('data-cross-league'));
    });

    var view = $('#view-patterns');
    if (view) view.addEventListener('click', function (e) {
      var btn = e.target.closest('[data-open-league]');
      if (!btn) return;
      goTo('league', { leagueId: btn.getAttribute('data-open-league'), reset: true });
    });
  }

  /* ── Navigation ────────────────────────────────── */
  function goTo(view, opts) {
    opts = opts || {};
    if (view === 'league') {
      if (opts.leagueId && (opts.reset || opts.leagueId !== state.leagueId)) openLeague(opts.leagueId);
      renderDetail();
    } else if (view === 'patterns') {
      renderPatterns();
    } else if (view === 'compare') {
      syncCompareSelects();
      renderCompareContent();
    } else {
      view = 'home';
      renderHome();
    }
    state.view = view;
    $$('.view').forEach(function (sec) { sec.hidden = sec.id !== 'view-' + view; });
    $$('.nav-btn').forEach(function (btn) {
      var active = btn.getAttribute('data-view') === view;
      btn.classList.toggle('active', active);
      if (active) btn.setAttribute('aria-current', 'page');
      else btn.removeAttribute('aria-current');
    });
    window.scrollTo(0, 0);
  }

  function bindNavigation() {
    $$('.nav-btn').forEach(function (btn) {
      btn.addEventListener('click', function () { goTo(btn.getAttribute('data-view')); });
    });

    var homeCta = $('#homePatternCta');
    if (homeCta) homeCta.addEventListener('click', function () { goTo('patterns'); });

    var sortBar = $('#sortBar');
    if (sortBar) sortBar.addEventListener('click', function (e) {
      var btn = e.target.closest('[data-sort]');
      if (!btn) return;
      state.sortMetric = btn.getAttribute('data-sort');
      renderSortBar();
      renderHomeList();
    });

    var leagueList = $('#leagueList');
    if (leagueList) leagueList.addEventListener('click', function (e) {
      var card = e.target.closest('.league-card[data-league]');
      if (!card) return;
      goTo('league', { leagueId: card.getAttribute('data-league'), reset: true });
    });

    ['#chipsEurope', '#chipsAsia'].forEach(function (sel) {
      var row = $(sel);
      if (!row) return;
      row.addEventListener('click', function (e) {
        var chip = e.target.closest('.chip[data-league]');
        if (!chip) return;
        goTo('league', { leagueId: chip.getAttribute('data-league'), reset: true });
      });
    });

    var splitToggle = $('#splitToggle');
    if (splitToggle) splitToggle.addEventListener('click', function (e) {
      var btn = e.target.closest('[data-split]');
      if (!btn || btn.disabled) return;
      state.detailSplit = btn.getAttribute('data-split');
      var league = byId[state.leagueId];
      renderSplitToggle(league);
      renderTeamTable(league);
    });

    var tableWrap = $('#teamTableWrap');
    if (tableWrap) tableWrap.addEventListener('click', function (e) {
      var btn = e.target.closest('[data-sort-key]');
      if (!btn) return;
      var key = btn.getAttribute('data-sort-key');
      if (state.detailSort.key === key) {
        state.detailSort.dir = state.detailSort.dir === 'asc' ? 'desc' : 'asc';
      } else {
        state.detailSort = { key: key, dir: key === 'pos' ? 'asc' : 'desc' };
      }
      renderTeamTable(byId[state.leagueId]);
    });

    var search = $('#teamSearch');
    if (search) search.addEventListener('input', function () {
      state.search = search.value;
      var clear = $('#searchClear');
      if (clear) clear.hidden = !state.search;
      renderTeamTable(byId[state.leagueId]);
    });

    var clear = $('#searchClear');
    if (clear) clear.addEventListener('click', function () {
      state.search = '';
      var input = $('#teamSearch');
      if (input) { input.value = ''; input.focus(); }
      clear.hidden = true;
      renderTeamTable(byId[state.leagueId]);
    });

    bindCompareEvents();
  }

  /* ── Install prompt / modal ────────────────────── */
  function isStandalone() {
    return (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
      window.navigator.standalone === true;
  }

  function updateInstallUI() {
    state.standalone = isStandalone();
    var label = $('#installBtnLabel');
    if (label) label.textContent = state.justInstalled ? '설치됨' : state.standalone ? '앱 모드' : '홈 화면 추가';
    var now = $('#installNowBtn');
    if (now) now.hidden = !(state.deferredPrompt && !state.standalone && !state.justInstalled);
    var done = $('#installDoneNote');
    if (done) done.hidden = !state.justInstalled;
    var sa = $('#installStandaloneNote');
    if (sa) sa.hidden = !(state.standalone && !state.justInstalled);
  }

  function openInstallModal() {
    state.installTrigger = document.activeElement;
    updateInstallUI();
    var modal = $('#installModal');
    if (!modal) return;
    modal.hidden = false;
    document.body.classList.add('modal-open');
    window.setTimeout(function () {
      var close = $('#installClose');
      if (close) close.focus();
    }, 30);
  }

  function closeInstallModal() {
    var modal = $('#installModal');
    if (!modal || modal.hidden) return;
    modal.hidden = true;
    document.body.classList.remove('modal-open');
    if (state.installTrigger && typeof state.installTrigger.focus === 'function') state.installTrigger.focus();
  }

  function bindInstallEvents() {
    var btn = $('#installBtn');
    if (btn) btn.addEventListener('click', openInstallModal);
    var close = $('#installClose');
    if (close) close.addEventListener('click', closeInstallModal);
    var later = $('#installLater');
    if (later) later.addEventListener('click', closeInstallModal);
    var modal = $('#installModal');
    if (modal) modal.addEventListener('click', function (e) { if (e.target === modal) closeInstallModal(); });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') closeInstallModal();
    });

    var now = $('#installNowBtn');
    if (now) now.addEventListener('click', function () {
      var promptEvent = state.deferredPrompt;
      if (!promptEvent) return;
      state.deferredPrompt = null;
      updateInstallUI();
      try {
        promptEvent.prompt();
        if (promptEvent.userChoice && typeof promptEvent.userChoice.then === 'function') {
          promptEvent.userChoice.then(function (choice) {
            if (choice && choice.outcome === 'accepted') {
              // appinstalled 리스너에서 완료 상태로 갱신합니다.
            }
            updateInstallUI();
          }).catch(function () { updateInstallUI(); });
        }
      } catch (err) {
        updateInstallUI();
      }
    });

    window.addEventListener('beforeinstallprompt', function (e) {
      e.preventDefault();
      state.deferredPrompt = e;
      updateInstallUI();
    });
    window.addEventListener('appinstalled', function () {
      state.justInstalled = true;
      state.deferredPrompt = null;
      updateInstallUI();
    });
    var mq = window.matchMedia ? window.matchMedia('(display-mode: standalone)') : null;
    if (mq) {
      if (typeof mq.addEventListener === 'function') mq.addEventListener('change', updateInstallUI);
      else if (typeof mq.addListener === 'function') mq.addListener(updateInstallUI);
    }
  }

  /* ── Service worker ────────────────────────────── */
  function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('./sw.js').catch(function () { /* file:// 또는 미지원 환경 */ });
    });
  }

  /* ── Boot ──────────────────────────────────────── */
  function init() {
    if (!LEAGUES.length) {
      var main = $('#main');
      if (main) main.innerHTML = '<div class="hero"><h2 class="hero-title">데이터를 불러오지 못했습니다</h2><p class="hero-sub">data.js 파일이 index.html과 같은 폴더에 있는지 확인해 주세요.</p></div>';
      return;
    }
    state.leagueId = LEAGUES[0].id;
    state.compareLeague = LEAGUES[0].id;
    initCompareSelectors();
    fillCompareTeams();
    initPatternSelectors();
    renderHome();
    renderDetail();
    renderPatterns();
    bindNavigation();
    bindPatternEvents();
    bindInstallEvents();
    updateInstallUI();
    registerServiceWorker();

    var params = new URLSearchParams(window.location.search);
    var initialView = params.get('view');
    if (initialView === 'league') {
      var wanted = params.get('league');
      var wantedId = byId[wanted] ? wanted : LEAGUES[0].id;
      goTo('league', { leagueId: wantedId, reset: true });
    } else if (initialView === 'patterns') {
      goTo('patterns');
    } else if (initialView === 'compare') {
      goTo('compare');
    } else {
      goTo('home');
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
