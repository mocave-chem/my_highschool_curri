/**
 * 고교학점제 편성표 실습 — 구글 시트 연동 Apps Script (AI 피드백 포함)
 * 1) 구글 시트를 새로 만들고 [확장 프로그램] → [Apps Script]에 이 코드를 통째로 붙여 넣습니다.
 * 2) 아래 TEACHER_PASSWORD를 꼭 바꾸세요. (교사 대시보드 로그인·학생 잠금 해제에 씁니다)
 * 3) 왼쪽 톱니바퀴 [프로젝트 설정] → [스크립트 속성 추가] → 속성: GEMINI_API_KEY, 값: AI Studio에서 받은 키
 * 4) 위쪽 함수 목록에서 testGemini 선택 → [실행] → 권한 승인 → 실행 로그에 '연결 성공'이 나오면 OK
 * 5) 함수 목록에서 setupTrigger 선택 → [실행] (1분마다 AI 피드백을 만드는 자동 실행을 켭니다. 한 번만 하면 됩니다)
 * 6) [배포] → [새 배포] → 유형 '웹 앱' → 실행 계정 '나', 액세스 권한 '모든 사용자' → 배포
 * 7) 받은 웹 앱 URL(…/exec)을 config.js 의 API_URL 에 붙여 넣습니다.
 * 시트(현황, 이탈기록, 제출답안, 피드백)는 처음 요청이 올 때 자동으로 만들어집니다.
 */
const TEACHER_PASSWORD = '여기에_비밀번호를_바꾸세요';
const LOCK_AFTER = 2; // 이 횟수부터 잠금 (1회는 경고)

// AI 설정: 앞의 모델이 안 되면 다음 모델로 자동 전환합니다.
const GEMINI_MODELS = ['gemini-3.1-flash-lite', 'gemini-3.5-flash-lite', 'gemini-3.8-flash'];
const AI_PER_RUN = 8;        // 1분 실행마다 최대 처리 인원
const AI_GAP_MS = 4000;      // 요청 사이 간격 (무료 등급 분당 한도 보호)
const AI_MAX_TRY = 3;        // 형식 오류 등 '진짜 오류'일 때 재시도 횟수
const AI_RETRY = 3;          // 서버 혼잡(503 등)일 때 모델 하나당 시도 횟수 (1초·2초 간격으로 늘려 가며)
const AI_BUSY_LIMIT_MIN = 30; // 서버 혼잡이 이 시간(분) 넘게 이어지면 '오류'로 표시
const AI_RUN_BUDGET_MS = 4 * 60000; // 1분 실행 한 번에 쓸 최대 시간 (Apps Script 6분 제한 보호)
const AUTO_PUBLISH = true;   // true: AI가 만들면 바로 학생에게 공개 / false: 교사가 [공개]를 눌러야 보임

const SH = {
  st: ['현황', ['학번', '이름', '트랙', '학교', '학과', '단계', '이탈횟수', '마지막이탈', '잠금', '제출', '최초접속', '마지막응답']],
  ev: ['이탈기록', ['시각', '학번', '이름', '유형', '누적', '처리']],
  sub: ['제출답안', ['제출시각', '학번', '이름', '트랙', '학교', '학과', '희망진로', '1-1', '1-2', '2-1', '2-2', '3-1', '3-2', '선택군 선택', '핵심과목·로드맵', '검토1', '검토2', '검토3', '검토4', '상담질문', '이탈횟수', '원본(JSON)']],
  fb: ['피드백', ['학번', '이름', '트랙', '제출시각', '상태', '피드백', '생성시각', '공개시각', '시도', '메모(오류)', '혼잡시작']]
};
const COL = { sid: 1, name: 2, track: 3, school: 4, dept: 5, step: 6, leaves: 7, lastLeave: 8, locked: 9, submitted: 10, first: 11, last: 12 };
const FB = { sid: 1, name: 2, track: 3, t: 4, status: 5, text: 6, made: 7, pub: 8, tries: 9, memo: 10, busy: 11 };
const BUSY_MEMO = 'AI 서버 혼잡 — 자동으로 다시 시도하는 중';
const ST = { wait: '대기', run: '작성 중', done: '확인 필요', pub: '공개', err: '오류' };

