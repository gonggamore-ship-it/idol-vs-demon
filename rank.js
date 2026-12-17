// 온라인 랭킹 (서버 = tools/rank/rank_server.py). game.js 보다 먼저 로드되고, game.js 가 window.RANK 를 부름
// - 서버 주소(API)가 비어 있으면 랭킹 기능 전체가 조용히 꺼짐 (버튼도 안 보임, 요청도 안 나감)
// - 닉네임을 정하기 전에는 점수를 서버로 안 보냄. 서버에 가는 것 = 닉네임 + 점수 + 판정 수
// - 로컬 테스트: localStorage.ivdRankApi = 'http://127.0.0.1:8790' (localhost 에서만 먹음)
window.RANK = (() => {
  'use strict';
  const API_ONLINE = ''; // 인터넷 주소가 정해지면 여기 (예: 'https://rank.example.com'). 끝에 / 없이
  const LOCAL = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
  const API = (() => { if (LOCAL) { try { const v = localStorage.getItem('ivdRankApi'); if (v !== null) return v.replace(/\/+$/, ''); } catch (e) { /* 무시 */ } } return API_ONLINE; })();
  const CF = { TIMEOUT: 8000, RETRY: 3000, TOP: 50, QUEUE: 5, QUEUE_TTL: 23 * 3600e3 };
  const on = !!API;
  const $ = id => document.getElementById(id);
  const fmtN = n => Math.round(n).toLocaleString('en-US');
  const DIFF = { easy: 'EASY', normal: 'NORMAL', hard: 'HARD', expert: 'EXPERT' };
  const MSG = {
    name_bad: '닉네임은 2~10자, 한글 · 영어 · 숫자만 쓸 수 있어요', name_block: '쓸 수 없는 닉네임이에요', name_taken: '이미 있는 닉네임이에요',
    rename_wait: '닉네임은 10분에 한 번만 바꿀 수 있어요', slow: '조금 있다가 다시 해 주세요', auth: '내 랭킹 정보를 찾지 못했어요. 닉네임을 다시 정해 주세요',
    banned: '이 닉네임은 랭킹에 올릴 수 없어요', net: '랭킹 서버에 연결하지 못했어요',
  };
  const msg = e => MSG[e] || '랭킹 서버에 문제가 생겼어요';
  const store = {
    get(k, d) { try { const v = localStorage.getItem('idolz.' + k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { if (v === null) localStorage.removeItem('idolz.' + k); else localStorage.setItem('idolz.' + k, JSON.stringify(v)); } catch (e) { /* 저장 불가 */ } },
  };
  // 내 랭킹 신분증 { id, name, key, week } (게임 저장과 따로). 모양이 깨졌으면 버림
  let me = store.get('rank', null);
  if (!me || typeof me.key !== 'string' || typeof me.name !== 'string' || !(me.id > 0)) me = null;
  const saveMe = () => store.set('rank', me);

  // ── 요청: 실패해도 절대 던지지 않고 { ok: false, err } 로 돌려줌
  async function call(path, body) {
    const c = new AbortController(), to = setTimeout(() => c.abort(), CF.TIMEOUT);
    try {
      const r = await fetch(API + path, {
        method: body ? 'POST' : 'GET', headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined,
        signal: c.signal, credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store',
      });
      const d = await r.json();
      return d && typeof d === 'object' ? d : { ok: false, err: 'net' };
    } catch (e) { return { ok: false, err: 'net' }; } finally { clearTimeout(to); }
  }

  // ── 한 판: 시작할 때 서버가 서명한 토큰을 받고, 끝나면 그 토큰과 함께 결과를 보냄
  let cur = null;
  function begin(o) {
    const r = { key: JSON.stringify(o), run: null, ask: null };
    const ask = async () => { const d = await call('/v1/run', o); if (d.ok) r.run = d.run; return d.ok; };
    r.ask = ask().then(ok => ok || new Promise(res => setTimeout(() => res(cur === r ? ask() : false), CF.RETRY)));
    cur = r;
  }
  // 못 보낸 결과 (연결 끊김 / 닉네임 정하기 전). 토큰이 하루 동안 유효해서 다음에 다시 보냄
  let queue = store.get('rankq', []);
  if (!Array.isArray(queue)) queue = [];
  const keepQ = () => { const t = Date.now(); queue = queue.filter(q => q && q.b && t - q.t < CF.QUEUE_TTL).slice(-CF.QUEUE); store.set('rankq', queue.length ? queue : null); };
  let sending = null;
  // 줄 서 있는 결과를 차례로 보냄. 마지막 결과를 돌려줌
  function flush() {
    if (!on || !me) return Promise.resolve(null);
    if (sending) return sending;
    sending = (async () => {
      let last = null;
      keepQ();
      while (queue.length && me) {
        const q = queue[0], d = await call('/v1/submit', { key: me.key, run: q.run, ...q.b });
        last = d;
        if (!d.ok && (d.err === 'net' || d.err === 'slow' || d.err === 'server')) break; // 나중에 다시
        if (!d.ok && d.err === 'auth') { me = null; saveMe(); break; } // 서버에 없는 선수 → 닉네임부터 다시
        queue.shift(); keepQ();
        if (d.ok && d.week) { me.week = d.week.r; me.wk = weekId(); saveMe(); }
      }
      return last;
    })().finally(() => { sending = null; lobby(); });
    return sending;
  }
  // 이번 주 월요일 (로컬 날짜면 충분: 로비 알약의 '이번 주 n위' 를 지난주 것으로 안 보여주는 용도)
  const weekId = () => { const d = new Date(); d.setDate(d.getDate() - (d.getDay() + 6) % 7); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; };

  // ── 결과 카드의 랭킹 줄 (누르면 순위표 / 닉네임 정하기)
  function line(el, text, cls, go) { el.textContent = text; el.className = 'rkline' + (cls ? ' ' + cls : ''); el.onclick = go || null; el.disabled = !go; }
  const places = d => d.kind === 'stage' ? (d.stage ? `🏆 스테이지 랭킹 ${fmtN(d.stage.r)}위` : '🏆 랭킹 보기')
    : '🏆 ' + [d.song && `이 곡 ${fmtN(d.song.r)}위`, d.week && `이번 주 ${fmtN(d.week.r)}위`].filter(Boolean).join(' · ');
  async function finish(el, o, body, view) {
    const r = cur; cur = null;
    if (!r || r.key !== JSON.stringify(o)) { el.className = 'rkline hidden'; return; }
    line(el, '🏆 랭킹에 올리는 중…', 'wait');
    const tick = el.dataset.n = String((+el.dataset.n || 0) + 1); // 그사이 다음 판 결과가 뜨면 옛 글자는 안 씀
    const show = (...a) => { if (el.dataset.n === tick) line(el, ...a); };
    if (!await r.ask) { show('🏆 랭킹 서버에 연결하지 못해서 이번 판은 빠졌어요', 'off'); return; }
    queue.push({ t: Date.now(), run: r.run, b: body }); keepQ();
    const send = async () => {
      show('🏆 랭킹에 올리는 중…', 'wait');
      const d = await flush();
      if (d && d.ok) show(places(d) + ' ›', d.new ? 'best' : '', () => open(view));
      else if (!me) show('🏆 닉네임 정하고 랭킹 올리기 ›', 'ask', () => openName(send));
      else if (d && !d.ok && (d.err === 'net' || d.err === 'slow' || d.err === 'server')) show('🏆 지금은 연결이 안 돼요 · 다음에 자동으로 다시 올려요', 'off');
      else show(d && d.err === 'banned' ? '🏆 ' + msg('banned') : '🏆 이번 기록은 랭킹에 올라가지 않았어요', 'off');
    };
    if (me) await send(); else show('🏆 닉네임 정하고 랭킹 올리기 ›', 'ask', () => openName(send));
  }
  function liveStart(song, diff) { if (on) begin({ kind: 'live', song, diff }); }
  function liveEnd(r) {
    if (!on) return;
    finish($('lrRank2'), { kind: 'live', song: r.id, diff: r.diff }, { score: r.score, p: r.perfect, g: r.great, m: r.miss, combo: r.maxCombo }, { tab: 'song', song: r.id, diff: r.diff });
  }
  function stageStart(n) { if (on) begin({ kind: 'stage', stage: n }); }
  function stageEnd(n) { if (on) finish($('clearRank'), { kind: 'stage', stage: n }, {}, { tab: 'stage' }); }

  // ── 로비 알약
  function lobby() {
    const b = $('btnRank'); if (!b) return;
    b.classList.toggle('hidden', !on); if (!on) return;
    $('btnRankT').textContent = me && me.week && me.wk === weekId() ? `이번 주 ${fmtN(me.week)}위` : me ? '순위 보기' : '도전!';
  }

  // ── 순위표 시트
  const V = { tab: 'week', song: 'title', diff: 'normal', req: 0 };
  const TABS = [['week', '이번 주'], ['all', '전체'], ['song', '곡별'], ['stage', '스테이지']];
  // LIVE 로 고를 수 있는 곡 + 타이틀곡 (투어)
  const songs = () => { const g = window.__game; return g && g.ALBUM ? g.ALBUM.filter(a => a.id === 'title' || a.vocal || a.kind === 'battle') : []; };
  function row(r, stage) {
    const d = document.createElement('div'); d.className = 'crow rkrow' + (r.me ? ' me' : '') + (r.r <= 3 ? ' top t' + r.r : '');
    d.innerHTML = '<em></em><span class="cn"><b></b></span><small></small>';
    d.querySelector('em').textContent = r.r > 999 ? '999+' : r.r;
    d.querySelector('b').textContent = r.name;
    if (r.rank) { const k = document.createElement('i'); k.className = `rkk r${r.rank}`; k.textContent = r.rank + (r.fc ? ' FC' : ''); d.insertBefore(k, d.lastChild); }
    d.querySelector('small').textContent = stage ? `STAGE ${r.v}` : fmtN(r.v);
    return d;
  }
  function note(t) { const l = $('rkList'); l.textContent = ''; const p = document.createElement('div'); p.className = 'rknote'; p.textContent = t; l.appendChild(p); }
  function chips() {
    const box = $('rkSongs'); box.textContent = '';
    for (const a of songs()) {
      const b = document.createElement('button'); b.className = 'rkchip' + (a.id === V.song ? ' on' : ''); b.textContent = a.title; b.dataset.song = a.id;
      b.addEventListener('click', () => { V.song = a.id; render(); }); box.appendChild(b);
    }
    const c = box.querySelector('.on'); if (c) box.scrollLeft = c.offsetLeft - box.clientWidth / 2 + c.offsetWidth / 2;
    const dr = $('rkDiff'); dr.textContent = '';
    for (const k of Object.keys(DIFF)) {
      const b = document.createElement('button'); b.className = `dseg d-${k}` + (k === V.diff ? ' on' : ''); b.dataset.d = k; b.textContent = DIFF[k];
      b.addEventListener('click', () => { V.diff = k; render(); }); dr.appendChild(b);
    }
  }
  async function render() {
    for (const b of $('rkTabs').children) b.classList.toggle('on', b.dataset.t === V.tab);
    const sg = V.tab === 'song'; $('rkSongs').classList.toggle('hidden', !sg); $('rkDiff').classList.toggle('hidden', !sg); if (sg) chips();
    $('rkName').textContent = me ? me.name : '아직 닉네임이 없어요'; $('rkEdit').textContent = me ? '바꾸기' : '닉네임 정하기';
    $('rkMine').classList.add('hidden'); $('rkSub').textContent = ' '; note('불러오는 중…');
    const n = ++V.req;
    const d = await call(`/v1/top?board=${V.tab}&n=${CF.TOP}${me ? '&me=' + me.id : ''}${sg ? `&song=${encodeURIComponent(V.song)}&diff=${V.diff}` : ''}`);
    if (n !== V.req) return; // 그사이 다른 탭을 눌렀음
    if (!d.ok) { note(msg(d.err)); return; }
    const left = Math.max(0, d.ends * 1000 - Date.now()), days = Math.floor(left / 864e5), hrs = Math.floor(left / 36e5) % 24;
    $('rkSub').textContent = { week: `곡마다 최고 점수의 합 · ${days ? `${days}일 ` : ''}${hrs}시간 뒤 새로 시작`, all: '곡마다 최고 점수의 합', song: 'LIVE 최고 점수', stage: '가장 높이 깬 스테이지' }[V.tab] + ` · ${fmtN(d.n)}명`;
    if (!d.rows.length) { note('아직 아무도 없어요. 첫 번째 1위가 되어 보세요!'); return; }
    const list = $('rkList'), st = V.tab === 'stage'; list.textContent = ''; list.scrollTop = 0;
    d.rows.forEach((r, i) => { const el = row(r, st); el.style.animationDelay = `${Math.min(i, 10) * 0.04}s`; list.appendChild(el); });
    if (d.me && d.me.r > d.rows.length) { const m = $('rkMine'); m.textContent = ''; m.appendChild(row({ ...d.me, me: 1 }, st)); m.classList.remove('hidden'); }
    if (me && V.tab === 'week') { me.week = d.me ? d.me.r : 0; me.wk = weekId(); saveMe(); lobby(); }
  }
  function open(o) {
    if (!on) return false;
    o = o || {}; if (TABS.some(t => t[0] === o.tab)) V.tab = o.tab; if (o.song) V.song = o.song; if (DIFF[o.diff]) V.diff = o.diff;
    $('rkBoard').classList.remove('hidden'); $('rkForm').classList.add('hidden'); $('rank').classList.remove('hidden');
    const p = queue.length && me ? flush() : null; render(); if (p) p.then(() => { if (isOpen()) render(); });
    return true;
  }
  const isOpen = () => !$('rank').classList.contains('hidden');
  function close() { $('rank').classList.add('hidden'); after = null; lobby(); }

  // ── 닉네임 정하기 / 바꾸기
  let after = null, busy = false, delArm = 0;
  function openName(then) {
    if (!on) return false;
    after = typeof then === 'function' ? then : null;
    $('rkBoard').classList.add('hidden'); $('rkForm').classList.remove('hidden'); $('rank').classList.remove('hidden');
    $('rkInput').value = me ? me.name : ''; $('rkErr').textContent = ''; $('rkDel').classList.toggle('hidden', !me); $('rkDel').textContent = '내 랭킹 기록 지우기'; delArm = 0;
    $('rkFormT').textContent = me ? '닉네임 바꾸기' : '닉네임 정하기';
    try { $('rkInput').focus({ preventScroll: true }); } catch (e) { /* 무시 */ }
    return true;
  }
  async function submitName() {
    if (busy) return; busy = true; $('rkOk').disabled = true; $('rkErr').textContent = '';
    const name = $('rkInput').value.normalize('NFC').replace(/\s+/g, ' ').trim();
    const d = name.length < 2 ? { ok: false, err: 'name_bad' } : await call(me ? '/v1/rename' : '/v1/register', me ? { key: me.key, name } : { name });
    busy = false; $('rkOk').disabled = false;
    if (!d.ok) { if (d.err === 'auth') { me = null; saveMe(); $('rkDel').classList.add('hidden'); } $('rkErr').textContent = msg(d.err); return; }
    if (me) me.name = d.name; else me = { id: d.id, name: d.name, key: d.key };
    saveMe(); lobby();
    const f = after; after = null;
    if (f) { close(); f(); } else open();
  }
  async function removeMe() {
    if (!me || busy) return;
    if (!delArm) { delArm = 1; $('rkDel').textContent = '정말 지울까요? 한 번 더 누르면 지워져요'; return; }
    busy = true; const d = await call('/v1/delete', { key: me.key }); busy = false;
    if (!d.ok && d.err !== 'auth') { $('rkErr').textContent = msg(d.err); return; }
    me = null; saveMe(); queue = []; keepQ(); open();
  }

  // ── 버튼 연결 (요소가 없는 옛 페이지면 전부 건너뜀)
  if (on && $('rank') && $('btnRank')) {
    for (const [t, ko] of TABS) { const b = document.createElement('button'); b.className = 'dseg rktab'; b.dataset.t = t; b.textContent = ko; b.addEventListener('click', () => { V.tab = t; render(); }); $('rkTabs').appendChild(b); }
    $('btnRank').addEventListener('click', () => open());
    $('rkClose').addEventListener('click', close);
    $('rkEdit').addEventListener('click', () => openName());
    $('rkBack').addEventListener('click', () => { if (after) close(); else open(); });
    $('rkDel').addEventListener('click', removeMe);
    $('rkForm').addEventListener('submit', e => { e.preventDefault(); submitName(); });
    $('rank').addEventListener('click', e => { if (e.target === $('rank')) close(); });
    // 시트가 열려 있으면 키보드는 여기서만 (닉네임을 치는데 게임이 움직이지 않게)
    for (const ev of ['keydown', 'keyup']) addEventListener(ev, e => { if (!isOpen()) return; e.stopImmediatePropagation(); if (ev === 'keydown' && e.key === 'Escape') { if (!$('rkForm').classList.contains('hidden') && !after) open(); else close(); } }, true);
    lobby(); setTimeout(flush, 4000); // 지난번에 못 보낸 결과
  }
  return { on, liveStart, liveEnd, stageStart, stageEnd, lobby, open, close, openName, flush, state: () => ({ on, api: API, name: me ? me.name : null, id: me ? me.id : 0, queue: queue.length, open: isOpen(), tab: V.tab, song: V.song, diff: V.diff }) };
})();
