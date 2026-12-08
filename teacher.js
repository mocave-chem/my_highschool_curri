/* 교사용 대시보드 */
(function () {
  'use strict';
  const C = window.CORE, esc = C.esc, $ = s => document.querySelector(s);
  const T = $('#t'), modal = $('#modal');
  const STEPN = ['시작', '개념', '편성표 읽기', '과목 탐색', '나의 설계', '점검·제출', '제출'];
  let pw = sessionStorage.getItem('hscp_tpw') || '';
  let data = null, seen = null, timer = null, busy = false, sound = false, lastOk = null;
  const F = { cls: '', today: true, q: '', only: '' };

  if (C.isDemo()) { const n = $('#netbar'); n.hidden = false; n.textContent = '체험 모드: 이 브라우저의 체험용 기록만 보여요. 비밀번호 1234'; }

  function login(err) {
    T.innerHTML = `<div class="sheet" style="max-width:420px;margin:60px auto"><h1>교사용 대시보드</h1><p class="lead">편성표 실습 실시간 현황</p>
      <form id="lf"><label for="pw" style="font-weight:700">비밀번호</label><input id="pw" type="password" class="inp" autocomplete="current-password" style="margin:6px 0 10px">
      <button class="btn" type="submit">들어가기</button><div class="err">${esc(err || '')}</div></form></div>`;
    $('#pw').focus();
    $('#lf').onsubmit = async e => { e.preventDefault(); pw = $('#pw').value.trim(); await load(true); };
  }

  async function load(first) {
    if (busy) return; busy = true;
    let r = null;
    try { r = await C.api('dash', { pw }); } catch (e) { r = null; }
    busy = false;
    if (!r) { $('#netbar').hidden = false; $('#netbar').textContent = '서버에 연결되지 않아요. 4초 뒤 다시 시도해요.'; if (first && !data) login('서버에 연결되지 않아요. config.js의 주소를 확인하세요.'); return; }
    if (!r.ok) { sessionStorage.removeItem('hscp_tpw'); clearInterval(timer); return login(r.error || '비밀번호가 맞지 않아요.'); }
    if (!C.isDemo()) $('#netbar').hidden = true;
    sessionStorage.setItem('hscp_tpw', pw);
    lastOk = new Date();
    notifyNew(r.events || []);
    data = r; draw();
    if (first) { clearInterval(timer); timer = setInterval(() => load(false), 4000); }
  }

  function evKey(e) { return e.t + '|' + e.sid + '|' + e.act; }
  function notifyNew(evs) {
    if (!seen) { seen = new Set(evs.map(evKey)); return; }
    evs.forEach(e => {
      const k = evKey(e); if (seen.has(k)) return; seen.add(k);
      if (e.act === '해제') return toast(`${e.sid} ${e.name} 잠금 해제됨`, 'u');
      toast(`${e.sid} ${e.name} 화면 이탈 ${e.n}회 — ${e.act === '잠금' ? '잠김' : '경고'}`, e.act === '잠금' ? '' : 'w');
      if (sound) beep(e.act === '잠금');
    });
  }
  function toast(msg, cls) {
    const el = document.createElement('div'); el.className = 'toast ' + (cls || ''); el.textContent = msg;
    $('#toasts').appendChild(el); setTimeout(() => el.remove(), 8000);
  }
  let actx = null;
  function beep(strong) {
    try {
      actx = actx || new (window.AudioContext || window.webkitAudioContext)();
      const o = actx.createOscillator(), g = actx.createGain(); o.connect(g); g.connect(actx.destination);
      o.frequency.value = strong ? 880 : 660; g.gain.value = .08; o.start(); o.stop(actx.currentTime + (strong ? .35 : .18));
    } catch (e) {}
  }

  const cls = s => String(s.sid || '').slice(1, 2);
  function status(s) {
    const age = (Date.now() - new Date(s.last).getTime()) / 1000;
    if (s.submitted) return ['제출', 'done'];
    if (s.locked) return ['잠김', 'p-lock'];
    if (age > 75) return ['연결 끊김', 'off'];
    if (s.leaves > 0) return [`경고 ${s.leaves}회`, 'warn'];
    return ['진행 중', ''];
  }
  function fbPill(f) {
    if (!f) return '<span class="small">-</span>';
    const m = { '대기': ['작성 대기', 'off'], '작성 중': ['작성 중', 'off'], '확인 필요': ['비공개', 'warn'], '공개': ['공개', 'done'], '오류': ['오류', 'p-lock'], '서버 혼잡': ['서버 혼잡', 'warn'] }[f] || [f, ''];
    return `<span class="pill ${m[1]}">${m[0]}</span>`;
  }
  const isToday = iso => { const d = new Date(iso), n = new Date(); return d.toDateString() === n.toDateString(); };

  function draw() {
    if (!data) return;
    const all = data.students.filter(s => !F.today || isToday(s.last));
    const classes = [...new Set(all.map(cls))].sort();
    let list = all.filter(s => (!F.cls || cls(s) === F.cls) && (!F.q || (s.sid + s.name).includes(F.q)));
    if (F.only === 'left') list = list.filter(s => s.leaves > 0);
    if (F.only === 'lock') list = list.filter(s => s.locked);
    if (F.only === 'notyet') list = list.filter(s => !s.submitted);
    if (F.only === 'fb') list = list.filter(s => s.fb === '확인 필요' || s.fb === '오류');
    list.sort((a, b) => (b.locked - a.locked) || (String(a.sid).localeCompare(String(b.sid))));
    const scope = all.filter(s => !F.cls || cls(s) === F.cls);
    const nFb = scope.filter(s => s.fb === '확인 필요' || s.fb === '오류').length;
    const nLock = scope.filter(s => s.locked).length, nLeft = scope.filter(s => s.leaves > 0).length, nSub = scope.filter(s => s.submitted).length;
    const focusQ = document.activeElement && document.activeElement.id === 'q';
    T.innerHTML = `<div class="bar"><div><h1>실습 현황</h1><span class="small">4초마다 자동 갱신 · 마지막 갱신 ${lastOk ? C.fmtTime(lastOk.toISOString()) : ''}</span></div>
      <div class="row"><button class="toggle ${sound ? 'on' : ''}" id="snd" aria-pressed="${sound}"><span class="sw" aria-hidden="true"></span>이탈 알림음</button>
      <button class="btn ghost sm" id="out">나가기</button></div></div>
      <div class="tiles">
        <div class="tile"><b>${scope.length}</b><span>접속한 학생</span></div>
        <div class="tile"><b>${nSub}</b><span>제출 완료</span></div>
        <div class="tile ${nLock ? 'red' : ''}"><b>${nLock}</b><span>잠긴 학생</span></div>
        <div class="tile ${nLeft ? 'red' : ''}"><b>${nLeft}</b><span>화면 이탈 경험</span></div>
        <div class="tile ${nFb ? 'yel' : ''}"><b>${nFb}</b><span>피드백 오류·비공개</span></div></div>
      <div class="row" style="margin-top:12px">
        <div class="filters" role="group" aria-label="반"><button class="chip ${!F.cls ? 'on' : ''}" data-f="cls" data-v="">전체 반</button>${classes.map(c => `<button class="chip ${F.cls === c ? 'on' : ''}" data-f="cls" data-v="${esc(c)}">${+c}반</button>`).join('')}</div>
        <div class="filters" role="group" aria-label="보기"><button class="chip ${!F.only ? 'on' : ''}" data-f="only" data-v="">모두</button><button class="chip ${F.only === 'left' ? 'on' : ''}" data-f="only" data-v="left">이탈 학생</button><button class="chip ${F.only === 'lock' ? 'on' : ''}" data-f="only" data-v="lock">잠긴 학생</button><button class="chip ${F.only === 'notyet' ? 'on' : ''}" data-f="only" data-v="notyet">미제출</button><button class="chip ${F.only === 'fb' ? 'on' : ''}" data-f="only" data-v="fb">피드백 오류·비공개</button></div>
        <button class="toggle ${F.today ? 'on' : ''}" id="today" aria-pressed="${F.today}"><span class="sw" aria-hidden="true"></span>오늘 접속만</button>
        <input id="q" class="inp" style="max-width:180px;padding:6px 10px" placeholder="학번·이름 찾기" value="${esc(F.q)}"></div>
      <div class="layout"><div style="overflow:auto"><table class="st"><thead><tr><th>학번</th><th>이름</th><th>희망 학교</th><th>진행</th><th>이탈</th><th>마지막 이탈</th><th>상태</th><th>AI 피드백</th><th></th></tr></thead><tbody>
        ${list.length ? list.map(s => { const [st, sc] = status(s); return `<tr class="${s.locked ? 'locked' : s.leaves > 0 ? 'left' : ''}" data-sid="${esc(s.sid)}">
          <td><b>${esc(s.sid)}</b></td><td>${esc(s.name)}</td><td>${esc(s.school)}${s.dept ? '<br><span class="small">' + esc(s.dept) + '</span>' : ''}</td>
          <td><div class="steps" title="${esc(STEPN[s.step] || '')}">${[1, 2, 3, 4, 5].map(i => `<i class="${s.step >= i ? 'on' : ''}"></i>`).join('')}</div><span class="small">${esc(STEPN[s.step] || '')}</span></td>
          <td><span class="lv ${s.leaves > 0 ? 'r' : ''}">${s.leaves}</span></td><td>${esc(C.fmtTime(s.lastLeave))}</td>
          <td><span class="pill ${sc}">${st}</span></td>
          <td>${fbPill(s.fb)}</td>
          <td>${s.locked ? `<button class="btn sm" data-unlock="${esc(s.sid)}">잠금 해제</button>` : ''}</td></tr>`; }).join('') : `<tr><td colspan="9" style="text-align:center;padding:24px;color:var(--mute)">${data.students.length ? '조건에 맞는 학생이 없어요.' : '아직 접속한 학생이 없어요. 학생들에게 웹앱 주소를 안내하세요.'}</td></tr>`}
      </tbody></table><p class="small">학생 줄을 누르면 제출한 답을 볼 수 있어요.</p></div>
      <aside class="feed"><h3>이탈 기록</h3><ul>${(data.events || []).slice().reverse().map(e => `<li><span class="t">${esc(C.fmtTime(e.t))}</span> <b>${esc(e.sid)} ${esc(e.name)}</b><br>${e.act === '해제' ? '잠금 해제' : `${esc(e.kind)} — ${e.n}회째, ${esc(e.act)}`}</li>`).join('') || '<li class="small">아직 없어요.</li>'}</ul></aside></div>`;
    if (focusQ) { const q = $('#q'); q.focus(); q.setSelectionRange(q.value.length, q.value.length); }
  }

  T.addEventListener('click', async e => {
    const f = e.target.closest('[data-f]'); if (f) { F[f.dataset.f] = f.dataset.v; return draw(); }
    if (e.target.closest('#today')) { F.today = !F.today; return draw(); }
    if (e.target.closest('#snd')) { sound = !sound; if (sound) beep(false); return draw(); }
    if (e.target.closest('#out')) { sessionStorage.removeItem('hscp_tpw'); clearInterval(timer); pw = ''; data = null; seen = null; return login(); }
    const u = e.target.closest('[data-unlock]');
    if (u) { e.stopPropagation(); u.disabled = true; u.textContent = '해제 중…'; const r = await C.api('unlock', { pw, sid: u.dataset.unlock }).catch(() => null); if (!r || !r.ok) toast('해제하지 못했어요. 다시 눌러 주세요.'); return load(false); }
    const tr = e.target.closest('tr[data-sid]'); if (tr) detail(tr.dataset.sid);
  });
  T.addEventListener('input', e => { if (e.target.id === 'q') { F.q = e.target.value.trim(); draw(); } });

  /* 제출 답 상세 */
  const CAT = {}; (window.DATA ? DATA.catalog : []).forEach(c => { CAT[C.norm(c.n)] = c; });
  function areaOfName(n) {
    const c = CAT[C.norm(n)]; if (!c) return 'etc';
    if (c.a === '전문') return 'voc';
    const g = c.g || '';
    return g.startsWith('국어') ? 'kor' : g.startsWith('수학') ? 'math' : g.startsWith('영어') ? 'eng' : g.startsWith('사회') ? 'soc' : g.startsWith('과학') ? 'sci' : g.startsWith('체육') ? 'pe' : g.startsWith('예술') ? 'art' : 'etc';
  }
  function ttFromSem(str) {
    const items = String(str || '').split(/,\s*(?![^()]*\))/).map(x => x.trim()).filter(Boolean).map(x => { const m = x.match(/^(.*)\((\d+)\)$/); return m ? { n: m[1].trim(), h: +m[2], area: areaOfName(m[1]) } : null; }).filter(Boolean);
    return C.makeTimetable(items, 3);
  }
  let curDetail = null;
  async function detail(sid) {
    modal.hidden = false; modal.innerHTML = '<div class="box"><p>불러오는 중…</p></div>';
    const r = await C.api('detail', { pw, sid }).catch(() => null);
    const s = data.students.find(x => String(x.sid) === String(sid)) || {};
    if (!r || !r.ok) { modal.innerHTML = `<div class="box"><p>불러오지 못했어요.</p><div class="acts"><button class="btn ghost" data-x>닫기</button></div></div>`; return; }
    const d = r.data;
    if (!d) { modal.innerHTML = `<div class="box"><h2>${esc(sid)} ${esc(s.name || '')}</h2><p>아직 제출하지 않았어요. 현재 단계: ${esc(STEPN[s.step] || '')}, 이탈 ${s.leaves || 0}회</p><div class="acts"><button class="btn ghost" data-x>닫기</button></div></div>`; return; }
    curDetail = d; curFb = null; drawDetail(2);
    const f = await C.api('fbget', { pw, sid }).catch(() => null);
    curFb = f && f.ok ? (f.fb || { status: '', text: '' }) : { status: '?', text: '', memo: '피드백을 불러오지 못했어요.' };
    paintFbEdit();
  }
  let curFb = null;
  function fbEditHtml() {
    if (!curFb) return '<p class="small">AI 피드백을 불러오는 중…</p>';
    const f = curFb, pub = f.status === '공개';
    const wait = f.status === '대기' || f.status === '작성 중';
    return `<div class="row" style="justify-content:space-between"><h3>AI 피드백 ${fbPill(wait && f.busy ? '서버 혼잡' : f.status)}</h3>${f.pub ? `<span class="small">공개 ${esc(C.fmtTime(f.pub))}</span>` : ''}</div>
      ${f.memo && !(wait && f.busy) ? `<p class="err">${esc(f.memo)}</p>` : ''}
      ${wait && f.busy ? `<p class="small" style="color:var(--warn)">Gemini 서버가 붐벼서 ${esc(C.fmtTime(f.busy).slice(0, 5))}부터 1분마다 자동으로 다시 시도하고 있어요. 30분 넘게 이어지면 ‘오류’로 바뀌어요.<br>${esc(f.memo)}</p>` : wait ? '<p class="small">AI가 피드백을 만들고 있어요. 1~2분 뒤 학생 줄을 다시 눌러 보세요.</p>' : ''}
      ${!wait ? `<p class="small">${pub ? '학생에게 이미 보이는 글이에요. 고친 뒤 [고친 내용 저장]을 누르면 학생 화면에도 반영돼요.' : '학생에게 아직 보이지 않는 글이에요.'} ‘## 제목’ 줄은 항목 제목, ‘Q.’·‘A.’ 줄은 상담 질문과 답이에요.</p>
      <textarea id="fbtext" class="inp" style="min-height:260px;font-size:15px">${esc(f.text)}</textarea>
      <div class="acts" style="justify-content:flex-start">
        ${pub ? '<button class="btn ghost sm" data-fb="unpub">공개 취소</button><button class="btn sm" data-fb="save">고친 내용 저장</button>' : '<button class="btn sm" data-fb="pub">저장하고 공개</button><button class="btn ghost sm" data-fb="save">저장만</button>'}
        <button class="btn ghost sm" data-fb="regen">AI로 다시 만들기</button></div>` : '<div class="acts" style="justify-content:flex-start"><button class="btn ghost sm" data-fb="reload">다시 불러오기</button></div>'}
      <div class="okmsg" id="fbmsg" role="status"></div>`;
  }
  function paintFbEdit() { const el = modal.querySelector('#fbedit'); if (el) el.innerHTML = fbEditHtml(); }
  async function fbAction(kind) {
    const sid = curDetail.sid, ta = modal.querySelector('#fbtext'), text = ta ? ta.value : undefined, msg = () => modal.querySelector('#fbmsg');
    if (kind === 'reload') { curFb = null; paintFbEdit(); const f = await C.api('fbget', { pw, sid }).catch(() => null); curFb = f && f.ok ? (f.fb || { status: '', text: '' }) : curFb; return paintFbEdit(); }
    if (kind === 'regen' && !confirmBox()) return;
    const req = kind === 'save' ? ['fbsave', { text }] : kind === 'pub' ? ['fbpublish', { text, on: true }] : kind === 'unpub' ? ['fbpublish', { text, on: false }] : ['fbregen', {}];
    modal.querySelectorAll('[data-fb]').forEach(b => { b.disabled = true; });
    const r = await C.api(req[0], Object.assign({ pw, sid }, req[1])).catch(() => null);
    if (!r || !r.ok) { modal.querySelectorAll('[data-fb]').forEach(b => { b.disabled = false; }); const m = msg(); if (m) { m.className = 'err'; m.textContent = (r && r.error) || '서버에 연결되지 않았어요.'; } return; }
    if (typeof text === 'string') curFb.text = text;
    curFb.status = kind === 'pub' ? '공개' : kind === 'unpub' ? '확인 필요' : kind === 'regen' ? '대기' : curFb.status;
    if (kind === 'pub') curFb.pub = new Date().toISOString();
    if (kind === 'regen') curFb.text = '';
    paintFbEdit();
    const m = msg(); if (m) m.textContent = { save: '저장했어요.', pub: '공개했어요. 학생이 새로고침하면 보여요.', unpub: '공개를 취소했어요.', regen: 'AI에게 다시 요청했어요. 1~2분 뒤 새 글이 학생에게 바로 공개돼요.' }[kind];
    load(false);
  }
  let regenArmed = 0;
  function confirmBox() { // 다시 만들기는 두 번 눌러야 실행 (고친 글이 사라지므로)
    if (Date.now() - regenArmed < 4000) { regenArmed = 0; return true; }
    regenArmed = Date.now(); const m = modal.querySelector('#fbmsg'); if (m) { m.className = 'err'; m.textContent = '지금 글이 지워지고 새로 만들어져요. 계속하려면 한 번 더 누르세요.'; }
    return false;
  }
  function drawDetail(k) {
    const d = curDetail, qs = d.track === '일반고' ? ['진로 연결(기본→심화)', '선택그룹 조건 충족', '수능 범위·학습 부담', '실제 개설 여부'] : ['1~3학년 전문교과 이해', '전공·적성 일치', '자격증·희망 직무 탐색', '타 학과·소수 선택과목 확인'];
    const sem = C.SEMS[k];
    const ta = modal.querySelector('#fbtext'); if (ta && curFb) curFb.text = ta.value;
    modal.innerHTML = `<div class="box wide detail" role="dialog"><h2>${esc(d.sid)} ${esc(d.name)}</h2><p class="small">${esc(d.track)} / ${esc(d.school)} ${esc(d.dept || '')} / 제출 ${esc(C.fmtTime(d.t))} / 이탈 ${d.leaves || 0}회</p>
      <dl style="margin-top:10px"><dt>희망 진로</dt><dd>${esc(d.career)}</dd><dt>선택</dt><dd>${esc(d.choices).replace(/ \/ /g, '<br>')}</dd><dt>${d.track === '일반고' ? '핵심 과목' : '로드맵'}</dt><dd>${esc(d.plan).replace(/ \/ /g, '<br>')}</dd>
      <dt>검토 O/X</dt><dd>${qs.map((q, i) => `${esc(q)} <b>${esc((d.ox || [])[i] || '-')}</b>`).join('<br>')}</dd><dt>상담 질문</dt><dd><b>${esc(d.question)}</b></dd></dl>
      <div id="fbedit" class="sheet" style="margin:14px 0">${fbEditHtml()}</div>
      <h3>가상 시간표</h3>
      <div class="semtabs" style="margin-top:8px">${C.SEMS.map((s, i) => `<button class="${i === k ? 'cur' : ''}" data-dk="${i}">${s}</button>`).join('')}</div>
      <p class="small">${esc(sem)} 과목: ${esc((d.sems || {})[sem] || '')}</p>${C.timetableHtml(ttFromSem((d.sems || {})[sem]))}
      <div class="acts"><button class="btn ghost" data-x>닫기</button></div></div>`;
  }
  modal.addEventListener('click', e => {
    if (e.target.closest('[data-x]') || (e.target === modal && !modal.querySelector('#fbtext'))) { modal.hidden = true; modal.innerHTML = ''; return; }
    const b = e.target.closest('[data-dk]'); if (b) drawDetail(+b.dataset.dk);
    const f = e.target.closest('[data-fb]'); if (f && !f.disabled) fbAction(f.dataset.fb);
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !(e.target && e.target.id === 'fbtext')) { modal.hidden = true; modal.innerHTML = ''; } });

  if (pw) load(true); else login();
})();
