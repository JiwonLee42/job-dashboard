// 화면 테스트: 창 없는 Chrome 으로 실제 버튼을 눌러 본다. 실행은 python3 tests/run_ui.py
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const APP = process.env.APP_URL;
const CHROME = process.env.CHROME || ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome'].find(existsSync);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const dir = mkdtempSync(join(tmpdir(), 'ui-'));
const chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${dir}`, '--lang=ko-KR', 'about:blank'], { stdio: 'ignore' });
const portFile = join(dir, 'DevToolsActivePort');
for (let i = 0; i < 150 && !existsSync(portFile); i++) await sleep(100);
await sleep(300);
const port = readFileSync(portFile, 'utf8').split('\n')[0];
const page = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === 'page');
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let id = 0; const waiting = new Map(), errors = [];
ws.onmessage = (m) => {
  const d = JSON.parse(m.data);
  if (waiting.has(d.id)) { waiting.get(d.id)(d); waiting.delete(d.id); }
  if (d.method === 'Runtime.exceptionThrown') errors.push(d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text);
  if (d.method === 'Runtime.consoleAPICalled' && d.params.type === 'error') errors.push(d.params.args.map((a) => a.value || a.description).join(' '));
};
const send = (method, params = {}) => new Promise((res) => { const i = ++id; waiting.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
const js = async (code) => { const r = (await send('Runtime.evaluate', { expression: `(async()=>{${code}})()`, awaitPromise: true, returnByValue: true })).result; if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description?.split('\n')[0] || r.exceptionDetails.text); return r.result.value; };
const size = (w, h) => send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
const open = async (tab = 'now') => { await send('Page.navigate', { url: 'about:blank' }); await send('Page.navigate', { url: `${APP}/#/job` }); await sleep(1500); await js(`document.querySelectorAll('dialog[open]').forEach(d=>d.close()); Job.setTab('${tab}'); if('${tab}'==='posts') document.querySelector('[data-view=table]').click(); window.scrollTo(0,0);`); await sleep(700); };

await send('Page.enable'); await send('Runtime.enable'); await size(1360, 850);
let failed = 0, total = 0;
const test = async (name, fn) => {
  total++; errors.length = 0;
  try { await fn(); if (errors.length) throw new Error('콘솔 오류: ' + errors[0].split('\n')[0]); console.log('통과', name); }
  catch (e) { failed++; console.log('실패', name, '\n     ', e.message); }
};
const ok = (v, msg) => { if (!v) throw new Error(msg); };

for (const [w, h] of [[1360, 850], [980, 640]]) for (const theme of ['light', 'dark']) await test(`네 화면이 넘치지 않고 뜬다 (${w}px ${theme})`, async () => {
  await size(w, h);
  for (const tab of ['now', 'posts', 'docs', 'report']) {
    await open(tab); await js(`document.documentElement.dataset.theme='${theme}';`); await sleep(200);
    ok(await js(`return document.documentElement.scrollWidth - innerWidth`) <= 0, `${tab} 화면이 옆으로 넘침`);
    ok(await js(`return document.body.innerText.trim().length`) > 50, `${tab} 화면이 비어 있음`);
  }
});
await size(1360, 850);
await js(`delete document.documentElement.dataset.theme;`);

await test('지원할 곳과 낸 곳 탭의 숫자와 목록 줄 수가 같다', async () => {
  await open('posts');
  const r = await js(`const got=[], tabs=[]; for (const side of ['open','sent']) { document.querySelector('[data-side='+side+']').click(); await new Promise(r=>setTimeout(r,200));
    tabs.push(Number(document.querySelector('[data-side='+side+'] b').textContent)); got.push(document.querySelectorAll('#rows .who-open').length); }
    const total=parseInt(document.querySelector('#total').textContent); document.querySelector('[data-side=open]').click(); return {tabs, got, total}`);
  ok(r.tabs.join() === r.got.join(), `탭 ${r.tabs} 목록 ${r.got}`);
  ok(r.tabs[0] + r.tabs[1] === r.total, `합 ${r.tabs} 전체 ${r.total}`);
});

const paste = (text) => js(`const t=document.querySelector('#intakeText'); t.value=${JSON.stringify(text)}; t.dispatchEvent(new Event('input',{bubbles:true})); document.querySelector('#intakeBtn').click(); await new Promise(r=>setTimeout(r,900));`);
const field = (ph) => `document.querySelector('dialog[open] input[placeholder="${ph}"]')`;
const confirm = `document.querySelector('dialog[open] .btn-primary').click(); await new Promise(r=>setTimeout(r,1500));`;