function doGet() { return out({ ok: true, msg: '편성표 실습 서버가 동작 중입니다.' }); }

function doPost(e) {
  let p;
  try { p = JSON.parse(e.postData.contents); } catch (err) { return out({ ok: false, error: 'bad request' }); }
  const readOnly = ['status', 'dash', 'detail', 'feedback', 'fbget'].indexOf(p.action) >= 0;
  const lock = LockService.getScriptLock();
  if (!readOnly) { try { lock.waitLock(20000); } catch (err) { return out({ ok: false, error: '서버가 바빠요. 다시 시도해 주세요.' }); } }
  try { return out(handle(p)); }
  catch (err) { return out({ ok: false, error: String(err) }); }
  finally { if (!readOnly) lock.releaseLock(); }
}

function out(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

function sheet(key) {
  const ss = SpreadsheetApp.getActiveSpreadsheet(), name = SH[key][0], head = SH[key][1];
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.getRange(1, 1, 1, head.length).setValues([head]).setFontWeight('bold').setBackground('#E8EBF4');
    sh.setFrozenRows(1);
    sh.getRange('B:B').setNumberFormat('@');
    if (key === 'st' || key === 'fb') sh.getRange('A:A').setNumberFormat('@');
  } else if (sh.getLastColumn() < head.length) {
    sh.getRange(1, 1, 1, head.length).setValues([head]).setFontWeight('bold').setBackground('#E8EBF4'); // 새 열 제목 추가
  }
  return sh;
}

function findRow(sh, sid) {
  if (sh.getLastRow() < 2) return 0;
  const f = sh.getRange(2, 1, sh.getLastRow() - 1, 1).createTextFinder(String(sid)).matchEntireCell(true).findNext();
  return f ? f.getRow() : 0;
}

function iso(d) { return d instanceof Date ? d.toISOString() : (d || ''); }

function rowObj(v) {
  return { sid: String(v[0]), name: v[1], track: v[2], school: v[3], dept: v[4], step: Number(v[5]) || 0, leaves: Number(v[6]) || 0,
    lastLeave: iso(v[7]), locked: v[8] === true || v[8] === 'TRUE', submitted: v[9] === true || v[9] === 'TRUE', first: iso(v[10]), last: iso(v[11]) };
}

function fbRow(sid) {
  const sh = sheet('fb'), r = findRow(sh, sid);
  if (!r) return null;
  const v = sh.getRange(r, 1, 1, 11).getValues()[0];
  return { r: r, sid: String(v[0]), name: v[1], track: v[2], t: iso(v[3]), status: v[4], text: String(v[5] || ''), made: iso(v[6]), pub: iso(v[7]), tries: Number(v[8]) || 0, memo: String(v[9] || ''), busy: iso(v[10]) };
}

function latestSubmission(sid) {
  const sb = sheet('sub'); if (sb.getLastRow() < 2) return null;
  const ids = sb.getRange(2, 2, sb.getLastRow() - 1, 1).getValues();
  for (let i = ids.length - 1; i >= 0; i--) {
    if (String(ids[i][0]) === String(sid)) { try { return JSON.parse(sb.getRange(i + 2, 22).getValue()); } catch (e) { return null; } }
  }
  return null;
}

