/**
 * 고교학점제 편성표 실습 — 구글 시트 연동 Apps Script
 * 1) 구글 시트를 새로 만들고 [확장 프로그램] → [Apps Script]에 이 코드를 통째로 붙여 넣습니다.
 * 2) 아래 TEACHER_PASSWORD를 꼭 바꾸세요. (교사 대시보드 로그인·학생 잠금 해제에 씁니다)
 * 3) [배포] → [새 배포] → 유형 '웹 앱' → 실행 계정 '나', 액세스 권한 '모든 사용자' → 배포
 * 4) 받은 웹 앱 URL(…/exec)을 js/config.js 의 API_URL 에 붙여 넣습니다.
 * 시트(현황, 이탈기록, 제출답안)는 처음 요청이 올 때 자동으로 만들어집니다.
 */
const TEACHER_PASSWORD = '여기에_비밀번호를_바꾸세요';
const LOCK_AFTER = 2; // 이 횟수부터 잠금 (1회는 경고)

const SH = {
  st: ['현황', ['학번', '이름', '트랙', '학교', '학과', '단계', '이탈횟수', '마지막이탈', '잠금', '제출', '최초접속', '마지막응답']],
  ev: ['이탈기록', ['시각', '학번', '이름', '유형', '누적', '처리']],
  sub: ['제출답안', ['제출시각', '학번', '이름', '트랙', '학교', '학과', '희망진로', '1-1', '1-2', '2-1', '2-2', '3-1', '3-2', '선택군 선택', '핵심과목·로드맵', '검토1', '검토2', '검토3', '검토4', '상담질문', '이탈횟수', '원본(JSON)']]
};
const COL = { sid: 1, name: 2, track: 3, school: 4, dept: 5, step: 6, leaves: 7, lastLeave: 8, locked: 9, submitted: 10, first: 11, last: 12 };

function doGet() { return out({ ok: true, msg: '편성표 실습 서버가 동작 중입니다.' }); }

function doPost(e) {
  let p;
  try { p = JSON.parse(e.postData.contents); } catch (err) { return out({ ok: false, error: 'bad request' }); }
  const readOnly = p.action === 'status' || p.action === 'dash' || p.action === 'detail';
  const lock = LockService.getScriptLock();
  if (!readOnly) { try { lock.waitLock(20000); } catch (err) { return out({ ok: false, error: '서버가 바빠요. 다시 시도해 주세요.' }); } }
  try { return out(handle(p)); }
  catch (err) { return out({ ok: false, error: String(err) }); }
  finally { if (!readOnly) lock.releaseLock(); }
}

function out(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

function sheet(key) {
  const ss = SpreadsheetApp.getActiveSpreadsheet(), [name, head] = SH[key];
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.getRange(1, 1, 1, head.length).setValues([head]).setFontWeight('bold').setBackground('#E8EBF4');
    sh.setFrozenRows(1);
    sh.getRange('B:B').setNumberFormat('@');
    if (key === 'st') sh.getRange('A:A').setNumberFormat('@');
  }
  return sh;
}

function findRow(sh, sid) {
  if (sh.getLastRow() < 2) return 0;
  const f = sh.getRange(2, 1, sh.getLastRow() - 1, 1).createTextFinder(String(sid)).matchEntireCell(true).findNext();
  return f ? f.getRow() : 0;
}

function rowObj(v) {
  const iso = d => (d instanceof Date ? d.toISOString() : (d || ''));
  return { sid: String(v[0]), name: v[1], track: v[2], school: v[3], dept: v[4], step: Number(v[5]) || 0, leaves: Number(v[6]) || 0,
    lastLeave: iso(v[7]), locked: v[8] === true || v[8] === 'TRUE', submitted: v[9] === true || v[9] === 'TRUE', first: iso(v[10]), last: iso(v[11]) };
}

function handle(p) {
  const now = new Date();
  const sid = String(p.sid || '').replace(/\D/g, '').slice(0, 4);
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
      return { ok: true };
    }
    case 'dash': {
      if (!pwOk()) return { ok: false, error: '비밀번호가 맞지 않아요.' };
      const students = st.getLastRow() < 2 ? [] : st.getRange(2, 1, st.getLastRow() - 1, 12).getValues().filter(v => v[0] !== '').map(rowObj);
      const ev = sheet('ev'), n = ev.getLastRow() - 1, k = Math.min(n, 40);
      const events = k > 0 ? ev.getRange(ev.getLastRow() - k + 1, 1, k, 6).getValues().map(v => ({ t: v[0] instanceof Date ? v[0].toISOString() : v[0], sid: String(v[1]), name: v[2], kind: v[3], n: v[4], act: v[5] })) : [];
      return { ok: true, now: now.toISOString(), students: students, events: events };
    }
    case 'detail': {
      if (!pwOk()) return { ok: false, error: '비밀번호가 맞지 않아요.' };
      const sb = sheet('sub'); if (sb.getLastRow() < 2) return { ok: true, data: null };
      const ids = sb.getRange(2, 2, sb.getLastRow() - 1, 1).getValues();
      for (let i = ids.length - 1; i >= 0; i--) {
        if (String(ids[i][0]) === sid) { const raw = sb.getRange(i + 2, 22).getValue(); try { return { ok: true, data: JSON.parse(raw) }; } catch (e) { return { ok: true, data: null }; } }
      }
      return { ok: true, data: null };
    }
  }
  return { ok: false, error: 'unknown action' };
}