await test('본문을 붙여넣으면 확인 창이 채워지고 등록된다', async () => {
  await open();
  await paste('[테스트랩스] 서버 개발자 채용\n접수 마감: 2099년 12월 31일 18:00');
  const v = await js(`return [${field('회사명')}.value, document.querySelector('dialog[open] input[type=date]').value, document.querySelector('dialog[open] input[type=time]').value]`);
  ok(v.join() === '테스트랩스,2099-12-31,18:00', `읽은 값 ${v}`);
  await js(confirm);
  ok(await js(`return !document.querySelector('dialog[open]') && document.body.innerText.includes('테스트랩스')`), '등록한 공고가 목록에 없음');
});

await test('회사와 직무를 비우면 등록되지 않는다', async () => {
  await open();
  await paste('  내용 없음  ');
  await js(`${field('회사명')}.value=''; ${field('직무')}.value=''; ${confirm}`);
  ok(await js(`return !!document.querySelector('dialog[open]') && document.querySelector('dialog[open] .st-msg').textContent.length>0`), '빈 값이 등록됨');
});

await test('빈 칸에서 분석을 누르면 아무 일도 없다', async () => {
  await open();
  await paste('   ');
  ok(await js(`return !document.querySelector('dialog[open]')`), '빈 입력에 창이 뜸');
});

await test('회사명의 HTML은 글자로만 보인다', async () => {
  await open();
  await paste('[<img src=x onerror=window.__xss=1>] 개발자 채용\n접수 마감: 2099년 1월 2일');
  await js(confirm);
  for (const tab of ['now', 'posts']) { await open(tab); ok(await js(`return !window.__xss`), '스크립트가 실행됨'); }
});

await test('공고 상세가 열리고 Esc 로 닫힌다', async () => {
  await open('posts');
  await js(`document.querySelector('#rows .who-open').click(); await new Promise(r=>setTimeout(r,1000));`);
  ok(await js(`return !!document.querySelector('dialog[open]') || document.body.classList.contains('pd-open')`), '상세가 안 열림');
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', windowsVirtualKeyCode: 27 });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', windowsVirtualKeyCode: 27 });
  await sleep(600);
  ok(await js(`return !document.querySelector('dialog[open]') && !document.body.classList.contains('pd-open')`), 'Esc 로 안 닫힘');
});

await test('제출 완료로 바꾸면 화면에 반영된다', async () => {
  await open('posts');
  const before = await js(`return Number([...document.querySelectorAll('.ft')].find(b=>b.querySelector('span').textContent==='결과 대기').querySelector('b').textContent)`);
  await js(`Detail.open(Job.postings().find(p=>p.editable && ['todo','drafting'].includes(p._stage))); await new Promise(r=>setTimeout(r,500)); [...document.querySelectorAll('#pdPanel button')].find(b=>b.textContent.trim()==='제출 완료').click(); await new Promise(r=>setTimeout(r,900));`);
  await js(confirm);
  await open('posts');
  const after = await js(`return Number([...document.querySelectorAll('.ft')].find(b=>b.querySelector('span').textContent==='결과 대기').querySelector('b').textContent)`);
  ok(after === before + 1, `제출 칸 ${before} -> ${after}`);
});

await test('리포트는 요약 숫자와 퍼널을 보여 준다', async () => {
  await open('report'); await sleep(800);
  const r = await js(`return [document.querySelectorAll('.rp-kpi').length, document.querySelectorAll('.fn-row').length]`);
  ok(r[0] === 4 && r[1] > 0, `요약 ${r[0]} 흐름 ${r[1]}`);
});

await test('저장 파일이 깨지면 화면 위에 알린다', async () => {
  const file = join(process.env.DATA_DIR, 'postings.json'), good = readFileSync(file);
  writeFileSync(file, '{깨짐');
  try {
    await open();
    ok(await js(`const e=document.querySelector('#error'); return !e.hidden && e.textContent.includes('저장을 멈췄어요')`), '알림이 안 보임');
  } finally { writeFileSync(file, good); }
});

await test('좁은 창에서 마감 일정이 접히거나 가려지지 않는다', async () => {
  await size(860, 600); await open();
  const h1 = await js(`return Math.round(document.querySelector('.desk-main .dk-list').getBoundingClientRect().height)`);
  await size(1360, 850);
  ok(h1 > 150, `목록 높이 ${h1}`);
});