function handle(p) {
  const now = new Date();
  const sid = String(p.sid || '').replace(/\D/g, '');
  const st = sheet('st');
  const pwOk = () => String(p.pw || p.code || '') === TEACHER_PASSWORD;
  switch (p.action) {
    case 'join': {
      if (!/^\d{4}$/.test(sid)) return { ok: false, error: '학번 형식' };
      let r = findRow(st, sid);
      if (!r) {
        st.appendRow([sid, p.name, p.track, p.school, p.dept, 1, 0, '', false, false, now, now]);
        return { ok: true, leaves: 0, locked: false, submitted: false };
      }
      st.getRange(r, COL.name, 1, 4).setValues([[p.name, p.track, p.school, p.dept]]);
      st.getRange(r, COL.last).setValue(now);
      const o = rowObj(st.getRange(r, 1, 1, 12).getValues()[0]);
      return { ok: true, leaves: o.leaves, locked: o.locked, submitted: o.submitted };
    }
    case 'ping': {
      const r = findRow(st, sid); if (!r) return { ok: false };
      st.getRange(r, COL.step).setValue(Number(p.step) || 0);
      st.getRange(r, COL.last).setValue(now);
      return { ok: true };
    }
    case 'leave': {
      const r = findRow(st, sid); if (!r) return { ok: false };
      const o = rowObj(st.getRange(r, 1, 1, 12).getValues()[0]);
      const n = o.leaves + 1, locked = o.locked || n >= LOCK_AFTER;
      st.getRange(r, COL.leaves, 1, 3).setValues([[n, now, locked]]);
      st.getRange(r, COL.last).setValue(now);
      sheet('ev').appendRow([now, sid, o.name, String(p.kind || ''), n, n >= LOCK_AFTER ? '잠금' : '경고']);
      return { ok: true, leaves: n, locked: locked };
    }
    case 'status': {
      const r = findRow(st, sid); if (!r) return { ok: true, leaves: 0, locked: false };
      const o = rowObj(st.getRange(r, 1, 1, 12).getValues()[0]);
      return { ok: true, leaves: o.leaves, locked: o.locked };
    }
    case 'unlock':
    case 'unlockByCode': {
      if (!pwOk()) return { ok: false, error: '비밀번호가 맞지 않아요.' };
      const r = findRow(st, sid); if (!r) return { ok: false, error: '학생을 찾지 못했어요.' };
      st.getRange(r, COL.locked).setValue(false);
      const o = rowObj(st.getRange(r, 1, 1, 12).getValues()[0]);
      sheet('ev').appendRow([now, sid, o.name, '-', o.leaves, '해제']);
      return { ok: true };
    }
    case 'submit': {
      const r = findRow(st, sid);
      if (r) { st.getRange(r, COL.step).setValue(6); st.getRange(r, COL.submitted).setValue(true); st.getRange(r, COL.last).setValue(now); }
      const s = p.sems || {}, ox = p.ox || [];
      const payload = Object.assign({}, p); delete payload.action; payload.t = now.toISOString();
      sheet('sub').appendRow([now, sid, p.name, p.track, p.school, p.dept, p.career,
        s['1-1'], s['1-2'], s['2-1'], s['2-2'], s['3-1'], s['3-2'], p.choices, p.plan, ox[0], ox[1], ox[2], ox[3], p.question, p.leaves, JSON.stringify(payload)]);
      // 피드백 대기열에 올림 (다시 제출하면 새로 만듦)
      const fb = sheet('fb'), fr = findRow(fb, sid), row = [sid, p.name, p.track, now, ST.wait, '', '', '', 0, '', ''];
      if (fr) fb.getRange(fr, 1, 1, 11).setValues([row]); else fb.appendRow(row);
      return { ok: true };
    }
    case 'feedback': { // 학생: 공개된 피드백만
      const r = findRow(st, sid); if (!r) return { ok: true, status: 'none' };
      const o = rowObj(st.getRange(r, 1, 1, 12).getValues()[0]);
      if (String(o.name) !== String(p.name || '')) return { ok: true, status: 'none' };
      const f = fbRow(sid); if (!f) return { ok: true, status: 'none' };
      if (f.status === ST.pub) return { ok: true, status: 'published', text: f.text, pub: f.pub };
      return { ok: true, status: 'pending', stage: f.status === ST.err ? 'error' : f.status === ST.done ? 'hidden' : f.busy ? 'busy' : 'making' };
    }
    case 'dash': {
      if (!pwOk()) return { ok: false, error: '비밀번호가 맞지 않아요.' };
      const students = st.getLastRow() < 2 ? [] : st.getRange(2, 1, st.getLastRow() - 1, 12).getValues().filter(v => v[0] !== '').map(rowObj);
      const fb = sheet('fb'), fbs = {};
      if (fb.getLastRow() >= 2) fb.getRange(2, 1, fb.getLastRow() - 1, 11).getValues().forEach(v => { if (v[0] !== '') fbs[String(v[0])] = (v[4] === ST.wait || v[4] === ST.run) && v[10] ? '서버 혼잡' : v[4]; });
      students.forEach(s => { s.fb = fbs[s.sid] || ''; });
      const ev = sheet('ev'), n = ev.getLastRow() - 1, k = Math.min(n, 40);
      const events = k > 0 ? ev.getRange(ev.getLastRow() - k + 1, 1, k, 6).getValues().map(v => ({ t: iso(v[0]), sid: String(v[1]), name: v[2], kind: v[3], n: v[4], act: v[5] })) : [];
      return { ok: true, now: now.toISOString(), students: students, events: events };
    }
    case 'detail': {
      if (!pwOk()) return { ok: false, error: '비밀번호가 맞지 않아요.' };
      return { ok: true, data: latestSubmission(sid) };
    }
    case 'fbget': {
      if (!pwOk()) return { ok: false, error: '비밀번호가 맞지 않아요.' };
      const f = fbRow(sid);
      return { ok: true, fb: f ? { status: f.status, text: f.text, made: f.made, pub: f.pub, memo: f.memo, tries: f.tries, busy: f.busy } : null };
    }
    case 'fbsave':
    case 'fbpublish': {
      if (!pwOk()) return { ok: false, error: '비밀번호가 맞지 않아요.' };
      const f = fbRow(sid); if (!f) return { ok: false, error: '피드백이 없어요.' };
      const fb = sheet('fb'), text = typeof p.text === 'string' ? p.text : f.text;
      if (p.action === 'fbpublish' && p.on && !text.trim()) return { ok: false, error: '피드백 내용이 비어 있어요.' };
      if (f.status === ST.wait || f.status === ST.run) return { ok: false, error: 'AI가 아직 피드백을 만드는 중이에요.' };
      if (typeof p.text === 'string') fb.getRange(f.r, FB.text).setValue(p.text);
      if (p.action === 'fbpublish') {
        fb.getRange(f.r, FB.status).setValue(p.on ? ST.pub : ST.done);
        fb.getRange(f.r, FB.pub).setValue(p.on ? now : '');
      }
      return { ok: true };
    }
    case 'fbregen': {
      if (!pwOk()) return { ok: false, error: '비밀번호가 맞지 않아요.' };
      const f = fbRow(sid); if (!f) return { ok: false, error: '제출 기록이 없어요.' };
      sheet('fb').getRange(f.r, FB.status, 1, 7).setValues([[ST.wait, '', '', '', 0, '', '']]);
      return { ok: true };
    }
  }
  return { ok: false, error: 'unknown action' };
}

