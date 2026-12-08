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
const TEACHER_PASSWORD = '4832';
const LOCK_AFTER = 2; // 이 횟수부터 잠금 (1회는 경고)

// AI 설정: 앞의 모델이 안 되면 다음 모델로 자동 전환합니다.
const GEMINI_MODELS = ['gemini-3.1-flash-lite', 'gemini-3.5-flash'];
const AI_PER_RUN = 8;        // 1분 실행마다 최대 처리 인원
const AI_GAP_MS = 4000;      // 요청 사이 간격 (무료 등급 분당 한도 보호)
const AI_MAX_TRY = 3;        // 오류 시 재시도 횟수
const AUTO_PUBLISH = true;   // true: AI가 만들면 바로 학생에게 공개 / false: 교사가 [공개]를 눌러야 보임

const SH = {
  st: ['현황', ['학번', '이름', '트랙', '학교', '학과', '단계', '이탈횟수', '마지막이탈', '잠금', '제출', '최초접속', '마지막응답']],
  ev: ['이탈기록', ['시각', '학번', '이름', '유형', '누적', '처리']],
  sub: ['제출답안', ['제출시각', '학번', '이름', '트랙', '학교', '학과', '희망진로', '1-1', '1-2', '2-1', '2-2', '3-1', '3-2', '선택군 선택', '핵심과목·로드맵', '검토1', '검토2', '검토3', '검토4', '상담질문', '이탈횟수', '원본(JSON)']],
  fb: ['피드백', ['학번', '이름', '트랙', '제출시각', '상태', '피드백', '생성시각', '공개시각', '시도', '메모(오류)']]
};
const COL = { sid: 1, name: 2, track: 3, school: 4, dept: 5, step: 6, leaves: 7, lastLeave: 8, locked: 9, submitted: 10, first: 11, last: 12 };
const FB = { sid: 1, name: 2, track: 3, t: 4, status: 5, text: 6, made: 7, pub: 8, tries: 9, memo: 10 };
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
  return { sid: String(v[0]), name: v[1], track: v[2], school: v[3], dept: v[4], step: Number(v[5]) || 0, leaves: Number