await test('새 버전이 있을 때만 알린다', async () => {
  await open();
  ok(await js(`return document.querySelector('#update').hidden`), '새 버전이 없는데 알림이 뜸');
  writeFileSync(process.env.RELEASE_FILE, JSON.stringify({ tag_name: 'v99.0.0' }));
  await open(); await sleep(300);
  ok(await js(`const e=document.querySelector('#update'); return !e.hidden && e.textContent.includes('99.0.0') && e.querySelector('a').href.includes('releases/latest')`), '알림이 안 보임');
  if (process.env.SHOT) writeFileSync(process.env.SHOT, Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).result.data, 'base64'));
});

await test('블록을 편집하면 저장되고 원래대로 되돌릴 수 있다', async () => {
  const wait = `await new Promise(r=>setTimeout(r,900));`;
  const openEssay = async () => { await open('posts'); await js(`Detail.open(Job.postings().find(p=>p.doc && !p.deadline.long) || Job.postings().find(p=>p.doc)); ${wait} document.querySelector('.pd-assemble').click(); ${wait}`); };
  const press = (label) => js(`[...document.querySelectorAll('.dlg-essay button')].find(b=>b.textContent==='${label}').click(); ${wait}`);
  const paper = () => js(`return document.querySelector('.es-para p')?.textContent || ''`);
  await openEssay();
  await press('어울리는 문단으로 채우기');
  const before = await paper();
  await press('편집하기');
  await js(`const t=document.querySelector('.es-edit'); t.value='내가 고친 문장입니다.'; t.dispatchEvent(new Event('input')); ${wait}`);
  if (process.env.SHOT) writeFileSync(process.env.SHOT, Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).result.data, 'base64'));
  ok(await js(`return document.querySelector('.es-meter span').textContent.startsWith('12')`), '글자 수가 안 바뀜');
  await openEssay();
  ok(await paper() === '내가 고친 문장입니다.', '다시 열면 고친 글이 없음: ' + await paper());
  await press('편집하기'); await press('원래대로');
  await openEssay();
  ok(before && await paper() === before, '원래대로 안 됨');
});

await test('문서 링크는 새 창 대신 앱 안에서 열린다', async () => {
  await open('posts');
  await js(`document.querySelector('#rows .who-open').click(); await new Promise(r=>setTimeout(r,900));`);
  const tabs = async () => (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).filter((t) => t.type === 'page').length;
  const before = await tabs();
  ok(await js(`const a=document.querySelector('a[href^="/doc?"]'); if(!a) return false; a.click(); await new Promise(r=>setTimeout(r,900)); const d=document.querySelector('.dlg-doc'); return !!d && d.querySelector('.dl').textContent.length>20`), '문서 창이 안 열림');
  if (process.env.SHOT) writeFileSync(process.env.SHOT, Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).result.data, 'base64'));
  ok(await tabs() === before, '새 창이 열림');
});

await test('내 서류는 넓은 창에서 종류별 버전 가지가 여러 단이다', async () => {
  await size(1360, 850); await open('docs'); await sleep(900);
  const r = await js(`const g=document.querySelector('.dc.vt'); if(!g) return null; return [getComputedStyle(g).gridTemplateColumns.split(' ').length, g.querySelectorAll('.dc-base').length, !!document.querySelector('#bank')]`);
  ok(r && r[0] >= 2 && r[1] === 3 && !r[2], `열, 종류, 은행 ${r}`);
  if (process.env.SHOT) writeFileSync(process.env.SHOT, Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).result.data, 'base64'));
});

await test('처음 켜면 화면 위에 안내가 뜨고 확인하면 다시 안 뜬다', async () => {
  for (const [w, h] of [[980, 640], [1360, 850]]) {
    await size(w, h); await open();
    await js(`Guide.tour(); await new Promise(r=>setTimeout(r,400));`);
    // 한 단계씩: 카드는 화면 안에 있고 밝힌 자리를 가리지 않는다
    let steps = 0;
    while (steps < 6 && await js(`return !!document.querySelector('.dlg-tour')`)) {
      const r = await js(`const c=document.querySelector('.tr-card').getBoundingClientRect(), o=document.querySelector('.tr-hole').getBoundingClientRect();
        return [c.left>=0&&c.right<=innerWidth+1&&c.top>=0&&c.bottom<=innerHeight+1, c.left<o.right&&o.left<c.right&&c.top<o.bottom&&o.top<c.bottom]`);
      ok(r[0] && !r[1], `${w}x${h} ${steps + 1}단계 화면 안 ${r[0]}, 겹침 ${r[1]}`);
      await js(`document.querySelector('.tr-next, .tr-ok').click(); await new Promise(r=>setTimeout(r,300));`);
      steps++;
    }
    ok(steps >= 2, `단계 ${steps}개`);
    ok(await js(`return !document.querySelector('.dlg-tour') && localStorage.getItem('guideSeen')==='1'`), '닫히지 않음');
  }
});