/* ===================== AI 피드백 ===================== */

// 시간 트리거가 1분마다 실행: 대기 중인 피드백을 차례로 만듭니다.
function processQueue() {
  const lock = LockService.getScriptLock(), tried = {}, started = Date.now();
  requeueTransientErrors();
  for (let i = 0; i < AI_PER_RUN; i++) {
    if (Date.now() - started > AI_RUN_BUDGET_MS) return; // 남은 일은 다음 실행에서
    // 1) 잠금 안에서 처리할 학생 하나를 고르고 '작성 중'으로 표시
    let job = null;
    lock.waitLock(20000);
    try {
      const fb = sheet('fb'); if (fb.getLastRow() < 2) return;
      const rows = fb.getRange(2, 1, fb.getLastRow() - 1, 11).getValues(), now = Date.now();
      for (let k = 0; k < rows.length; k++) {
        const v = rows[k];
        const stuck = v[4] === ST.run && v[6] instanceof Date && now - v[6].getTime() > 5 * 60000;
        if (v[0] !== '' && !tried[String(v[0])] && (v[4] === ST.wait || stuck)) {
          fb.getRange(k + 2, FB.status).setValue(ST.run); fb.getRange(k + 2, FB.made).setValue(new Date());
          job = { r: k + 2, sid: String(v[0]), tries: Number(v[8]) || 0, busy: v[10] instanceof Date ? v[10] : (v[10] ? new Date(v[10]) : null) };
          tried[job.sid] = true;
          break;
        }
      }
    } finally { lock.releaseLock(); }
    if (!job) return;

    // 2) 잠금 밖에서 AI 호출 (학생 요청이 막히지 않게)
    let result;
    try {
      const sub = latestSubmission(job.sid);
      if (!sub) throw new Error('제출 기록을 찾지 못했어요.');
      result = { ok: true, text: makeFeedback(sub) };
    } catch (e) { result = { ok: false, error: String(e && e.message || e), busy: !!(e && e.busy) }; }

    // 3) 결과 저장 (그사이 다시 제출되었으면 버림)
    lock.waitLock(20000);
    try {
      const fb = sheet('fb'), r = findRow(fb, job.sid);
      if (r && fb.getRange(r, FB.status).getValue() === ST.run) {
        if (result.ok) {
          fb.getRange(r, FB.status, 1, 7).setValues([[AUTO_PUBLISH ? ST.pub : ST.done, result.text, new Date(), AUTO_PUBLISH ? new Date() : '', job.tries + 1, '', '']]);
        } else if (result.busy) { // 서버 혼잡: 시도 횟수에 넣지 않고 대기, 30분 넘으면 오류
          const since = job.busy && !isNaN(job.busy) ? job.busy : new Date();
          if (Date.now() - since.getTime() > AI_BUSY_LIMIT_MIN * 60000) {
            fb.getRange(r, FB.status).setValue(ST.err);
            fb.getRange(r, FB.memo, 1, 2).setValues([['AI 서버가 ' + AI_BUSY_LIMIT_MIN + '분 넘게 붐벼서 멈췄어요. 잠시 뒤 [AI로 다시 만들기]를 눌러 주세요. (' + result.error.slice(0, 120) + ')', '']]);
          } else {
            fb.getRange(r, FB.status).setValue(ST.wait);
            fb.getRange(r, FB.memo, 1, 2).setValues([[BUSY_MEMO + ' (' + result.error.slice(0, 120) + ')', since]]);
          }
        } else {
          const t = job.tries + 1;
          fb.getRange(r, FB.status).setValue(t >= AI_MAX_TRY ? ST.err : ST.wait);
          fb.getRange(r, FB.tries).setValue(t); fb.getRange(r, FB.memo, 1, 2).setValues([[result.error.slice(0, 300), '']]);
        }
      }
    } finally { lock.releaseLock(); }
    if (!result.ok && result.busy) return; // 서버가 붐비면 이번 실행은 쉬고 다음 1분에 다시
    Utilities.sleep(AI_GAP_MS);
  }
}

