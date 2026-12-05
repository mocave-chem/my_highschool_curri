/* 학생 앱·교사 대시보드 공용 모듈: 입력 검사, 가상 시간표, 서버 통신 */
(function () {
  const C = {};
  C.SEMS = ['1-1', '1-2', '2-1', '2-2', '3-1', '3-2'];
  C.norm = s => String(s || '').replace(/\s+/g, '').replace(/[∙ᆞ]/g, '·');

  /* ---------- 입력 유효성 검사 ---------- */
  const EVASIVE = ['없음', '없어요', '없어용', '없습니다', '없다', '없어', '없슴', '없당', '모름', '모름요', '몰라', '몰라요', '몰루',
    '모르겠음', '모르겠어요', '모르겠다', '모르겠습니다', '모르겠는데', '그냥', '그냥요', '아무거나', '아무거나요', '아무거나요',
    '딱히', '별로', '글쎄', '글쎄요', '대충', '상관없음', '상관없어요', '노답', '패스', 'pass', 'none', 'no', 'idk',
    'ox', 'xo', 'o', 'x', 'ㅇ', '네', '예', '응', '넹', '아니요', '아니오', '아니', '무', '해당없음', '생각없음', '생각안남', '생각이안남', '기억안남', '물음표'];
  const EVASIVE_RE = new RegExp('^(' + EVASIVE.sort((a, b) => b.length - a.length).join('|') + ')+$', 'i');

  // 통과하면 '' , 아니면 학생에게 보여 줄 안내 문장
  C.validateText = function (v, min) {
    const t = String(v == null ? '' : v).trim();
    if (!t) return '빈칸이에요. 내용을 적어 주세요.';
    const syl = (t.match(/[가-힣]/g) || []).length;
    const lat = (t.match(/[a-zA-Z]/g) || []).length;
    const jamo = (t.match(/[ㄱ-ㅎㅏ-ㅣ]/g) || []).length;
    const dig = (t.match(/[0-9]/g) || []).length;
    if (!syl && !lat && !jamo) return '기호나 숫자만으로는 답할 수 없어요. 낱말로 적어 주세요.';
    const ns = t.replace(/\s+/g, '');
    if (ns.length >= 2 && (new Set(ns).size === 1 || /^(.{1,3})\1{2,}$/.test(ns))) return '같은 글자만 반복했어요. 내 생각을 문장으로 적어 주세요.';
    if (!syl && jamo && !lat) return '자음·모음만으로는 답할 수 없어요. 완성된 낱말로 적어 주세요.';
    if (!syl && lat < 3 && !/^[A-Z]{2}$/.test(ns)) return '기호나 숫자만으로는 답할 수 없어요. 낱말로 적어 주세요.';
    const letters = t.replace(/[^가-힣a-zA-Z]/g, '');
    if (EVASIVE_RE.test(letters)) return '‘없음·모름·그냥’ 같은 답 대신 내 생각을 적어 주세요.';
    const n = syl + lat + dig;
    if (n < min) return `조금 더 자세히 적어 주세요. (${min}자 이상, 지금 ${n}자)`;
    return '';
  };
  C.MIN = { career: 2, reason: 8, memo: 6, question: 10 };

  /* ---------- 가상 주간 시간표 ---------- */
  // items: [{n, h, area}] h=주당 시간(학점), cheche: 창체 시간
  C.makeTimetable = function (items, cheche) {
    const D = 5, P = 7;
    const grid = Array.from({ length: D }, () => Array(P).fill(null));
    const chSlots = [[2, 5], [2, 6], [4, 6], [0, 6], [1, 6]];
    for (let i = 0; i < (cheche || 0) && i < chSlots.length; i++) grid[chSlots[i][0]][chSlots[i][1]] = { n: '창체', area: 'cc' };
    const list = items.filter(x => x.h > 0).slice().sort((a, b) => b.h - a.h);
    const overflow = [];
    const freeIn = d => grid[d].filter(c => !c).length;
    function runAt(d, len) { // 가장 이른 연속 빈 칸 시작 교시
      for (let p = 0; p + len <= P; p++) { let ok = true; for (let q = p; q < p + len; q++) if (grid[d][q]) { ok = false; break; } if (ok) return p; }
      return -1;
    }
    list.forEach(it => {
      let chunks;
      const practice = it.area === 'voc' && it.h >= 4;
      const nb = practice ? Math.min(D, Math.ceil(it.h / 2)) : Math.min(D, it.h);
      chunks = Array(nb).fill(Math.floor(it.h / nb));
      for (let i = 0; i < it.h % nb; i++) chunks[i]++;
      chunks.sort((a, b) => b - a);
      const used = new Set();
      chunks.forEach(len => {
        let days = [...Array(D).keys()].sort((a, b) => (used.has(a) - used.has(b)) || (freeIn(b) - freeIn(a)) || a - b);
        let placed = false;
        for (const d of days) { const p = runAt(d, len); if (p >= 0) { for (let q = p; q < p + len; q++) grid[d][q] = { n: it.n, area: it.area }; used.add(d); placed = true; break; } }
        if (!placed) { // 연속 칸이 없으면 1시간씩 나눠 넣기
          for (let k = 0; k < len; k++) {
            days = [...Array(D).keys()].sort((a, b) => (used.has(a) - used.has(b)) || (freeIn(b) - freeIn(a)) || a - b);
            const d = days.find(d => freeIn(d) > 0);
            if (d == null) { overflow.push(it.n); continue; }
            const p = grid[d].findIndex(c => !c); grid[d][p] = { n: it.n, area: it.area }; used.add(d);
          }
        }
      });
    });
    let free = 0; grid.forEach(r => r.forEach((c, i) => { if (!c) { r[i] = { n: '공강', area: 'free' }; free++; } }));
    return { grid, free, overflow };
  };

  /* ---------- 서버 통신 ---------- */
  C.apiUrl = () => (window.APP_CONFIG && window.APP_CONFIG.API_URL || '').trim();
  C.isDemo = () => !C.apiUrl();
  C.api = async function (action, payload) {
    const body = Object.assign({ action }, payload || {});
    if (C.isDemo()) return C.demo(body);
    const ctrl = new AbortController(); const tm = setTimeout(() => ctrl.abort(), 15000);
    try {
      const r = await fetch(C.apiUrl(), { method: 'POST', body: JSON.stringify(body), signal: ctrl.signal }); // text/plain → 사전 요청 없이 전송
      return await r.json();
    } finally { clearTimeout(tm); }
  };

  /* 체험 모드: Apps Script와 같은 규칙을 이 브라우저 저장소로 흉내 냄 */
  const DK = 'hscp_demo_db';
  const db = () => { try { return JSON.parse(localStorage.getItem(DK)) || { st: {}, ev: [], sub: {} }; } catch (e) { return { st: {}, ev: [], sub: {} }; } };
  const saveDb = d => { try { localStorage.setItem(DK, JSON.stringify(d)); } catch (e) {} };
  C.DEMO_PW = '1234';
  C.demo = async function (p) {
    const d = db(), now = new Date().toISOString(), s = d.st[p.sid];
    const ok = x => (saveDb(d), Object.assign({ ok: true }, x || {}));
    switch (p.action) {
      case 'join':
        d.st[p.sid] = Object.assign(s || { leaves: 0, locked: false, submitted: false, first: now, step: 0, lastLeave: '' }, { sid: p.sid, name: p.name, track: p.track, school: p.school, dept: p.dept, last: now });
        return ok({ leaves: d.st[p.sid].leaves, locked: d.st[p.sid].locked, submitted: d.st[p.sid].submitted });
      case 'ping': if (s) { s.step = p.step; s.last = now; } return ok();
      case 'leave':
        if (!s) return { ok: false };
        s.leaves++; s.lastLeave = now; s.last = now; if (s.leaves >= 2) s.locked = true;
        d.ev.push({ t: now, sid: s.sid, name: s.name, kind: p.kind, n: s.leaves, act: s.leaves >= 2 ? '잠금' : '경고' });
        return ok({ leaves: s.leaves, locked: s.locked });
      case 'status': return ok({ leaves: s ? s.leaves : 0, locked: s ? s.locked : false });
      case 'unlock': case 'unlockByCode':
        if ((p.pw || p.code) !== C.DEMO_PW) return { ok: false, error: '비밀번호가 맞지 않아요.' };
        if (s) { s.locked = false; d.ev.push({ t: now, sid: s.sid, name: s.name, kind: '-', n: s.leaves, act: '해제' }); }
        return ok();
      case 'submit':
        if (s) { s.submitted = true; s.step = 6; s.last = now; }
        d.sub[p.sid] = Object.assign({ t: now }, p);
        d.fb = d.fb || {};
        d.fb[p.sid] = { status: '공개', text: '(체험 모드 예시: 실제로는 AI가 학생의 답을 읽고 작성해요.)\n\n## 편성표 조건\n체험 모드에서는 이 자리에 AI 피드백이 들어가요. 선생님은 교사 화면에서 이 글을 고치거나 공개를 취소할 수 있어요.\n\n## 상담 질문 답변\nQ. ' + (p.question || '') + '\nA. 체험 모드에서는 AI 답변이 만들어지지 않아요. 진학 상담 때 선생님께 꼭 여쭤보세요.', memo: '', tries: 1 };
        return ok();
      case 'feedback': {
        const f = (d.fb || {})[p.sid];
        if (!s || s.name !== p.name || !f) return { ok: true, status: 'none' };
        return f.status === '공개' ? { ok: true, status: 'published', text: f.text } : { ok: true, status: 'pending', stage: f.status === '확인 필요' ? 'hidden' : 'making' };
      }
      case 'fbget': case 'fbsave': case 'fbpublish': case 'fbregen': {
        if (p.pw !== C.DEMO_PW) return { ok: false, error: '비밀번호가 맞지 않아요.' };
        const f = (d.fb || {})[p.sid];
        if (p.action === 'fbget') return { ok: true, fb: f || null };
        if (!f) return { ok: false, error: '피드백이 없어요.' };
        if (typeof p.text === 'string') f.text = p.text;
        if (p.action === 'fbpublish') f.status = p.on ? '공개' : '확인 필요';
        if (p.action === 'fbregen') f.status = '확인 필요';
        return ok();
      }
      case 'dash':
        if (p.pw !== C.DEMO_PW) return { ok: false, error: '비밀번호가 맞지 않아요.' };
        return { ok: true, now, students: Object.values(d.st).map(x => Object.assign({}, x, { fb: ((d.fb || {})[x.sid] || {}).status || '' })), events: d.ev.slice(-40) };
      case 'detail':
        if (p.pw !== C.DEMO_PW) return { ok: false, error: '비밀번호가 맞지 않아요.' };
        return { ok: true, data: d.sub[p.sid] || null };
    }
    return { ok: false, error: 'unknown action' };
  };

  C.esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  C.fmtTime = iso => { if (!iso) return ''; const d = new Date(iso); if (isNaN(d)) return String(iso); return d.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }); };

  /* 시간표 HTML (학생 완료 화면·교사 상세 공용) */
  C.timetableHtml = function (tt) {
    const days = ['월', '화', '수', '목', '금'];
    let h = '<table class="tt"><thead><tr><th></th>' + days.map(d => `<th>${d}</th>`).join('') + '</tr></thead><tbody>';
    for (let p = 0; p < 7; p++) {
      h += `<tr><th>${p + 1}</th>`;
      for (let d = 0; d < 5; d++) { const c = tt.grid[d][p]; h += `<td class="a-${c.area}">${C.esc(c.n)}</td>`; }
      h += '</tr>';
    }
    return h + '</tbody></table>';
  };
  window.CORE = C;
})();