await test('공고는 칸반이 기본 보기다', async () => {
  await js(`localStorage.removeItem('boardView')`);
  await send('Page.navigate', { url: 'about:blank' }); await send('Page.navigate', { url: `${APP}/#/job` }); await sleep(1500);
  await js(`document.querySelectorAll('dialog[open]').forEach(d=>d.close()); Job.setTab('posts'); await new Promise(r=>setTimeout(r,500));`);
  ok(await js(`return !document.querySelector('#board').hidden && document.querySelector('#rows').hidden && document.querySelector('#board').textContent.length>20`), '칸반이 아님');
  if (process.env.SHOT) writeFileSync(process.env.SHOT.replace('.png', '_board.png'), Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).result.data, 'base64'));
});

await test('결과를 물어보고 누르면 기록된다, 칸반은 옆으로 안 잘린다', async () => {
  await size(980, 640); await open('now');
  ok(await js(`return !document.querySelector('#ask').hidden && document.querySelectorAll('.ask-row').length>0`), '묻는 칸이 없음');
  if (process.env.SHOT) writeFileSync(process.env.SHOT.replace('.png', '_ask.png'), Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).result.data, 'base64'));
  const who = await js(`return document.querySelector('.ask-row b').textContent`);
  await js(`document.querySelectorAll('.ask-row')[0].querySelectorAll('.ask-acts button')[1].click(); await new Promise(r=>setTimeout(r,1200));`);
  await js(`document.querySelectorAll('dialog[open]').forEach(d=>d.close())`);
  ok(await js(`return (document.querySelector('.ask-row b')||{}).textContent !== ${JSON.stringify(who)}`), `${who} 가 그대로 남음`);
  await open('posts'); await js(`document.querySelector('[data-view=board]').click(); await new Promise(r=>setTimeout(r,300));`);
  ok(await js(`const b=document.querySelector('#board'); return b.scrollWidth<=b.clientWidth+1 && b.querySelectorAll('.bcard .btn-sm').length>0`), '칸반이 잘리거나 처리 버튼 없음');
  if (process.env.SHOT) writeFileSync(process.env.SHOT.replace('.png', '_board.png'), Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).result.data, 'base64'));
});

await test('칸반은 칸마다 5개까지만 먼저 보이고 좌우 여백이 같다', async () => {
  await size(1360, 850); await open('posts'); await js(`document.querySelector('[data-view=board]').click(); await new Promise(r=>setTimeout(r,300));`);
  const r = await js(`const b=document.querySelector('#board'), c=[...b.querySelectorAll('.bcol')], B=b.getBoundingClientRect();
    const l=c[0].getBoundingClientRect().left-B.left, rt=B.right-Math.max(...c.map(e=>e.getBoundingClientRect().right));
    return [Math.max(...c.map(e=>e.querySelectorAll('.bcard').length)), l, rt]`);
  ok(r[0] <= 5 && Math.abs(r[1] - r[2]) <= 2 && r[1] >= 12, `최대 ${r[0]}개, 왼쪽 ${r[1]} 오른쪽 ${r[2]}`);
  await js(`document.querySelector('[data-view=board]').click()`);
});