// 예전 코드에서 서버 혼잡(503·500·502·504·408)으로 '오류'가 된 줄을 다시 대기열에 넣음
function requeueTransientErrors() {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const fb = sheet('fb'); if (fb.getLastRow() < 2) return 0;
    const rows = fb.getRange(2, 1, fb.getLastRow() - 1, 10).getValues(); let n = 0;
    rows.forEach((v, k) => {
      if (v[0] !== '' && v[4] === ST.err && /^AI 응답 오류 (408|5\d\d)\b/.test(String(v[9]))) {
        fb.getRange(k + 2, FB.status, 1, 7).setValues([[ST.wait, '', '', '', 0, '', '']]); n++;
      }
    });
    return n;
  } finally { lock.releaseLock(); }
}

function makeFeedback(sub) {
  const gen = sub.track === '일반고';
  const sections = gen
    ? ['편성표 조건', '진로 연결과 과목 순서', '수능 과목과 대안', '학습 부담과 개설 가능성']
    : ['학년별 자격증 로드맵', '취업·진학 준비 방향', '검토 질문 보완'];
  const system = [
    '너는 고교학점제를 잘 아는 진로진학 상담 교사다. 고등학교 진학을 앞둔 중학교 3학년 학생이 희망 고등학교의 2027학년도 교육과정 편성표를 보고 만든 3년 과목 설계를 검토해 피드백을 준다.',
    '규칙:',
    '- 학생에게 직접 말하듯 친절한 해요체로 쓴다. 중학생이 이해할 쉬운 말로 쓴다.',
    '- 아래 [학생 설계]와 [편성표 정보]에 있는 과목만 언급한다. 편성표에 없는 과목을 지어내지 않는다.',
    '- 대학 입시 권장 과목은 대학·학과마다 다르므로 단정하지 말고 "희망 대학의 안내를 확인해 보세요"처럼 안내한다.',
    '- 확실하지 않은 내용은 "진학 상담 때 선생님과 확인해 보세요"라고 쓴다. 성적·합격 가능성은 예측하지 않는다.',
    '- 학생이 X로 답한 검토 질문이 있으면 해당 항목에서 구체적으로 보완 방법을 알려 준다.',
    '- 칭찬할 점 1가지 이상과 고칠 점을 함께 쓴다. 각 항목은 2~4문장으로 짧게 쓴다.',
    '확인된 사실(이 범위 밖의 제도는 단정하지 말 것):',
    '- 고교 졸업 기준은 3년 192학점(교과 174, 창의적 체험활동 18) 이상이다.',
    '- 2026년부터 공통과목은 출석률 2/3 이상과 학업성취율 40% 이상을 모두 충족해야 이수하고, 선택과목은 출석률 2/3 이상이면 이수한다. 이수 기준과 별개로 대학 입시에서는 성적과 이수 과목을 따로 평가한다.',
    '- 2028학년도 수능 출제 과목: 국어(화법과 언어, 독서와 작문, 문학), 수학(대수, 미적분Ⅰ, 확률과 통계), 영어(영어Ⅰ, 영어Ⅱ), 사회·과학 탐구(통합사회, 통합과학), 한국사.',
    '- 편성표에 있어도 신청 인원이 적으면 개설되지 않을 수 있으며, 이때 공동교육과정이나 온라인학교로 들을 수 있다.',
    '출력은 반드시 아래 JSON 하나만 쓴다:',
    '{"summary":"한 문장 총평","sections":[' + sections.map(t => '{"title":"' + t + '","body":"..."}').join(',') + '],"answer":"상담 질문에 대한 답변 2~4문장. 마지막 문장은 상담 때 선생님께 꼭 확인하라는 안내"}',
    'sections의 title은 위에 적힌 그대로, 순서대로 쓴다.'
  ].join('\n');
  const user = buildStudentPrompt(sub);
  const json = callGemini(system, user);
  return formatFeedback(json, sub.question, sections);
}

