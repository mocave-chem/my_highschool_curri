/* 학생용 웹앱 */
(function () {
  'use strict';
  const C = window.CORE, DATA = window.DATA, esc = C.esc, SEMS = C.SEMS;
  const $ = s => document.querySelector(s);
  const app = $('#app');
  const VOCK = ['전문공통', '전공일반', '전공실무'];
  const isVoc = s => VOCK.includes(s.k);
  const KL = { 공통: '공통', 일반: '일반 선택', 진로: '진로 선택', 융합: '융합 선택', 전문공통: '전문 공통', 전공일반: '전공 일반', 전공실무: '전공 실무' };
  const areaOf = s => {
    if (isVoc(s)) return 'voc';
    const g = s.g || '';
    return g.startsWith('국어') ? 'kor' : g.startsWith('수학') ? 'math' : g.startsWith('영어') ? 'eng' : g.startsWith('사회') ? 'soc'
      : g.startsWith('과학') ? 'sci' : g.startsWith('체육') ? 'pe' : g.startsWith('예술') ? 'art' : 'etc';
  };
  const CAT = {}; DATA.catalog.forEach(c => { CAT[C.norm(c.n)] = c; });
  const CSAT = new Set(DATA.csat.map(C.norm));
  const isCsat = n => CSAT.has(C.norm(n));
  const STEPS = ['개념', '편성표 읽기', '과목 탐색', '나의 설계', '점검·제출', '시간표'];

  /* ---------- 상태 ---------- */
  const blank = () => ({
    sid: '', name: '', track: '', schoolId: '', deptId: '', step: 0, maxStep: 0,
    flipped: [false, false, false], checks: [false, false, false, false, false], career: '',
    gen: { typed: { 0: [], 1: [] }, picks: {}, keys: [] },
    voc: { grp: {}, road: { 1: [], 2: [], 3: [] }, memo: { 1: '', 2: '', 3: '' } },
    ox: [null, null, null, null], question: '', leaves: 0, locked: false, submitted: false,
    sem: 0, ttSem: 2, cl: null, fd: { q: '', area: '', g: '', k: '', mine: true, more: 0 }
  });
  let S = blank();
  const KEY = sid => 'hscp_s_' + sid;
  function save() { try { if (S.sid) { localStorage.setItem(KEY(S.sid), JSON.stringify(S)); localStorage.setItem('hscp_cur', S.sid); } } catch (e) {} }
  function loadSaved(sid) { try { const v = JSON.parse(localStorage.getItem(KEY(sid))); return v ? Object.assign(blank(), v) : null; } catch (e) { return null; } }

  const school = () => DATA.schools.find(s => s.id === S.schoolId);
  const dept = () => { const sc = school(); return sc && sc.depts.find(d => d.id === S.deptId); };
  const isGen = () => S.track === '일반고';

  /* 선택군에서 고른 과목 */
  function chosenSubs() {
    const d = dept(), out = [];
    if (!d) return out;
    d.groups.forEach(g => {
      if (isGen()) {
        (S.gen.picks[g.id] || []).forEach(l => { const o = g.options.find(o => o.label === l); if (o) o.subs.forEach(s => out.push(Object.assign({ gid: g.id }, s))); });
      } else {
        const i = S.voc.grp[g.id];
        if (i != null && i >= 0 && g.options[i]) g.options[i].subs.forEach(s => out.push(Object.assign({ gid: g.id, outside: !!g.outside }, s)));
      }
    });
    return out;
  }
  const planSubs = () => dept().subs.map(s => Object.assign({ fixed: true }, s)).concat(chosenSubs());
  const semsOf = s => s.cr.map((v, i) => v ? SEMS[i] : null).filter(Boolean);
  const crText = s => s.cr.map((v, i) => v ? `${SEMS[i]} ${v}` : null).filter(Boolean).join(', ') + '학점';

  /* 이 과목이 내 학교(학과) 편성표 어디에 있나 */
  function whereInSchool(name) {
    const d = dept(); if (!d) return [];
    const k = C.norm(name), out = [];
    d.subs.forEach(s => { if (C.norm(s.n) === k) semsOf(s).forEach(x => out.push(x + (isGen() ? ' 지정' : ''))); });
    d.groups.forEach(g => g.options.forEach(o => o.subs.forEach(s => { if (C.norm(s.n) === k) semsOf(s).forEach(x => out.push(x + ' 선택')); })));
    return [...new Set(out)];
  }

  /* ---------- 서버 ---------- */
  const netbar = $('#netbar');
  function setNet(ok) { netbar.hidden = ok; if (!ok) netbar.textContent = '서버에 연결되지 않아요. 입력한 내용은 이 기기에 저장되고 있어요.'; }
  async function call(action, payload) {
    try { const r = await C.api(action, payload); setNet(true); return r; } catch (e) { setNet(false); return null; }
  }
  if (C.isDemo()) { netbar.hidden = false; netbar.textContent = '체험 모드: 답이 구글 시트로 전송되지 않아요.'; netbar.dataset.demo = '1'; }
  const ping = () => S.sid && !S.submitted && call('ping', { sid: S.sid, step: S.step });

  /* ---------- 이탈 감지 · 잠금 ---------- */
  let monitoring = false, lastLeave = 0, pollTimer = null, hbTimer = null;
  function startMonitor() {
    monitoring = !S.submitted;
    clearInterval(hbTimer); hbTimer = setInterval(ping, 30000);
  }
  function onLeave(kind) {
    if (!monitoring || S.submitted || S.step < 1) return;
    const now = Date.now(); if (now - lastLeave < 2000) return; lastLeave = now;
    S.leaves++; save();
    const local = S.leaves;
    call('leave', { sid: S.sid, kind, count: local }).then(r => {
      if (r && r.ok) { S.leaves = Math.max(S.leaves, r.leaves || 0); if (r.locked && !S.locked) lockScreen(); save(); }
    });
    if (S.leaves >= 2) lockScreen(); else warnModal();
  }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') onLeave('탭 전환·창 최소화'); });
  window.addEventListener('blur', () => onLeave('다른 창·주소창 클릭'));

  function warnModal() {
    openModal(`<div class="box warn" role="alertdialog" aria-labelledby="wt"><h2 id="wt">다른 화면으로 이동했어요 (${S.leaves}회)</h2>
      <p>실습 중에는 이 화면만 사용해요. 과목 정보는 3단계 ‘과목 찾아보기’에 모두 있어요.</p>
      <p><b>한 번 더 이동하면 화면이 잠기고 선생님 화면에 표시돼요.</b></p>
      <div class="acts"><button class="btn" data-m="close">알겠어요</button></div></div>`);
  }
  const lockEl = $('#lock');
  function lockScreen() {
    S.locked = true; save(); closeModal();
    lockEl.hidden = false;
    lockEl.innerHTML = `<div class="in" role="alertdialog" aria-labelledby="lkt"><div class="big" aria-hidden="true">🔒</div>
      <h1 id="lkt">화면이 잠겼어요</h1>
      <p>활동 중 다른 화면으로 ${S.leaves}번 이동했어요. 손을 들어 선생님께 알려 주세요.<br>선생님이 해제하면 이어서 할 수 있어요.</p>
      <p class="small" style="color:#AEB6D8">입력한 내용은 그대로 저장돼 있어요.</p>
      <input id="unlockpw" class="inp" type="password" placeholder="선생님 비밀번호" aria-label="선생님 비밀번호" autocomplete="off">
      <div><button class="btn" id="unlockbtn">선생님이 해제하기</button></div><div class="err" id="unlockerr"></div></div>`;
    $('#unlockbtn').onclick = async () => {
      const code = $('#unlockpw').value.trim(); if (!code) return;
      const r = await call('unlockByCode', { sid: S.sid, code });
      if (r && r.ok) unlock(); else $('#unlockerr').textContent = (r && r.error) || '서버에 연결되지 않았어요.';
    };
    clearInterval(pollTimer);
    pollTimer = setInterval(async () => { const r = await call('status', { sid: S.sid }); if (r && r.ok && !r.locked) unlock(); }, 4000);
  }
  function unlock() { S.locked = false; save(); clearInterval(pollTimer); lockEl.hidden = true; lockEl.innerHTML = ''; lastLeave = Date.now(); }

  /* ---------- 모달 ---------- */
  const modal = $('#modal');
  function openModal(html) { modal.innerHTML = html; modal.hidden = false; const b = modal.querySelector('button'); if (b) b.focus(); }
  function closeModal() { modal.hidden = true; modal.innerHTML = ''; }
  modal.addEventListener('click', e => {
    const b = e.target.closest('[data-m]'); if (e.target === modal) return closeModal();
    if (!b) return; if (b.dataset.m === 'close') closeModal(); else if (b.dataset.m === 'submit') doSubmit();
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !modal.hidden) closeModal(); });

  function subjectModal(name) {
    const d = dept(), c = CAT[C.norm(name)] || {}, ncs = d && d.ncs && d.ncs[name];
    const ps = d ? planSubs().concat(d.groups.flatMap(g => g.options.flatMap(o => o.subs))).find(s => s.n === name) : null;
    const k = (ps && ps.k) || c.k;
    let h = `<div class="box" role="dialog" aria-labelledby="smt"><h2 id="smt">${esc(name)}</h2><p class="small">${esc(KL[k] || k || '')}${c.g || (ps && ps.g) ? ' / ' + esc(c.g || ps.g) : ''}${c.x ? ' / 학교가 개발한 과목(고시 외)' : ''}</p>`;
    if (c.d) h += `<p>${esc(c.d)}</p>`;
    if (ncs && ncs.length) h += `<h3 style="margin-top:12px">이 학교에서 배우는 능력단위</h3><ul>${ncs.map(x => `<li>${esc(x)}</li>`).join('')}</ul>`;
    else if (c.areas) h += `<h3 style="margin-top:12px">학습영역</h3><p>${esc(c.areas.join(', '))}</p>`;
    if (!c.d && !ncs && !c.areas) h += `<p class="small">자세한 내용은 진학 상담 때 선생님께 물어보세요.</p>`;
    openModal(h + `<div class="acts"><button class="btn ghost" data-m="close">닫기</button></div></div>`);
  }

  /* ---------- 머리띠 · 아래 버튼 ---------- */
  function renderHeader() {
    const sc = school(), d = dept();
    $('#who').innerHTML = S.step > 0 && sc ? `<b>${esc(S.sid)} ${esc(S.name)}</b><br>${esc(sc.name)}${sc.depts.length > 1 ? ' ' + esc(d.name) : ''}` : '';
    const rail = $('#rail');
    if (S.step === 0) { rail.innerHTML = ''; rail.hidden = true; return; }
    rail.hidden = false;
    rail.innerHTML = STEPS.map((t, i) => {
      const n = i + 1, cls = n === S.step ? 'cur' : (n <= S.maxStep ? 'done' : '');
      const can = !S.submitted ? (n <= S.maxStep && n <= 5) : n === 6;
      return `<button class="${cls}" ${can && n !== S.step ? `data-go="${n}"` : 'disabled'} aria-current="${n === S.step ? 'step' : 'false'}">${n <= 5 ? n + '. ' : ''}${t}</button>`;
    }).join('');
  }
  $('#rail').addEventListener('click', e => { const b = e.target.closest('[data-go]'); if (b) go(+b.dataset.go); });

  let navEl = null;
  function renderNav() {
    if (!navEl) { navEl = document.createElement('div'); navEl.className = 'navbar'; document.body.appendChild(navEl); navEl.addEventListener('click', onNav); }
    if (S.step === 6) { navEl.hidden = true; return; }
    navEl.hidden = false;
    const v = stepCheck(S.step);
    const label = S.step === 0 ? '시작하기' : S.step === 5 ? '제출하기' : '다음 단계';
    navEl.innerHTML = `<div class="navbar-in">${S.step > 1 ? '<button class="btn ghost" data-nav="prev">이전</button>' : ''}
      <div class="hint" id="navhint">${v ? esc(v) : (S.step === 5 ? '모두 확인했으면 제출하세요.' : '좋아요! 다음 단계로 가요.')}</div>
      <button class="btn" data-nav="next" ${v ? 'disabled' : ''}>${label}</button></div>`;
  }
  function refreshNav() {
    if (!navEl) return; const v = stepCheck(S.step);
    const b = navEl.querySelector('[data-nav="next"]'); if (b) b.disabled = !!v;
    const h = navEl.querySelector('#navhint'); if (h) h.textContent = v || (S.step === 5 ? '모두 확인했으면 제출하세요.' : '좋아요! 다음 단계로 가요.');
  }
  function onNav(e) {
    const b = e.target.closest('[data-nav]'); if (!b || b.disabled) return;
    if (b.dataset.nav === 'prev') return go(S.step - 1);
    if (S.step === 0) return start();
    if (S.step === 5) return confirmSubmit();
    go(S.step + 1);
  }
  function go(n) {
    S.step = n; S.maxStep = Math.max(S.maxStep, n); save(); render();
    window.scrollTo(0, 0); app.focus({ preventScroll: true }); ping();
  }

  /* ---------- 단계별 완료 조건 (빈 문자열이면 통과) ---------- */
  function stepCheck(n) {
    if (n === 0) {
      if (!/^\d{4}$/.test(S.sid)) return '학번 4자리를 적어 주세요. (예: 3115 = 3학년 1반 15번)';
      if (!/^[가-힣]{2,5}$/.test(S.name)) return '이름을 한글로 적어 주세요.';
      if (!S.track) return '희망하는 고등학교 유형을 고르세요.';
      if (!S.schoolId) return '희망 학교를 고르세요.';
      if (!S.deptId) return '학과를 고르세요.';
      return '';
    }
    if (n === 1) { const k = S.flipped.filter(Boolean).length; return k < 3 ? `카드를 눌러 뒤집어 보세요. (${k}/3)` : ''; }
    if (n === 2) { const k = S.checks.filter(Boolean).length; return k < 5 ? `종이 편성표에 표시하며 하나씩 체크하세요. (${k}/5)` : ''; }
    if (n === 3) { const m = C.validateText(S.career, C.MIN.career); return m ? '희망 진로: ' + m : ''; }
    if (n === 4) return isGen() ? genCheck() : vocCheck();
    if (n === 5) {
      const k = S.ox.filter(v => v != null).length; if (k < 4) return `검토 질문에 O 또는 X를 고르세요. (${k}/4)`;
      const m = C.validateText(S.question, C.MIN.question); return m ? '상담 질문: ' + m : '';
    }
    return '';
  }

  /* ========== Step 0 시작 ========== */
  function r0() {
    const schools = DATA.schools.filter(s => s.type === S.track);
    const sc = school();
    return `<h1>좋은 고등학교의 기준, <span class="hl">내가 배울 과목</span>으로 정해 보기</h1>
    <p class="lead">희망 학교의 2027학년도 편성표를 보며 세 가지를 확인해요.<br>
    무엇을 배울 수 있는지, 원하는 과목 조합이 가능한지, 희망 전공·직업과 이어지는 과목이 있는지.</p>
    <div class="sheet">
      <div class="row" style="align-items:flex-start">
        <div class="field" style="flex:1;min-width:140px;margin:0"><label for="sid">학번 4자리</label>
          <input id="sid" class="inp" inputmode="numeric" maxlength="4" autocomplete="off" placeholder="3115" value="${esc(S.sid)}" data-in="sid"></div>
        <div class="field" style="flex:1;min-width:140px;margin:0"><label for="nm">이름</label>
          <input id="nm" class="inp" maxlength="5" autocomplete="off" placeholder="김민지" value="${esc(S.name)}" data-in="name"></div>
      </div>
      <div class="field"><label>희망하는 고등학교 유형</label>
        <div class="pick2">
          <button class="choice ${S.track === '일반고' ? 'on' : ''}" data-act="track" data-v="일반고"><b>일반고</b><span>김제고, 김제여고, 덕암고</span></button>
          <button class="choice ${S.track === '특성화고' ? 'on' : ''}" data-act="track" data-v="특성화고"><b>특성화고·마이스터고</b><span>학과별 전공과 자격증 중심</span></button>
        </div></div>
      ${S.track ? `<div class="field"><label>희망 학교</label><div class="list">${schools.map(s => `<button class="chip ${s.id === S.schoolId ? 'on' : ''}" data-act="school" data-v="${s.id}">${esc(s.name)}</button>`).join('')}</div></div>` : ''}
      ${sc && sc.depts.length > 1 ? `<div class="field"><label>학과</label><div class="list">${sc.depts.map(d => `<button class="chip ${d.id === S.deptId ? 'on' : ''}" data-act="dept" data-v="${d.id}">${esc(d.name)}</button>`).join('')}</div></div>` : ''}
      <p class="small">고른 학교의 편성표를 종이로 받아 옆에 두세요.</p>
    </div>`;
  }
  async function start() {
    const sid = S.sid, name = S.name, track = S.track, schoolId = S.schoolId, deptId = S.deptId;
    const prev = loadSaved(sid);
    if (prev && prev.schoolId === schoolId && prev.deptId === deptId && prev.name === name && prev.maxStep > 0) {
      S = prev; // 이어서 하기
      if (S.step === 0) S.step = S.submitted ? 6 : Math.min(S.maxStep, 5);
    } else {
      S = Object.assign(blank(), { sid, name, track, schoolId, deptId, step: 1, maxStep: 1 });
      if (prev) { S.leaves = prev.leaves || 0; S.locked = !!prev.locked; }
    }
    save(); render(); window.scrollTo(0, 0);
    const sc = school(), d = dept();
    const r = await call('join', { sid, name, track, school: sc.name, dept: isGen() ? '' : d.name });
    if (r && r.ok) {
      S.leaves = Math.max(S.leaves, r.leaves || 0);
      if (r.locked) lockScreen();
      else if (S.locked) unlock();
      save();
    } else if (S.locked) lockScreen();
    startMonitor();
  }

  const redoLink = () => `<p style="margin-top:22px"><button class="info" data-act="redo">학번·이름·학교를 잘못 골랐다면 다시 고르기</button></p>`;
  /* ========== Step 1 개념 카드 ========== */
  const CARDS = [
    { t: '고등학교 과목은 어떻게 나뉠까?', b: [['보통교과', '공통과목(모두 배움) + 선택과목(골라서 배움)'], ['전문교과', '전문 공통, 전공 일반, 전공 실무 — 특성화고에서 직업 기술을 배우는 과목'], ['졸업', '3년 192학점 이상 = 교과 174 + 창의적 체험활동 18']] },
    { t: '과목을 ‘이수’하려면? (2026년부터)', b: [['공통과목', '출석 2/3 이상 + 성취율 40% 이상'], ['선택과목', '출석 2/3 이상'], ['주의', '이수 기준과 별개로, 대학 입시에서는 성적과 배운 과목을 따로 평가해요']] },
    { t: '선택과목은 세 종류', b: [['일반 선택', '그 교과의 기본 (예: 문학, 대수, 물리학)'], ['진로 선택', '심화·진로 내용 (예: 미적분Ⅱ, 생물의 유전)'], ['융합 선택', '실생활·여러 교과를 엮은 주제 (예: 금융과 경제생활)']] }
  ];
  function r1() {
    return `<h1>3분 개념 카드</h1><p class="lead">카드를 눌러 뒷면을 확인하세요.</p>
    <div class="cards">${CARDS.map((c, i) => `<button class="flip ${S.flipped[i] ? 'on' : ''}" data-act="flip" data-i="${i}" aria-pressed="${S.flipped[i]}">
      <div class="in"><div class="face front"><span class="num">카드 ${i + 1}</span><h3>${c.t}</h3><span class="tap">눌러서 뒤집기</span></div>
      <div class="face back"><span class="num">카드 ${i + 1}</span>${c.b.map(x => `<div class="ln"><b>${x[0]}</b> ${x[1]}</div>`).join('')}</div></div></button>`).join('')}</div>${redoLink()}`;
  }

  /* ========== Step 2 편성표 읽기 ========== */
  function vocRatio() {
    const d = dept(); let gen = 0, voc = 0;
    d.subs.forEach(s => { const t = s.cr.reduce((a, b) => a + b, 0); isVoc(s) ? voc += t : gen += t; });
    d.groups.forEach(g => { if (g.outside) return; const o = g.options[0]; o.subs.forEach(s => { voc += s.cr.reduce((a, b) => a + b, 0); }); });
    return [gen, voc];
  }
  function r2() {
    let four;
    if (isGen()) four = ['선택 그룹의 조건을 확인했나요?', '‘선택 과목수’ 칸이 그 그룹에서 고를 개수예요. 같은 과목은 두 번 고를 수 없어요.'];
    else { const [g, v] = vocRatio(); four = ['보통교과와 전문교과의 비율을 확인했나요?', `우리 학과는 보통교과 ${g}학점, 전문교과 ${v}학점이에요. 표 아래 ‘이수학점 합계’ 줄에서 찾아보세요.`]; }
    const items = [
      ['2027학년도 입학생용 3개년 편성표인가요?', '표 맨 위 제목의 연도에 형광펜을 칠하세요.'],
      ['학교 지정 과목과 학생 선택 과목을 구분했나요?', isGen() ? '‘선택 그룹’ 칸이 ‘지정’이면 모두 배우는 과목, ‘선택1, 선택2…’면 골라서 배우는 과목이에요.' : '‘택1’이라고 적힌 칸만 골라서 배우고, 나머지는 모두 배우는 과목이에요.'],
      ['기준 학점이 아니라 학기 칸의 숫자를 읽었나요?', '예: 1학년 1학기 칸에 4 → 그 학기에 일주일 4시간 수업. 이것이 실제 배당 학점이에요.'],
      four,
      ['편성표에 있어도 열리지 않을 수 있다는 걸 알았나요?', '신청 인원이 너무 적으면 개설되지 않을 수 있어요. 이때는 공동교육과정이나 온라인학교로 들을 수 있어요.']
    ];
    return `<h1>내 학교 편성표 읽기</h1><p class="lead">종이 편성표에 형광펜으로 표시하며 하나씩 체크하세요.</p>
    <ol class="checks">${items.map((x, i) => `<li><button class="ck ${S.checks[i] ? 'on' : ''}" data-act="check" data-i="${i}" aria-pressed="${S.checks[i]}">
      <span class="box" aria-hidden="true">${S.checks[i] ? '✓' : ''}</span><span class="t"><b>${i + 1}. ${x[0]}</b><span>${x[1]}</span></span></button></li>`).join('')}</ol>`;
  }

  /* ========== Step 3 과목 탐색 ========== */
  function r3() {
    const d = dept();
    let h = `<h1>과목 탐색</h1><p class="lead">희망 진로를 적고, 관련 과목이 우리 학교에 있는지 찾아보세요.</p>
    <div class="sheet"><div class="field" style="margin:0"><label for="career">내 희망 진로 (대학 전공 또는 하고 싶은 일)</label>
      <input id="career" class="inp" data-in="career" data-chk="career" maxlength="40" autocomplete="off" placeholder="${isGen() ? '예: 간호학과, 게임 개발자, 초등교사' : '예: 헤어디자이너, 건축 시공 기술자, 드론 조종사'}" value="${esc(S.career)}">
      <div class="err" id="err-career"></div></div></div>`;
    if (!isGen()) {
      const byG = [1, 2, 3].map(g => planVocAll().filter(s => s.cr[2 * g - 2] + s.cr[2 * g - 1] > 0).map(s => s.n));
      h += `<div class="sheet"><h2>우리 학과 미리 보기</h2><p class="small" style="margin-top:4px">${esc(d.name)}가 기르는 인력</p>
        <div class="list">${d.jobs.map(j => `<span class="chip fixed">${esc(j)}</span>`).join('')}</div>
        ${byG.map((l, i) => `<p style="margin-top:10px"><b>${i + 1}학년 전문교과</b><br><span class="small" style="color:var(--ink2)">${esc([...new Set(l)].join(', '))}</span></p>`).join('')}
        <p class="small">과목 이름을 4단계에서 누르면 실제로 배우는 내용(능력단위)이 나와요.</p></div>`;
    }
    h += `<h2 style="margin-top:22px">계열별 추천 과목 예시</h2><div class="clusters" style="margin-top:10px">`;
    DATA.clusters.forEach(c => {
      h += `<button class="cl ${S.cl === c.id ? 'on' : ''}" data-act="cl" data-v="${c.id}" aria-expanded="${S.cl === c.id}"><div class="nm">${c.icon} ${esc(c.name)}</div><div class="ex">${esc(c.ex)}</div></button>`;
    });
    const oc = DATA.clusters.find(c => c.id === S.cl);
    if (oc) h += `<div class="cldetail"><h3>${esc(oc.name)}</h3><ul class="sublist">${oc.subs.map(n => subLi(n)).join('')}</ul><p class="small" style="margin-top:8px">근거: ${esc(oc.src)}</p></div>`;
    h += `</div>`;
    h += `<h2 style="margin-top:26px">과목 찾아보기</h2><p class="small">2022 개정 교육과정 전체 과목 ${DATA.catalog.length}개</p>${finderHtml()}${redoLink()}`;
    return h;
  }
  const planVocAll = () => { const d = dept(); return d.subs.filter(isVoc).concat(d.groups.flatMap(g => g.options.flatMap(o => o.subs)).filter(isVoc)); };
  function subLi(n) {
    const c = CAT[C.norm(n)] || { n, k: '' }, w = whereInSchool(n);
    const desc = c.d || (c.areas ? '배우는 내용: ' + c.areas.slice(0, 5).join(', ') + (c.areas.length > 5 ? ' 등' : '') : '');
    return `<li><span class="nm">${esc(c.n)}<span class="badge k">${esc(KL[c.k] || c.k)}</span>${isCsat(c.n) ? '<span class="badge csat">수능</span>' : ''}</span>
      <span class="at ${w.length ? 'yes' : ''}">${w.length ? '우리 학교 ' + esc(w.join(', ')) : '우리 학교 편성 없음'}</span>
      ${desc ? `<span class="ds">${esc(c.g ? c.g + ' / ' : '')}${esc(desc)}</span>` : `<span class="ds">${esc(c.g || '')}</span>`}</li>`;
  }
  function finderHtml() {
    const f = S.fd;
    const groups = [...new Set(DATA.catalog.filter(c => !f.area || c.a === f.area).map(c => c.g))];
    const kinds = f.area === '전문' ? ['전문공통', '전공일반', '전공실무'] : f.area === '보통' ? ['공통', '일반', '진로', '융합'] : ['공통', '일반', '진로', '융합', '전문공통', '전공일반', '전공실무'];
    return `<div class="sheet">
      <input class="inp" id="fq" data-in="fq" placeholder="과목 이름이나 내용으로 검색 (예: 미적분, 용접, 영상)" value="${esc(f.q)}" autocomplete="off" aria-label="과목 검색">
      <div class="filters" role="group" aria-label="교과 영역">${['', '보통', '전문'].map(a => `<button class="chip ${f.area === a ? 'on' : ''}" data-act="fd" data-k="area" data-v="${a}">${a ? a + '교과' : '전체'}</button>`).join('')}</div>
      <div class="filters" role="group" aria-label="선택 구분">${kinds.map(k => `<button class="chip ${f.k === k ? 'on' : ''}" data-act="fd" data-k="k" data-v="${f.k === k ? '' : k}">${KL[k]}</button>`).join('')}</div>
      <div class="filters" role="group" aria-label="교과군">${groups.map(g => `<button class="chip ${f.g === g ? 'on' : ''}" data-act="fd" data-k="g" data-v="${esc(f.g === g ? '' : g)}">${esc(g)}</button>`).join('')}</div>
      <button class="toggle ${f.mine ? 'on' : ''}" data-act="fdmine" aria-pressed="${f.mine}"><span class="sw" aria-hidden="true"></span>우리 학교 편성표에 있는 과목만</button>
      <div id="flist">${finderList()}</div></div>`;
  }
  function finderList() {
    const f = S.fd, q = C.norm(f.q).toLowerCase();
    let list = DATA.catalog.filter(c => (!f.area || c.a === f.area) && (!f.g || c.g === f.g) && (!f.k || c.k === f.k));
    if (q) list = list.filter(c => C.norm(c.n).toLowerCase().includes(q) || C.norm(c.d || '').includes(q) || (c.areas || []).some(a => C.norm(a).includes(q)));
    if (f.mine) list = list.filter(c => whereInSchool(c.n).length);
    const lim = 30 + f.more * 30;
    if (!list.length) return `<p class="small" style="margin-top:12px">찾는 과목이 없어요. ${f.mine ? '‘우리 학교 편성표에 있는 과목만’을 끄면 전체에서 찾아요.' : '검색어나 필터를 바꿔 보세요.'}</p>`;
    return `<p class="small" style="margin-top:10px">${list.length}개</p><ul class="sublist">${list.slice(0, lim).map(c => subLi(c.n)).join('')}</ul>
      ${list.length > lim ? `<button class="btn ghost sm" data-act="fdmore">더 보기 (${list.length - lim}개 남음)</button>` : ''}`;
  }

  /* ========== Step 4-A 일반고 설계 ========== */
  function genSemDesig(k) { return dept().subs.filter(s => s.cr[k] > 0); }
  function allSchoolNames() {
    const d = dept(); return [...new Set(d.subs.map(s => s.n).concat(d.groups.flatMap(g => g.options.map(o => o.label))))];
  }
  function slotStatus(k) {
    const desig = genSemDesig(k), set = new Set(desig.map(s => C.norm(s.n))), used = new Set();
    const vals = S.gen.typed[k] || [];
    return desig.map((_, i) => {
      const v = C.norm(vals[i] || '');
      if (!v) return { st: 'empty', msg: '' };
      if (!set.has(v)) {
        const w = whereInSchool(vals[i]);
        return { st: 'no', msg: w.length ? `이 과목은 ${w.join(', ')}이에요.` : '이 학기 지정 과목이 아니에요.' };
      }
      if (used.has(v)) return { st: 'no', msg: '이미 적은 과목이에요.' };
      used.add(v); return { st: 'ok', msg: '' };
    });
  }
  function takenNames(exceptGid, exceptLabel) { // 지정 과목 + 다른 그룹에서 고른 과목
    const d = dept(), t = new Set(d.subs.map(s => C.norm(s.n)));
    d.groups.forEach(g => (S.gen.picks[g.id] || []).forEach(l => { if (!(g.id === exceptGid && l === exceptLabel)) t.add(C.norm(l)); }));
    return t;
  }
  function semDone(k) {
    const d = dept();
    if (k < 2 && slotStatus(k).some(x => x.st !== 'ok')) return false;
    return d.groups.filter(g => g.sem === k).every(g => (S.gen.picks[g.id] || []).length === g.pick);
  }
  function semCredit(k) {
    const d = dept();
    const have = d.subs.reduce((a, s) => a + s.cr[k], 0) + chosenSubs().reduce((a, s) => a + s.cr[k], 0);
    const need = d.subs.reduce((a, s) => a + s.cr[k], 0) + d.groups.filter(g => g.sem === k).reduce((a, g) => a + g.pick * g.options[0].subs[0].cr[k], 0);
    return [have, need];
  }
  function keyCandidates() { return [...new Set(chosenSubs().filter(s => s.cr.slice(2).some(v => v > 0)).map(s => s.n))]; }
  function sanitizeKeys() { const c = new Set(keyCandidates()); S.gen.keys = S.gen.keys.filter(x => c.has(x.n)); }
  function genCheck() {
    for (let k = 0; k < 6; k++) {
      if (k < 2 && slotStatus(k).some(x => x.st !== 'ok')) return `${SEMS[k]} 학기: 지정 과목 칸을 모두 맞게 채우세요.`;
      const g = dept().groups.find(g => g.sem === k && (S.gen.picks[g.id] || []).length !== g.pick);
      if (g) return `${SEMS[k]} 학기: ${g.label}에서 ${g.pick}개를 고르세요.`;
    }
    sanitizeKeys();
    if (S.gen.keys.length < 2) return '핵심 과목 2개를 고르고 이유를 쓰세요.';
    for (const x of S.gen.keys) { const m = C.validateText(x.reason, C.MIN.reason); if (m) return `‘${x.n}’ 이유: ${m}`; }
    return '';
  }
  function r4gen() {
    const d = dept(), k = S.sem;
    let h = `<h1>나의 고등학교 교육과정 설계</h1><p class="lead">종이 편성표를 보며 학기마다 과목을 채우세요. 학기 칸을 눌러 이동해요.</p>
      <div class="semtabs" role="tablist">${SEMS.map((s, i) => `<button role="tab" class="${i === k ? 'cur' : ''} ${semDone(i) ? 'fin' : ''}" data-act="sem" data-v="${i}" aria-selected="${i === k}">${s}<span class="st">${semDone(i) ? '완료' : '채우는 중'}</span></button>`).join('')}</div>`;
    const [have, need] = semCredit(k);
    h += `<div class="sheet" id="sempanel"><h2>${SEMS[k]} 학기</h2>
      <div class="credit"><span>교과 ${have} / ${need}학점</span><span class="bar"><i style="width:${Math.min(100, have / need * 100)}%"></i></span></div>`;
    const desig = genSemDesig(k);
    if (k < 2) {
      const st = slotStatus(k), vals = S.gen.typed[k] || [];
      h += `<h3 style="margin-top:14px">학교 지정 과목 ${desig.length}개 — 편성표를 보고 직접 적어 보세요</h3>
        <p class="small">두 글자쯤 치면 과목 이름이 나와요. 순서는 상관없어요.</p>
        <div class="slots">${desig.map((_, i) => `<div class="slot"><input class="inp ${st[i].st === 'ok' ? 'good' : st[i].st === 'no' ? 'bad' : ''}" data-slot="${k}:${i}" value="${esc(vals[i] || '')}" autocomplete="off" aria-label="${SEMS[k]} 지정 과목 ${i + 1}번 칸" aria-autocomplete="list">
          <span class="mk ${st[i].st}" aria-hidden="true">${st[i].st === 'ok' ? '✓' : st[i].st === 'no' ? '✕' : ''}</span><div class="msg" role="status">${esc(st[i].msg)}</div><ul class="sugg" hidden role="listbox"></ul></div>`).join('')}</div>`;
    } else {
      h += `<h3 style="margin-top:14px">학교 지정 과목</h3><div class="list" style="margin-top:6px">${desig.length ? desig.map(s => `<button class="chip fixed" data-act="subj" data-v="${esc(s.n)}">${esc(s.n)}<small>${s.cr[k]}학점</small>${isCsat(s.n) ? '<span class="badge csat">수능</span>' : ''}</button>`).join('') : '<span class="small">이 학기는 지정 과목이 없어요.</span>'}</div>`;
    }
    const gs = d.groups.filter(g => g.sem === k);
    gs.forEach(g => {
      const picks = S.gen.picks[g.id] || [], full = picks.length === g.pick;
      h += `<div class="grp ${full ? 'full' : ''}"><div class="gh"><h3>${esc(g.label)} — ${g.pick}개 고르기 <span class="small">(과목당 ${g.options[0].subs[0].cr[k]}학점)</span></h3><span class="cnt">${picks.length}/${g.pick}${full ? ' ✓' : ''}</span></div><div class="list">`;
      g.options.forEach(o => {
        const on = picks.includes(o.label);
        const dup = !on && takenNames(g.id, o.label).has(C.norm(o.label));
        const dis = !on && (dup || picks.length >= g.pick);
        h += `<button class="chip ${on ? 'on' : ''}" data-act="pick" data-g="${g.id}" data-v="${esc(o.label)}" ${dis ? 'disabled' : ''} aria-pressed="${on}" title="${dup ? '이미 고른 과목' : ''}">${esc(o.label)}<small>${esc(KL[o.subs[0].k] || '')}</small>${isCsat(o.label) ? '<span class="badge csat">수능</span>' : ''}${dup ? '<small>이미 고름</small>' : ''}</button>`;
      });
      h += `</div></div>`;
    });
    h += `</div>`;
    // 수능 체크
    h += `<div class="sheet"><h2>2028 수능 출제 과목 확인</h2><table class="csat-tbl" style="margin-top:6px"><tbody>${DATA.csat.map(n => {
      const ds = d.subs.find(s => C.norm(s.n) === C.norm(n));
      const ch = chosenSubs().find(s => C.norm(s.n) === C.norm(n));
      const av = d.groups.find(g => g.options.some(o => C.norm(o.label) === C.norm(n)));
      let t;
      if (ds) t = `<span class="st-ok">학교 지정 (${semsOf(ds).join(', ')})</span>`;
      else if (ch) t = `<span class="st-ok">내가 고름 (${semsOf(ch).join(', ')})</span>`;
      else if (av) t = `<span class="st-mid">고를 수 있음 (${SEMS[av.sem]} ${esc(av.label)})</span>`;
      else t = `<span class="st-no">편성표에 없음</span>`;
      return `<tr><td>${esc(n)}</td><td>${t}</td></tr>`;
    }).join('')}</tbody></table><p class="small" style="margin-top:6px">1학년 공통과목인 통합사회·통합과학과 한국사도 수능 범위예요.</p></div>`;
    // 핵심 과목
    sanitizeKeys();
    const cand = keyCandidates();
    h += `<div class="sheet"><h2>핵심 과목 2개와 선택 이유</h2><p class="small">2~3학년에 내가 고른 선택과목 중 진로에 가장 중요한 2개를 누르세요.</p>
      <div class="list" style="margin-top:8px">${cand.length ? cand.map(n => { const on = S.gen.keys.some(x => x.n === n); return `<button class="chip star ${on ? 'on' : ''}" data-act="key" data-v="${esc(n)}" ${!on && S.gen.keys.length >= 2 ? 'disabled' : ''} aria-pressed="${on}">${on ? '★ ' : ''}${esc(n)}</button>`; }).join('') : '<span class="small">먼저 2~3학년 선택 그룹에서 과목을 고르세요.</span>'}</div>
      ${S.gen.keys.map((x, i) => `<div class="keybox"><label for="kr${i}"><b>★ ${esc(x.n)}</b>을(를) 고른 이유</label>
        <textarea id="kr${i}" class="inp" data-in="key" data-i="${i}" data-chk="reason" maxlength="120" placeholder="예: 간호학과에 가려면 사람 몸의 원리를 알아야 해서">${esc(x.reason)}</textarea><div class="err" id="err-kr${i}"></div></div>`).join('')}</div>`;
    return h;
  }

  /* 지정 과목 칸 입력(자동완성) */
  function slotEl(k, i) { return app.querySelector(`[data-slot="${k}:${i}"]`); }
  function refreshSlots(k) {
    const st = slotStatus(k);
    st.forEach((x, i) => {
      const inp = slotEl(k, i); if (!inp) return; const w = inp.parentElement;
      inp.classList.toggle('good', x.st === 'ok'); inp.classList.toggle('bad', x.st === 'no');
      const mk = w.querySelector('.mk'); mk.className = 'mk ' + x.st; mk.textContent = x.st === 'ok' ? '✓' : x.st === 'no' ? '✕' : '';
      w.querySelector('.msg').textContent = x.msg;
    });
    const tab = app.querySelectorAll('.semtabs button')[k];
    if (tab) { const dn = semDone(k); tab.classList.toggle('fin', dn); tab.querySelector('.st').textContent = dn ? '완료' : '채우는 중'; }
    refreshNav();
  }
  function showSugg(inp) {
    const ul = inp.parentElement.querySelector('.sugg'), q = C.norm(inp.value);
    if (!q) { ul.hidden = true; return; }
    const list = allSchoolNames().filter(n => C.norm(n).includes(q) && C.norm(n) !== q).slice(0, 6);
    if (!list.length) { ul.hidden = true; return; }
    ul.innerHTML = list.map((n, j) => `<li role="option" data-sg="${esc(n)}" aria-selected="${j === 0}">${esc(n)}</li>`).join('');
    ul.hidden = false;
  }
  function setSlot(inp, v) {
    const [k, i] = inp.dataset.slot.split(':').map(Number);
    S.gen.typed[k] = S.gen.typed[k] || []; S.gen.typed[k][i] = v; save();
  }
  app.addEventListener('input', e => {
    const t = e.target;
    if (t.dataset.slot) { setSlot(t, t.value); showSugg(t); return; }
    if (!t.dataset.in) return;
    const v = t.value;
    switch (t.dataset.in) {
      case 'sid': S.sid = v.replace(/\D/g, '').slice(0, 4); if (t.value !== S.sid) t.value = S.sid; break;
      case 'name': S.name = v.trim(); break;
      case 'career': S.career = v; break;
      case 'question': S.question = v; break;
      case 'key': S.gen.keys[+t.dataset.i].reason = v; break;
      case 'memo': S.voc.memo[t.dataset.i] = v; break;
      case 'fq': S.fd.q = v; S.fd.more = 0; $('#flist').innerHTML = finderList(); break;
    }
    save(); refreshNav();
    if (t.classList.contains('bad') && t.dataset.chk) checkField(t, true);
  });
  app.addEventListener('keydown', e => {
    const t = e.target; if (!t.dataset.slot) return;
    const ul = t.parentElement.querySelector('.sugg'); if (ul.hidden) return;
    const items = [...ul.querySelectorAll('li')]; let i = items.findIndex(li => li.getAttribute('aria-selected') === 'true');
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); i = (i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length; items.forEach((li, j) => li.setAttribute('aria-selected', j === i)); }
    else if (e.key === 'Enter') { e.preventDefault(); if (items[i]) { t.value = items[i].dataset.sg; setSlot(t, t.value); ul.hidden = true; refreshSlots(+t.dataset.slot.split(':')[0]); } }
    else if (e.key === 'Escape') ul.hidden = true;
  });
  app.addEventListener('mousedown', e => {
    const li = e.target.closest('[data-sg]'); if (!li) return;
    e.preventDefault();
    const inp = li.closest('.slot').querySelector('input'); inp.value = li.dataset.sg; setSlot(inp, inp.value);
    li.parentElement.hidden = true; refreshSlots(+inp.dataset.slot.split(':')[0]);
  });
  app.addEventListener('focusout', e => {
    const t = e.target;
    if (t.dataset.slot) { const ul = t.parentElement.querySelector('.sugg'); setTimeout(() => { ul.hidden = true; }, 120); refreshSlots(+t.dataset.slot.split(':')[0]); return; }
    if (t.dataset.chk) checkField(t);
  });
  function checkField(t, quiet) {
    const m = C.validateText(t.value, C.MIN[t.dataset.chk]);
    const er = document.getElementById('err-' + t.id);
    if (quiet && !m) { t.classList.remove('bad'); if (er) er.textContent = ''; return; }
    if (quiet) return;
    t.classList.toggle('bad', !!m); t.classList.toggle('good', !m);
    if (er) er.textContent = m;
  }

  /* ========== Step 4-B 특성화고 설계 ========== */
  function vocGradeSubs(g) {
    return [...new Map(planSubs().filter(s => isVoc(s) && s.cr[2 * g - 2] + s.cr[2 * g - 1] > 0).map(s => [s.n, s])).values()];
  }
  function sanitizeRoad() { [1, 2, 3].forEach(g => { const ok = new Set(vocGradeSubs(g).map(s => s.n)); S.voc.road[g] = (S.voc.road[g] || []).filter(n => ok.has(n)); }); }
  function vocCheck() {
    const d = dept();
    const g0 = d.groups.find(g => S.voc.grp[g.id] == null);
    if (g0) return `‘${g0.label}’에서 하나를 고르세요.`;
    sanitizeRoad();
    for (const g of [1, 2, 3]) {
      const n = vocGradeSubs(g).length, need = Math.min(2, n), k = S.voc.road[g].length;
      if (k < need) return `${g}학년 핵심 전문교과를 ${need}개 이상 고르세요. (${k}개 고름)`;
      const m = C.validateText(S.voc.memo[g], C.MIN.memo); if (m) return `${g}학년 자격증·직무 메모: ${m}`;
    }
    return '';
  }
  function r4voc() {
    const d = dept();
    let h = `<h1>나의 전공 로드맵 설계</h1><p class="lead">${esc(d.name)}의 편성표를 보며 선택군을 고르고, 학년마다 핵심 전문교과를 골라요.</p>`;
    if (d.groups.length) {
      h += `<div class="sheet"><h2>선택군 고르기</h2>`;
      d.groups.forEach(g => {
        const cur = S.voc.grp[g.id];
        h += `<h3 style="margin-top:14px">${esc(g.label)}</h3>${g.outside ? '<p class="small">졸업학점 밖에서 더 듣는 과목이에요. 듣지 않아도 돼요.</p>' : ''}<div class="optgrid">`;
        g.options.forEach((o, i) => {
          h += `<button class="opt ${cur === i ? 'on' : ''}" data-act="vgrp" data-g="${g.id}" data-v="${i}" aria-pressed="${cur === i}"><b>${esc(o.label)}</b>${o.subs.map(s => `<span>${esc(s.n)} — ${esc(crText(s))}</span>`).join('<br>')}</button>`;
        });
        if (g.outside) h += `<button class="opt ${cur === -1 ? 'on' : ''}" data-act="vgrp" data-g="${g.id}" data-v="-1" aria-pressed="${cur === -1}"><b>선택 안 함</b></button>`;
        h += `</div>`;
      });
      h += `</div>`;
    }
    sanitizeRoad();
    [1, 2, 3].forEach(g => {
      const subs = vocGradeSubs(g), picks = S.voc.road[g], need = Math.min(2, subs.length);
      h += `<div class="road"><div class="gh row" style="justify-content:space-between"><h2>${g}학년 핵심 전문교과</h2><span class="cnt ${picks.length >= need ? 'st-ok' : ''}">${picks.length}개 고름 (${need}~3개)</span></div>
        <div class="list">${subs.length ? subs.map(s => { const on = picks.includes(s.n); return `<span><button class="chip ${on ? 'on' : ''}" data-act="road" data-g="${g}" data-v="${esc(s.n)}" ${!on && picks.length >= 3 ? 'disabled' : ''} aria-pressed="${on}">${esc(s.n)}<small>${s.cr[2 * g - 2] + s.cr[2 * g - 1]}학점</small></button><button class="info" data-act="subj" data-v="${esc(s.n)}" aria-label="${esc(s.n)} 배우는 내용 보기">내용</button></span>`; }).join('') : '<span class="small">이 학년에는 전문교과가 없어요.</span>'}</div>
        <label for="memo${g}" style="font-weight:700;display:block;margin-top:8px">이 과목들로 준비할 자격증이나 하고 싶은 일</label>
        <input id="memo${g}" class="inp" data-in="memo" data-i="${g}" data-chk="memo" maxlength="60" autocomplete="off" placeholder="예: ${g === 1 ? '컴퓨터활용능력 자격증 따기' : g === 2 ? '기능사 자격증 취득' : '관련 회사 취업 또는 전문대 진학'}" value="${esc(S.voc.memo[g])}">
        <div class="err" id="err-memo${g}"></div></div>`;
    });
    return h;
  }
  function r4() { return isGen() ? r4gen() : r4voc(); }

  /* ========== Step 5 점검·제출 ========== */
  const QS = {
    일반고: ['진로와 이어지도록 기본(일반 선택) → 심화(진로 선택) 순서로 골랐나요?', '선택 그룹마다 정해진 개수를 맞췄고, 같은 과목을 두 번 고르지 않았나요?', '수능 과목을 확인했고, 한 학기에 어려운 과목이 몰리지 않았나요?', '신청자가 적어 열리지 않으면 공동교육과정·온라인학교로 들을 방법을 생각했나요?'],
    특성화고: ['1학년부터 3학년까지 전문교과가 어떤 순서로 이어지는지 이해했나요?', '이 학과 공부가 내 적성·흥미와 맞나요?', '연계 자격증과 희망 직무를 찾아봤나요?', '다른 학과 과목이나 소수 선택 과목(타학과 융합, 부전공 등)도 확인했나요?']
  };
  function summaryHtml() {
    const d = dept();
    if (isGen()) {
      const ch = chosenSubs();
      return `<dl>${SEMS.map((s, k) => { const l = ch.filter(x => x.cr[k] > 0).map(x => x.n); return `<dt>${s}</dt><dd>${l.length ? esc(l.join(', ')) : '<span class="small">선택과목 없음 (지정 과목만)</span>'}</dd>`; }).join('')}
        <dt>수능</dt><dd>${DATA.csat.filter(n => planSubs().some(s => C.norm(s.n) === C.norm(n))).length} / ${DATA.csat.length}과목 포함</dd>
        <dt>핵심</dt><dd>${S.gen.keys.map(x => `★ ${esc(x.n)}: ${esc(x.reason)}`).join('<br>')}</dd></dl>`;
    }
    return `<dl>${d.groups.map(g => { const i = S.voc.grp[g.id]; return `<dt>선택군</dt><dd>${esc(g.label)}: ${i == null ? '-' : i < 0 ? '선택 안 함' : esc(g.options[i].label)}</dd>`; }).join('')}
      ${[1, 2, 3].map(g => `<dt>${g}학년</dt><dd>${esc(S.voc.road[g].join(', '))}<br><span class="small">→ ${esc(S.voc.memo[g])}</span></dd>`).join('')}</dl>`;
  }
  function r5() {
    const qs = QS[S.track];
    return `<h1>점검하고 제출하기</h1><p class="lead">짝과 화면을 바꿔 서로의 설계를 보며 O/X를 함께 확인하세요.</p>
    <div class="sheet summary"><h2 style="margin-bottom:8px">${esc(S.name)}의 설계</h2><p class="small">희망 진로: ${esc(S.career)}</p>${summaryHtml()}</div>
    <div class="sheet"><h2>검토 질문</h2>${qs.map((q, i) => `<div class="qitem"><div><b>${i + 1}.</b> ${esc(q)}</div>
      <div class="ox" role="group" aria-label="${i + 1}번 답"><button class="o ${S.ox[i] === 'O' ? 'on' : ''}" data-act="ox" data-i="${i}" data-v="O" aria-pressed="${S.ox[i] === 'O'}">O</button><button class="x ${S.ox[i] === 'X' ? 'on' : ''}" data-act="ox" data-i="${i}" data-v="X" aria-pressed="${S.ox[i] === 'X'}">X</button></div></div>`).join('')}
      <p class="small">X가 있다면 이전 단계로 돌아가 고쳐도 되고, 아래 상담 질문으로 남겨도 좋아요.</p></div>
    <div class="sheet"><label for="question"><h2>진학 상담 때 선생님께 꼭 물어보고 싶은 질문 1가지</h2></label>
      <textarea id="question" class="inp" style="margin-top:10px" data-in="question" data-chk="question" maxlength="200" placeholder="예: 덕암고에서 기하를 신청한 학생이 적으면 어떻게 들을 수 있나요?">${esc(S.question)}</textarea>
      <div class="err" id="err-question"></div></div>`;
  }
  function confirmSubmit() {
    const v = stepCheck(5); if (v) return;
    openModal(`<div class="box" role="dialog" aria-labelledby="cft"><h2 id="cft">제출할까요?</h2><p>제출하면 선생님께 답이 전송되고, 가상 주간 시간표를 볼 수 있어요.</p>
      <div class="acts"><button class="btn ghost" data-m="close">더 고칠래요</button><button class="btn" data-m="submit">제출하기</button></div></div>`);
  }
  function buildPayload() {
    const sc = school(), d = dept(), all = planSubs();
    const sems = {}; SEMS.forEach((s, k) => { sems[s] = all.filter(x => x.cr[k] > 0).map(x => `${x.n}(${x.cr[k]})`).join(', '); });
    let choices, plan;
    if (isGen()) {
      choices = d.groups.map(g => `${SEMS[g.sem]} ${g.label}: ${(S.gen.picks[g.id] || []).join(', ')}`).join(' / ');
      plan = S.gen.keys.map(x => `${x.n}: ${x.reason}`).join(' / ');
    } else {
      choices = d.groups.map(g => { const i = S.voc.grp[g.id]; return `${g.label}: ${i == null ? '-' : i < 0 ? '선택 안 함' : g.options[i].label}`; }).join(' / ');
      plan = [1, 2, 3].map(g => `${g}학년 ${S.voc.road[g].join(', ')} → ${S.voc.memo[g]}`).join(' / ');
    }
    const raw = { track: S.track, school: sc.name, dept: d.name, career: S.career, gen: isGen() ? { typed: S.gen.typed, picks: S.gen.picks, keys: S.gen.keys } : null, voc: isGen() ? null : S.voc, ox: S.ox, question: S.question };
    return { sid: S.sid, name: S.name, track: S.track, school: sc.name, dept: isGen() ? '' : d.name, career: S.career.trim(), sems, choices, plan, ox: S.ox, question: S.question.trim(), leaves: S.leaves, ctx: buildCtx(), raw: JSON.stringify(raw) };
  }
  /* AI 피드백용 편성표 정보 (이름·학번 없음) */
  function buildCtx() {
    const d = dept(), all = planSubs(), L = [];
    const tot = SEMS.map((s, k) => `${s} ${all.reduce((a, x) => a + x.cr[k], 0)}`).join(', ');
    if (isGen()) {
      L.push('학교 지정 과목(학기: 과목 학점):');
      SEMS.forEach((s, k) => L.push(`  ${s}: ${d.subs.filter(x => x.cr[k]).map(x => `${x.n}[${KL[x.k] || x.k}] ${x.cr[k]}`).join(', ')}`));
      L.push('선택 그룹(학기, 고를 개수, 고른 과목 / 고르지 않은 과목):');
      d.groups.forEach(g => {
        const picks = S.gen.picks[g.id] || [], kd = l => { const o = g.options.find(o => o.label === l); return o ? `${l}[${KL[o.subs[0].k] || ''}]` : l; };
        L.push(`  ${SEMS[g.sem]} ${g.label} ${g.pick}개: 고름=${picks.map(kd).join(', ')} / 안 고름=${g.options.map(o => o.label).filter(l => !picks.includes(l)).map(kd).join(', ')}`);
      });
      L.push('2028 수능 과목 포함 여부: ' + DATA.csat.map(n => `${n} ${all.some(x => C.norm(x.n) === C.norm(n)) ? '포함' : '미포함'}`).join(', '));
      const closed = d.subs.concat(d.groups.flatMap(g => g.options.flatMap(o => o.subs))).filter(x => x.closed).map(x => x.n);
      if (closed.length) L.push('편성표에서 개설 여부가 확정되지 않은 과목: ' + [...new Set(closed)].join(', '));
    } else {
      L.push('학과가 기르는 인력: ' + d.jobs.join(', '));
      d.groups.forEach(g => { const i = S.voc.grp[g.id]; L.push(`선택군 ${g.label}${g.outside ? '(졸업학점 외)' : ''}: 고름=${i == null ? '-' : i < 0 ? '선택 안 함' : g.options[i].label} / 다른 선택지=${g.options.filter((o, j) => j !== i).map(o => o.label).join(', ')}`); });
      [1, 2, 3].forEach(g => L.push(`${g}학년 전문교과: ${vocGradeSubs(g).map(x => `${x.n} ${x.cr[2 * g - 2] + x.cr[2 * g - 1]}학점`).join(', ')} / 학생이 고른 핵심=${S.voc.road[g].join(', ')}`));
      const keys = [...new Set([1, 2, 3].flatMap(g => S.voc.road[g]))];
      keys.forEach(n => { const u = (d.ncs || {})[n] || (CAT[C.norm(n)] || {}).areas; if (u && u.length) L.push(`  ${n} 능력단위: ${u.slice(0, 6).join(', ')}`); });
      if (d.extra && d.extra.length) L.push('학교 밖·공동 교육과정 과목: ' + d.extra.map(x => x.n).join(', '));
      const [g0, v0] = vocRatio(); L.push(`보통교과 ${g0}학점 : 전문교과 ${v0}학점`);
    }
    L.push('학기별 교과 학점: ' + tot);
    return L.join('\n');
  }
  let submitting = false;
  async function doSubmit() {
    if (submitting) return; submitting = true;
    const box = modal.querySelector('.box'); if (box) box.innerHTML = '<h2>제출하는 중…</h2>';
    const r = await call('submit', buildPayload());
    submitting = false;
    if (r && r.ok) {
      S.submitted = true; monitoring = false; clearInterval(hbTimer); closeModal();
      S.step = 6; S.maxStep = 6; S.ttSem = isGen() ? 2 : 0; save(); render(); window.scrollTo(0, 0);
    } else {
      openModal(`<div class="box" role="alertdialog"><h2>제출하지 못했어요</h2><p>인터넷 연결을 확인하고 다시 눌러 주세요. 입력한 내용은 그대로 있어요.</p>${r && r.error ? `<p class="small">${esc(r.error)}</p>` : ''}
        <div class="acts"><button class="btn ghost" data-m="close">닫기</button><button class="btn" data-m="submit">다시 제출</button></div></div>`);
    }
  }

  /* ========== Step 6 AI 피드백 ========== */
  let FBS = null; // {status:'loading'|'pending'|'published'|'none'|'demo'|'neterr', text}
  async function loadFeedback() {
    FBS = { status: 'loading' }; paintFb();
    const r = await call('feedback', { sid: S.sid, name: S.name });
    FBS = !r ? { status: 'neterr' } : !r.ok ? { status: 'neterr' } : r;
    paintFb();
  }
  function paintFb() { const el = document.getElementById('fbbox'); if (el) el.innerHTML = fbHtml(); }
  function parseFb(text) {
    const out = { sum: '', secs: [], q: '', a: '' }; let cur = null;
    String(text || '').replace(/\r/g, '').split('\n').forEach(line => {
      const m = line.match(/^##\s*(.+)$/);
      if (m) { cur = { t: m[1].trim(), b: [] }; out.secs.push(cur); return; }
      if (cur) cur.b.push(line); else out.sum += (out.sum ? '\n' : '') + line;
    });
    out.secs.forEach(x => { x.b = x.b.join('\n').trim(); });
    const qa = out.secs.find(x => /상담/.test(x.t));
    if (qa) {
      out.secs = out.secs.filter(x => x !== qa);
      const mq = qa.b.match(/^Q\.\s*([\s\S]*?)(?:\n|$)/m), ma = qa.b.match(/^A\.\s*([\s\S]*)$/m);
      out.q = mq ? mq[1].trim() : ''; out.a = ma ? ma[1].trim() : qa.b;
    }
    out.sum = out.sum.trim();
    return out;
  }
  const para = t => esc(t).split(/\n+/).map(x => `<p>${x}</p>`).join('');
  function fbHtml() {
    const st = FBS ? FBS.status : 'loading';
    const btn = '<button class="btn ghost sm noprint" data-act="fbload">피드백 확인</button>';
    if (st === 'loading') return '<h2>AI 피드백</h2><p class="small">피드백을 확인하고 있어요…</p>';
    if (st === 'demo') return '<h2>AI 피드백</h2><p>체험 모드에서는 AI 피드백이 만들어지지 않아요.</p>';
    if (st === 'neterr') return `<h2>AI 피드백</h2><p>서버에 연결되지 않았어요. 인터넷 연결을 확인하고 다시 눌러 보세요.</p>${btn}`;
    if (st !== 'published') {
      const sg = FBS.stage;
      if (sg === 'hidden') return `<h2>AI 피드백</h2><p>선생님이 피드백을 다시 확인하고 있어요.</p><p class="small">잠시 뒤 새로고침하거나 아래 버튼을 눌러 보세요.</p>${btn}`;
      if (sg === 'busy') return `<h2>AI 피드백</h2><p><b>AI 서버가 붐벼서 조금 늦어지고 있어요.</b> 자동으로 다시 시도하고 있으니 기다려 주세요.</p><p class="small">몇 분 뒤 새로고침하거나 아래 버튼을 눌러 보세요.</p>${btn}`;
      if (sg === 'error') return `<h2>AI 피드백</h2><p>피드백을 만드는 중에 문제가 생겼어요. 선생님께 알려 주세요.</p>${btn}`;
      return `<h2>AI 피드백</h2><p><b>AI가 피드백을 만들고 있어요.</b> 보통 1~2분 걸려요.</p><p class="small">잠시 뒤 새로고침하거나 아래 버튼을 눌러 보세요.</p>${btn}`;
    }
    const f = parseFb(FBS.text);
    return `<h2>AI 피드백</h2><p class="small">AI가 만든 피드백이에요. 틀린 내용이 있을 수 있으니 진학 상담 때 선생님과 함께 확인해 보세요.</p>
      ${f.sum ? `<div class="fb-sum">${para(f.sum)}</div>` : ''}
      ${f.secs.map(x => `<section class="fb-sec"><h3>${esc(x.t)}</h3>${para(x.b)}</section>`).join('')}
      ${f.a ? `<section class="fb-qa"><h3>상담 질문 답변</h3>${f.q ? `<p class="q">${esc(f.q)}</p>` : ''}${para(f.a)}</section>` : ''}
      <div class="row noprint" style="margin-top:10px">${btn}</div>`;
  }

  /* ========== Step 6 완료 · 가상 시간표 ========== */
  function r6() {
    const d = dept(), k = S.ttSem;
    const items = planSubs().filter(s => s.cr[k] > 0).map(s => ({ n: s.n, h: s.cr[k], area: areaOf(s) }));
    const tt = C.makeTimetable(items, d.cheche[k]);
    const sum = items.reduce((a, b) => a + b.h, 0);
    return `<h1>제출했어요</h1>
    <div class="sheet fbcard" id="fbbox">${fbHtml()}</div>
    <h2 style="margin-top:24px">가상 주간 시간표</h2><p class="lead" style="margin-top:4px">내가 설계한 과목으로 만든 <b>가상 체험용</b> 시간표예요. 실제 시간표는 학교가 정해요.</p>
    <div class="sheet"><div class="semtabs noprint" role="tablist">${SEMS.map((s, i) => `<button role="tab" class="${i === k ? 'cur' : ''}" data-act="tt" data-v="${i}" aria-selected="${i === k}">${s}</button>`).join('')}</div>
      <h2 style="margin:6px 0 2px">${esc(school().name)} ${SEMS[k]} 학기</h2>
      <p class="small">교과 ${sum}시간 + 창체 ${d.cheche[k]}시간 = 주 ${sum + d.cheche[k]}시간, 공강 ${tt.free}시간</p>
      ${C.timetableHtml(tt)}
      <div class="row noprint" style="margin-top:12px"><button class="btn ghost sm" data-act="print">인쇄하기</button></div></div>
    <div class="sheet summary"><h2 style="margin-bottom:8px">내 설계</h2><p class="small">희망 진로: ${esc(S.career)}</p>${summaryHtml()}</div>
    <p class="small">상담 질문: ${esc(S.question)}</p>`;
  }

  /* ---------- 클릭 동작 ---------- */
  const ACT = {
    track: b => { S.track = b.dataset.v; S.schoolId = ''; S.deptId = ''; rerender(); },
    school: b => { S.schoolId = b.dataset.v; const sc = school(); S.deptId = sc.depts.length === 1 ? sc.depts[0].id : ''; rerender(); },
    dept: b => { S.deptId = b.dataset.v; rerender(); },
    flip: b => { const i = +b.dataset.i; S.flipped[i] = !S.flipped[i]; b.classList.toggle('on', S.flipped[i]); b.setAttribute('aria-pressed', S.flipped[i]); save(); refreshNav(); },
    check: b => { const i = +b.dataset.i; S.checks[i] = !S.checks[i]; rerender(); },
    cl: b => { S.cl = S.cl === b.dataset.v ? null : b.dataset.v; rerender(); },
    fd: b => { S.fd[b.dataset.k] = b.dataset.v; if (b.dataset.k === 'area') { S.fd.g = ''; S.fd.k = ''; } S.fd.more = 0; rerender(); },
    fdmine: () => { S.fd.mine = !S.fd.mine; S.fd.more = 0; rerender(); },
    fdmore: () => { S.fd.more++; save(); $('#flist').innerHTML = finderList(); },
    sem: b => { S.sem = +b.dataset.v; rerender(); },
    pick: b => {
      const g = b.dataset.g, v = b.dataset.v, a = S.gen.picks[g] = S.gen.picks[g] || [];
      const i = a.indexOf(v); if (i >= 0) a.splice(i, 1); else a.push(v); sanitizeKeys(); rerender();
    },
    key: b => { const v = b.dataset.v, i = S.gen.keys.findIndex(x => x.n === v); if (i >= 0) S.gen.keys.splice(i, 1); else if (S.gen.keys.length < 2) S.gen.keys.push({ n: v, reason: '' }); rerender(); },
    vgrp: b => { S.voc.grp[b.dataset.g] = +b.dataset.v; sanitizeRoad(); rerender(); },
    road: b => { const g = b.dataset.g, v = b.dataset.v, a = S.voc.road[g]; const i = a.indexOf(v); if (i >= 0) a.splice(i, 1); else if (a.length < 3) a.push(v); rerender(); },
    subj: b => subjectModal(b.dataset.v),
    ox: b => { S.ox[+b.dataset.i] = b.dataset.v; rerender(); },
    tt: b => { S.ttSem = +b.dataset.v; rerender(); },
    print: () => window.print(),
    fbload: () => loadFeedback(),
    redo: () => { S.step = 0; rerender(); window.scrollTo(0, 0); }
  };
  app.addEventListener('click', e => { const b = e.target.closest('[data-act]'); if (!b || b.disabled) return; ACT[b.dataset.act] && ACT[b.dataset.act](b, e); });
  function rerender() { const y = window.scrollY; save(); render(); window.scrollTo(0, y); }

  function render() {
    renderHeader();
    app.innerHTML = [r0, r1, r2, r3, r4, r5, r6][S.step]();
    renderNav();
    if (S.step === 6 && !FBS) loadFeedback();
  }

  /* ---------- 시작 ---------- */
  (function boot() {
    let cur = null; try { cur = localStorage.getItem('hscp_cur'); } catch (e) {}
    const prev = cur && loadSaved(cur);
    if (prev) {
      S = prev; render();
      if (S.step > 0 && !S.submitted) {
        if (S.locked) lockScreen();
        call('join', { sid: S.sid, name: S.name, track: S.track, school: school().name, dept: isGen() ? '' : dept().name }).then(r => {
          if (r && r.ok) { S.leaves = Math.max(S.leaves, r.leaves || 0); if (r.locked && !S.locked) lockScreen(); else if (!r.locked && S.locked) unlock(); save(); }
        });
        startMonitor();
      }
    } else render();
  })();

  // 테스트용 노출
  window.__app = { get S() { return S; }, render, stepCheck, chosenSubs, planSubs };
})();