await test('회사와 직무는 필수고, 마감일이 비면 12월 31일이 된다', async () => {
  await size(1360, 850); await open('now');
  await js(`Manual.open({ company: '필수값테스트' }); await new Promise(r=>setTimeout(r,200)); [...document.querySelectorAll('dialog[open] button')].find(b=>b.textContent==='등록').click(); await new Promise(r=>setTimeout(r,500));`);
  ok(await js(`return !!document.querySelector('dialog[open] [role=alert]').textContent.includes('직무')`), '직무 없이 지나감');
  await js(`document.querySelectorAll('dialog[open] input[type=text]')[1].value='백엔드'; document.querySelectorAll('dialog[open] input[type=text]')[1].dispatchEvent(new Event('input',{bubbles:true})); [...document.querySelectorAll('dialog[open] button')].find(b=>b.textContent==='등록').click(); await new Promise(r=>setTimeout(r,1200));`);
  ok(await js(`return !document.querySelector('dialog[open]') && Job.postings().some(p=>p.company==='필수값테스트')`), '등록 안 됨');
  ok(await js(`return Job.postings().find(p=>p.company==='필수값테스트').deadline.date.endsWith('-12-31')`), '12월 31일이 아님');
  const msg = await js(`const p=Job.postings().find(p=>p.company==='필수값테스트'); return (await api('/api/posting/update', { id: p.id, deadline_date: '2027-03-02', rolling: false })).message`);
  ok(/수정했어요/.test(msg), msg);
});

await test('원본이 없으면 올리기부터 하고, 올린 파일은 버전으로 남는다', async () => {
  await size(1360, 850); await open('docs');
  const before = await js(`return (await (await fetch('/api/versions')).json()).bases.map(b=>b.path)`);
  ok(before.length > 0, '데모에 원본이 없음');
  const up = (name, text) => js(`return (await api('/api/docs/upload', { kind: 'resume', name: '${name}', data: btoa('${text}') })).path`);
  const first = await up('resume.txt', 'version one'), second = await up('resume.txt', 'version two');
  const hist = await js(`return (await (await fetch('/api/versions/history?doc=' + encodeURIComponent(${JSON.stringify(second)}))).json()).items.length`);
  ok(first === second && hist >= 2, `버전 ${hist}개`);
  ok((await js(`return (await api('/api/docs/save', { path: ${JSON.stringify(second)}, text: 'edited in app' })).message`)).includes('수정'), '앱에서 고치기 실패');
  ok(await js(`return (await (await fetch('/api/docs/file?p=' + encodeURIComponent(${JSON.stringify(second)}))).text()) === 'edited in app'`), '고친 내용이 아님');
  const bad = await js(`try { await api('/api/docs/upload', { kind: 'resume', name: 'x.exe', data: 'aGk=' }); return 'ok' } catch (e) { return e.message }`);
  ok(bad !== 'ok', '아무 파일이나 올라감');
  await open('docs'); await js(`await new Promise(r=>setTimeout(r,600))`);
  ok(await js(`const b=[...document.querySelectorAll('.dc-base button')].find(b=>b.textContent==='업데이트하기'); if(!b) return false; b.click(); const d=document.querySelector('dialog[open]'); const r=!!(d && d.querySelector('input[type=file]') && d.querySelector('input[type=text]')); d && d.close(); return r`), '업데이트 창에 파일과 이름 칸이 없음');
  ok(await js(`const b=[...document.querySelectorAll('.vt-node button')].find(b=>b.textContent==='상세보기'); b.click(); await new Promise(r=>setTimeout(r,900)); const d=document.querySelector('dialog[open] .dl'); const t=d?d.textContent:''; document.querySelector('dialog[open]').close(); return t.length>0 && !/(^|\\n)#{1,6} |\\*\\*/.test(t)`), '상세보기에 기호가 보임');
});

await test('등록을 취소하면 붙여넣은 글이 남고, 등록하면 비워진다', async () => {
  await size(1360, 850); await open();
  const text = '[취소랩스] 서버 개발자 채용\n접수 마감: 2099년 12월 31일 18:00';
  await paste(text);
  await js(`[...document.querySelectorAll('dialog[open] button')].find(b=>b.textContent==='취소').click()`);
  ok(await js(`return document.querySelector('#intakeText').value`) === text, '취소했는데 원문이 사라짐');
  await paste(text); await js(confirm);
  ok(await js(`return document.querySelector('#intakeText').value === '' && document.querySelector('#intakeBtn').disabled`), '등록했는데 원문이 남음');
});

await test('상시모집을 체크하면 마감일 대신 상시모집으로 저장되고 타임라인에도 보인다', async () => {
  await open();
  await js(`Manual.open({ company: '상시랩스', role: '백엔드', deadline_date: '2099-12-30' }); document.querySelector('dialog[open] input[type=checkbox]').click();`);
  ok(await js(`return document.querySelector('dialog[open] input[type=date]').disabled`), '마감일 칸이 그대로 열려 있음');
  await js(confirm);
  ok(await js(`const d=Job.postings().find(p=>p.company==='상시랩스').deadline; return !!(d.long && d.rolling)`), '체크가 무시됨');
  await open('posts'); await js(`document.querySelector('[data-view=timeline]').click(); await new Promise(r=>setTimeout(r,300));`);
  ok(await js(`return document.querySelector('#timeline .wk-rest').textContent.includes('상시랩스')`), '타임라인에 상시모집이 없음');
  await js(`document.querySelector('[data-view=board]').click()`);
});