// AI에게 보내는 학생 정보 (이름·학번 제외)
function buildStudentPrompt(sub) {
  const qs = sub.track === '일반고'
    ? ['진로와 이어지도록 기본(일반 선택) → 심화(진로 선택) 순서로 골랐나요?', '선택 그룹마다 정해진 개수를 맞췄고, 같은 과목을 두 번 고르지 않았나요?', '수능 과목을 확인했고, 한 학기에 어려운 과목이 몰리지 않았나요?', '신청자가 적어 열리지 않으면 공동교육과정·온라인학교로 들을 방법을 생각했나요?']
    : ['1학년부터 3학년까지 전문교과가 어떤 순서로 이어지는지 이해했나요?', '이 학과 공부가 내 적성·흥미와 맞나요?', '연계 자격증과 희망 직무를 찾아봤나요?', '다른 학과 과목이나 소수 선택 과목(타학과 융합, 부전공 등)도 확인했나요?'];
  const ox = sub.ox || [];
  const sems = sub.sems || {};
  return [
    '[학생 설계]',
    '고등학교 유형: ' + sub.track,
    '희망 학교: ' + sub.school + (sub.dept ? ' ' + sub.dept : ''),
    '희망 진로: ' + sub.career,
    '학기별 과목(괄호 안은 주당 학점):',
    ['1-1', '1-2', '2-1', '2-2', '3-1', '3-2'].map(k => '  ' + k + ': ' + (sems[k] || '')).join('\n'),
    '선택 내용: ' + (sub.choices || ''),
    (sub.track === '일반고' ? '핵심 과목과 이유: ' : '학년별 핵심 전문교과와 자격증·직무 메모: ') + (sub.plan || ''),
    '',
    '[편성표 정보]',
    sub.ctx || '(추가 정보 없음)',
    '',
    '[검토 질문 자기 점검]',
    qs.map((q, i) => (i + 1) + '. ' + q + ' → ' + (ox[i] || '-')).join('\n'),
    '',
    '[상담 질문]',
    sub.question || ''
  ].join('\n');
}