await test('붙여넣은 문항으로 연 자소서 창은 그 문항끼리 오간다', async () => {
  await open('posts');
  const r = await js(`const p=Job.postings()[0], d={ folder:'ui-questions', questions:[{ title:'메모', question:'문항 확인 필요' }] };
    await api('/api/essay/save', { key:'q:ui-questions', questions:['첫 문항이에요','둘째 문항이에요'] });
    const box=Detail.questions(p, d); document.body.append(box); await new Promise(r=>setTimeout(r,600));
    box.querySelectorAll('.pd-assemble')[1].click(); await new Promise(r=>setTimeout(r,900));
    const dlg=document.querySelector('.dlg-essay[open]'), tabs=dlg.querySelectorAll('.es-qs button'), q=()=>dlg.querySelector('.es-q').textContent;
    const on=[...tabs].findIndex(t=>t.getAttribute('aria-selected')==='true'), before=q(); tabs[0].click(); await new Promise(r=>setTimeout(r,500));
    const after=q(); dlg.close(); box.remove(); return [tabs.length, on, before, after]`);
  ok(r[0] === 2 && r[1] === 1 && r[2].includes('둘째') && r[3].includes('첫'), `탭과 문항 ${r}`);
});

await test('고치던 서류는 닫기 전에 물어본다', async () => {
  await size(1360, 850); await open('docs');
  const r = await js(`const w=ms=>new Promise(r=>setTimeout(r,ms));
    await api('/api/docs/upload', { kind:'resume', name:'r.md', data: btoa('# resume\\nfirst line') }); await App.reload('job'); await w(500);
    const a=document.createElement('a'); a.href='/doc?p='+encodeURIComponent('01_portfolio/마스터_이력서.md'); document.body.append(a); a.click(); await w(600); a.remove();
    const doc=document.querySelector('.dlg-doc'); doc.querySelector('.dlg-doc-edit').click(); const line=doc.querySelector('[contenteditable]'); line.textContent='changed'; line.dispatchEvent(new Event('input'));
    const btn=(root,t)=>[...root.querySelectorAll('button')].find(b=>b.textContent===t);
    btn(doc,'닫기').click(); await w(200); const asked=!!document.querySelector('.dlg-leave[open]'); btn(document.querySelector('.dlg-leave'),'계속 고치기').click(); await w(200);
    const kept=doc.open; btn(doc,'닫기').click(); await w(200); btn(document.querySelector('.dlg-leave'),'닫기').click(); await w(200);
    return [asked, kept, document.querySelectorAll('dialog[open]').length]`);
  ok(r[0] && r[1] && r[2] === 0, `확인창 ${r}`);
});

await test('서류를 고치고 저장하면 고친 글이 남는다', async () => {
  await size(1360, 850); await open('docs');
  const r = await js(`const w=ms=>new Promise(r=>setTimeout(r,ms));
    await api('/api/docs/upload', { kind:'resume', name:'r.md', data: btoa('# resume\\nfirst line') }); await App.reload('job'); await w(500);
    const a=document.createElement('a'); a.href='/doc?p='+encodeURIComponent('01_portfolio/마스터_이력서.md'); document.body.append(a); a.click(); await w(600); a.remove();
    const doc=document.querySelector('.dlg-doc'), edit=doc.querySelector('.dlg-doc-edit'); edit.click(); const line=doc.querySelector('[contenteditable]'); line.textContent='changed'; line.dispatchEvent(new Event('input'));
    edit.click(); await w(900);
    return (await (await fetch('/doc?p='+encodeURIComponent('01_portfolio/마스터_이력서.md'))).text())`);
  ok(r.includes('changed'), `저장한 글 ${r}`);
});

await test('파일을 여러 개 놓으면 올리지 않고 알려 준다', async () => {
  await size(1360, 850); await open('docs');
  const r = await js(`const dt=new DataTransfer(); dt.items.add(new File(['a'],'resume.md')); dt.items.add(new File(['b'],'portfolio.md'));
    document.body.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:dt})); await new Promise(r=>setTimeout(r,500));
    return [document.querySelectorAll('dialog[open]').length, document.body.textContent.includes('한 번에 하나만')]`);
  ok(r[0] === 0 && r[1], `끌어 놓기 ${r}`);
});

await test('무료 분석을 다 쓰면 확인 버튼 하나짜리 창이 뜬다', async () => {
  await open();
  const r = await js(`toast('오늘 무료 분석 3번을 다 썼어요', { error: true }); await new Promise(r=>setTimeout(r,200));
    const d=document.querySelector('.dlg-usedup[open]'), n=d?[...d.querySelectorAll('button')].map(b=>b.textContent):[]; const t=d?.querySelector('p').textContent;
    d?.querySelector('button').click(); await new Promise(r=>setTimeout(r,200));
    return [n.join(), t, !!document.querySelector('.dlg-usedup')]`);
  ok(r[0] === '확인' && r[1].includes('내 키를 넣어') && !r[2], `안내 창 ${r}`);
});

await test('가이드의 서류 보기는 어느 화면에서든 서류로 간다', async () => {
  await size(1360, 850); await open(); await js(`location.hash='#/calendar'`); await sleep(400);
  const r = await js(`const w=ms=>new Promise(r=>setTimeout(r,ms)); Guide.open(); await w(600);
    [...document.querySelectorAll('dialog[open] button')].find(b=>b.textContent==='서류 보기').click(); await w(500); return location.hash`);
  ok(r === '#/job/docs', `이동 ${r}`);
});

await test('직접 등록한 공고는 메뉴에서 삭제할 수 있고 긴 본문도 받는다', async () => {
  await open('posts');
  const r = await js(`const w=ms=>new Promise(r=>setTimeout(r,ms));
    await api('/api/posting/add', { company:'지울회사', role:'백엔드' }); await App.reload('job'); await w(500);
    [...document.querySelectorAll('[aria-label="지울회사 처리"]')][0].click(); await w(200);
    [...document.querySelectorAll('#rowMenu button')].find(b=>b.textContent==='공고 삭제').click(); await w(200);
    [...document.querySelectorAll('.dlg-remove button')].find(b=>b.textContent==='삭제').click(); await w(900);
    const long = await api('/api/posting/parse', { text: '회사 채용 '.repeat(16000) });
    return [Job.postings().some(p=>p.company==='지울회사'), !!long]`);
  ok(!r[0] && r[1], `삭제 ${r}`);
});

await test('AI 없이 조립한 자소서를 복사하고 줄바꿈도 센다', async () => {
  await size(1360, 850); await open('posts'); await js(`Detail.open(Job.postings().find(p=>p.doc && !p.deadline.long) || Job.postings().find(p=>p.doc)); await new Promise(r=>setTimeout(r,800)); document.querySelector('.pd-assemble').click(); await new Promise(r=>setTimeout(r,900))`);
  const r = await js(`const w=ms=>new Promise(r=>setTimeout(r,ms)); const own=[...document.querySelectorAll('button')].find(b=>b.textContent==='직접 작성하기'); own.click(); await w(300);
    const a=document.querySelector('.es-paper textarea'); a.value='가\\n나'; a.dispatchEvent(new Event('input')); await w(300);
    let copied=''; navigator.clipboard.writeText=async t=>{copied=t}; const b=document.querySelector('.es-btn-copy'); const off=b.disabled; b.click(); await w(300);
    return [off, copied.includes('가\\n나'), document.querySelector('.es-paper textarea, .es-paper .es-para') ? document.body.textContent.includes('3자') : false]`);
  ok(!r[0] && r[1] && r[2], `복사 ${r}`);
});

await test('어두운 모드에서 고른 메뉴 글자가 바탕과 구분된다', async () => {
  await open();
  const r = await js(`setTheme('dark'); await new Promise(r=>setTimeout(r,300)); const s=getComputedStyle(document.querySelector('.sidebar .nav-item.active')); const out=[s.color, s.backgroundColor]; setTheme('light'); return out`);
  ok(r[0] !== r[1] && r[0] === 'rgb(0, 0, 0)', `색 ${r}`);
});