function callGemini(system, user) {
  const key = PropertiesService.getScriptProperties().getProperty('GEMINI_API_KEY');
  if (!key) throw new Error('GEMINI_API_KEY가 스크립트 속성에 없어요.');
  const body = {
    systemInstruction: { parts: [{ text: system }] },
    contents: [{ role: 'user', parts: [{ text: user }] }],
    generationConfig: { temperature: 0.4, responseMimeType: 'application/json', maxOutputTokens: 2048 }
  };
  const busy = [], other = [];
  for (let m = 0; m < GEMINI_MODELS.length; m++) {
    const model = GEMINI_MODELS[m];
    for (let a = 0; a < AI_RETRY; a++) {
      let code = 0, txt = '';
      try {
        const res = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent', {
          method: 'post', contentType: 'application/json', headers: { 'x-goog-api-key': key },
          payload: JSON.stringify(body), muteHttpExceptions: true
        });
        code = res.getResponseCode(); txt = res.getContentText();
      } catch (e) { code = 0; txt = String(e && e.message || e); } // 네트워크 끊김·시간 초과
      if (code === 200) {
        let data; try { data = JSON.parse(txt); } catch (e) { throw new Error('AI 응답을 읽지 못했어요.'); }
        const parts = data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts;
        const out = parts ? parts.map(x => x.text || '').join('') : '';
        if (!out) throw new Error('AI가 빈 답을 보냈어요.' + (data.promptFeedback ? ' ' + JSON.stringify(data.promptFeedback).slice(0, 120) : ''));
        return parseAiJson(out);
      }
      if (code === 0 || code === 408 || code >= 500) { // 일시적 혼잡: 간격을 늘려 가며 다시
        if (a === AI_RETRY - 1) { busy.push(model + ' ' + (code || '연결 실패')); break; }
        Utilities.sleep(1000 * Math.pow(2, a) + Math.floor(Math.random() * 500));
        continue;
      }
      if (code === 429) { busy.push(model + ' 429'); break; } // 이 모델 한도 초과 → 다음 모델
      other.push(code === 404 ? model + ' 모델을 쓸 수 없어요(404)' : model + ' ' + code + ': ' + txt.replace(/\s+/g, ' ').slice(0, 160)); // 모델 없음·권한 등 → 다음 모델
      break;
    }
  }
  if (busy.length) { const e = new Error('혼잡: ' + busy.join(', ')); e.busy = true; throw e; }
  throw new Error('AI 응답 오류: ' + (other.join(' / ') || '사용할 수 있는 모델이 없어요.').slice(0, 280));
}

function parseAiJson(s) {
  let t = String(s).trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a < 0 || b < a) throw new Error('AI 답이 형식에 맞지 않아요.');
  const o = JSON.parse(t.slice(a, b + 1));
  if (!o || !Array.isArray(o.sections) || !o.sections.length) throw new Error('AI 답에 항목이 없어요.');
  return o;
}

// 시트에 저장할 글 형식 (교사가 그대로 고칠 수 있게)
function formatFeedback(o, question, titles) {
  const clean = s => String(s || '').replace(/\r/g, '').replace(/^#+\s*/gm, '').trim();
  const lines = [clean(o.summary)];
  titles.forEach((t, i) => {
    const sec = o.sections.filter(x => clean(x.title) === t)[0] || o.sections[i];
    if (sec && clean(sec.body)) lines.push('', '## ' + t, clean(sec.body));
  });
  lines.push('', '## 상담 질문 답변', 'Q. ' + clean(question), 'A. ' + clean(o.answer || '진학 상담 때 선생님께 꼭 여쭤보세요.'));
  return lines.join('\n').trim();
}

/* ===================== 교사가 편집기에서 직접 실행하는 함수 ===================== */

function setupTrigger() {
  stopTrigger();
  ScriptApp.newTrigger('processQueue').timeBased().everyMinutes(1).create();
  Logger.log('1분마다 AI 피드백을 만드는 자동 실행을 켰어요.');
}

function stopTrigger() {
  ScriptApp.getProjectTriggers().forEach(t => { if (t.getHandlerFunction() === 'processQueue') ScriptApp.deleteTrigger(t); });
  Logger.log('자동 실행을 껐어요.');
}

function testGemini() {
  const o = callGemini('JSON으로만 답해.', '{"summary":"연결 확인","sections":[{"title":"테스트","body":"ok"}],"answer":"ok"} 이 JSON을 그대로 돌려줘.');
  Logger.log('연결 성공: ' + JSON.stringify(o));
  const n = requeueTransientErrors(); if (n) Logger.log('서버 혼잡으로 멈췄던 피드백 ' + n + '개를 다시 대기열에 넣었어요.');
}