await test('분석 문서가 없는 공고에서 분석을 시작할 수 있다', async () => {
  await open('posts');
  const r = await js(`const w=ms=>new Promise(r=>setTimeout(r,ms)); const real=fetch; window.fetch=(u,o)=>String(u)==='/api/intake'?Promise.resolve(new Response(JSON.stringify({deepAvailable:true,provider:{mode:'claude-code',connected:true}}))):real(u,o);
    Detail.open(Job.postings().find(p=>!p.doc)); await w(600); [...document.querySelectorAll('.pd-tabs .sgb')].find(b=>b.textContent.includes('분석')).click(); await w(600);
    const found=[...document.querySelectorAll('button')].some(b=>b.textContent==='분석하기'); window.fetch=real; return found`);
  ok(r, '분석하기 버튼이 없다');
});

await test('처리하지 못한 오류는 창 하나로 알린다', async () => {
  await open();
  const n = await js(`window.dispatchEvent(new ErrorEvent('error',{message:'x'})); window.dispatchEvent(new ErrorEvent('error',{message:'y'})); await new Promise(r=>setTimeout(r,400)); const n=document.querySelectorAll('.dlg-crash').length; document.querySelector('.dlg-crash button').click(); return [n, document.querySelectorAll('.dlg-crash').length]`);
  ok(n[0] === 1, `창 ${n}`);
});

await test('달을 넘기면 아래 상세도 그 달이 된다', async () => {
  await open(); await js(`location.hash='#/calendar'`); await sleep(500);
  await js(`document.querySelector('#page-calendar [aria-label="다음 달"]').click()`);
  const r = await js(`const m=Number(document.querySelector('#page-calendar .week-nav .label').textContent.split('년 ')[1].replace('월',''));
    return [m, document.querySelectorAll('#page-calendar .card')[1].querySelector('h2,h3').textContent]`);
  ok(r[1].startsWith(`${r[0]}/`) || r[1].startsWith(`${r[0]}월`), `달 ${r}`);
});

await test('검색은 단계와 마감일로도 되고 잘리지 않는다', async () => {
  await open();
  const r = await js(`const q=document.querySelector('#q'); const find=async (v)=>{q.value=v; q.dispatchEvent(new Event('input')); await new Promise(r=>setTimeout(r,100)); return [...document.querySelectorAll('#searchPop .pop-row:not(.cmd)')].length;};
    const all=Job.postings().filter(p=>p._stage!==Job.DROPPED), p=all.find(x=>x.deadline.date && !x.deadline.rolling), [,m,d]=p.deadline.date.split('-').map(Number);
    const sent=all.filter(x=>x._stage==='submitted').length, bySent=await find(Job.stageLabel('submitted')), byDate=await find(m+'월 '+d+'일');
    for (let i=0;i<20;i++) await api('/api/posting/add', { company:'많은회사'+i, role:'백엔드' }); await App.reload('job');
    const many=await find('많은회사'); q.value=''; return [sent, bySent, byDate, many]`);
  ok(r[1] >= r[0] && r[0] > 0 && r[2] > 0 && r[3] === 20, `검색 ${r}`);
});

await test('상세를 다시 열면 그사이 바뀐 내용이 보인다', async () => {
  await open();
  const r = await js(`const w=ms=>new Promise(r=>setTimeout(r,ms)); const p=Job.postings().find(x=>x.doc); const real=window.fetch; let n=0;
    window.fetch=async (u,o)=>{ if(!String(u).startsWith('/api/posting?')) return real(u,o); const res=await real(u,o), d=await res.json(); d.info=['확인값: '+(++n)+'번']; return new Response(JSON.stringify(d), { status: 200 }); };
    Detail.open(p); await w(600); Detail.close(); Detail.open(p); await w(600); const t=document.querySelector('#pdPanel').textContent; Detail.close(); window.fetch=real; return [n, t.includes('2번')]`);
  ok(r[0] === 2 && r[1], `상세 ${r}`);
});

await test('켜 둔 채 날짜가 지나면 화면이 따라간다', async () => {
  await open();
  const r = await js(`const before=document.querySelector('#pageSub').textContent; const Real=Date;
    window.Date=class extends Real { constructor(...a){ super(...(a.length?a:[Real.now()+3*864e5])); } static now(){ return Real.now()+3*864e5; } };
    await new Promise(r=>setTimeout(r,4200)); await App.reload(null,{auto:true}); const after=document.querySelector('#pageSub').textContent; window.Date=Real; return [before, after]`);
  ok(r[0] !== r[1], `날짜 ${r}`);
});

console.log(`\n${total}개 중 ${total - failed}개 통과`);
chrome.kill();
process.exit(failed ? 1 : 0);
