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

await test('상태 칸의 숫자와 목록 줄 수가 같다', async () => {
  await open('posts');
  const r = await js(`const rows=()=>document.querySelectorAll('#rows .who-open').length, all=rows(); const boxes=[...document.querySelectorAll('.ft')].map(b=>Number(b.querySelector('b').textContent)); const got=[];
    for (let i=0;i<boxes.length;i++){ document.querySelectorAll('.ft')[i].click(); await new Promise(r=>setTimeout(r,200)); got.push(rows()); }
    document.querySelector('.ft-all').click(); await new Promise(r=>setTimeout(r,200)); return {all, boxes, got, back: rows()}`);
  ok(r.boxes.join() === r.got.join(), `칸 ${r.boxes} 목록 ${r.got}`);
  ok(r.boxes.reduce((a, b) => a + b, 0) === r.all && r.back === r.all, `합 ${r.boxes} 전체 ${r.all} 복귀 ${r.back}`);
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

await test('빈 칸에서 등록하기를 누르면 아무 일도 없다', async () => {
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
  const before = await js(`return Number([...document.querySelectorAll('.ft')].find(b=>b.querySelector('span').textContent==='제출').querySelector('b').textContent)`);
  await open('now');
  await js(`[...document.querySelectorAll('button')].find(b=>b.offsetParent && b.textContent.trim()==='제출 완료').click(); await new Promise(r=>setTimeout(r,900));`);
  await js(confirm);
  await open('posts');
  const after = await js(`return Number([...document.querySelectorAll('.ft')].find(b=>b.querySelector('span').textContent==='제출').querySelector('b').textContent)`);
  ok(after === before + 1, `제출 칸 ${before} -> ${after}`);
});

await test('리포트 그래프 세 개가 그려진다', async () => {
  await open('report'); await sleep(800);
  const r = await js(`return [document.querySelectorAll('.rp-col').length, document.querySelectorAll('.rp-dotrow').length, document.querySelectorAll('.fn-row').length]`);
  ok(r.every((n) => n > 0), `월별 ${r[0]} 경험 ${r[1]} 흐름 ${r[2]}`);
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
  const r = await js(`const a=document.querySelector('.desk-main .dk-list').getBoundingClientRect(), b=document.querySelector('.desk-side').getBoundingClientRect(); return [Math.round(a.height), Math.round(b.top-a.bottom)]`);
  await size(1360, 850);
  ok(r[0] > 150 && r[1] >= 0, `목록 높이 ${r[0]}, 상세와의 간격 ${r[1]}`);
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
  const openEssay = async () => { await open('posts'); await js(`document.querySelector('#rows .who-open').click(); ${wait} document.querySelector('.pd-assemble').click(); ${wait}`); };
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
  ok(await js(`const a=document.querySelector('a[href^="/doc?"]'); if(!a) return false; a.click(); await new Promise(r=>setTimeout(r,900)); const d=document.querySelector('.dlg-doc'); return !!d && d.querySelector('.md').textContent.length>20`), '문서 창이 안 열림');
  if (process.env.SHOT) writeFileSync(process.env.SHOT, Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).result.data, 'base64'));
  ok(await tabs() === before, '새 창이 열림');
});

await test('서류의 공고용 목록은 넓은 창에서 두 단이다', async () => {
  await size(1360, 850); await open('docs'); await sleep(900);
  const r = await js(`const g=document.querySelector('.dc-two'); if(!g) return null; g.scrollIntoView(); return [getComputedStyle(g).gridTemplateColumns.split(' ').length, /[0-9]+개/.test(g.textContent)]`);
  ok(r && r[0] === 2 && !r[1], `열 수와 개수 표시 ${r}`);
  if (process.env.SHOT) writeFileSync(process.env.SHOT, Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).result.data, 'base64'));
});

await test('처음 켜면 화면 위에 안내가 뜨고 확인하면 다시 안 뜬다', async () => {
  for (const [w, h] of [[980, 640], [1360, 850]]) {
    await size(w, h); await open();
    await js(`Guide.tour(); await new Promise(r=>setTimeout(r,400));`);
    const r = await js(`const tips=[...document.querySelectorAll('.tr-tip')].map(e=>e.getBoundingClientRect()), f=document.querySelector('.tr-foot').getBoundingClientRect();
      const hit=(a,b)=>a.left<b.right&&b.left<a.right&&a.top<b.bottom&&b.top<a.bottom;
      return [tips.length, tips.every(t=>t.left>=0&&t.right<=innerWidth&&t.top>=0&&t.bottom<=innerHeight), tips.some((t,i)=>hit(t,f)||tips.slice(i+1).some(u=>hit(t,u)))]`);
    ok(r[0] === 3 && r[1] && !r[2], `${w}px 설명 ${r[0]}개, 화면 안 ${r[1]}, 겹침 ${r[2]}`);
    if (process.env.SHOT) writeFileSync(process.env.SHOT.replace('.png', `_${w}.png`), Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).result.data, 'base64'));
    await js(`document.querySelector('.tr-ok').click(); await new Promise(r=>setTimeout(r,200));`);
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

await test('회사·직무·마감일을 안 채우면 등록되지 않는다', async () => {
  await size(1360, 850); await open('now');
  await js(`Manual.open({ company: '필수값테스트', role: '백엔드' }); await new Promise(r=>setTimeout(r,200)); [...document.querySelectorAll('dialog[open] button')].find(b=>b.textContent==='등록').click(); await new Promise(r=>setTimeout(r,500));`);
  ok(await js(`return !!document.querySelector('dialog[open] [role=alert]').textContent.includes('마감일')`), '마감일 없이 지나감');
  await js(`document.querySelector('dialog[open] input[type=checkbox]').click(); [...document.querySelectorAll('dialog[open] button')].find(b=>b.textContent==='등록').click(); await new Promise(r=>setTimeout(r,1200));`);
  ok(await js(`return !document.querySelector('dialog[open]') && Job.postings().some(p=>p.company==='필수값테스트')`), '상시채용으로 등록 안 됨');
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
  ok((await js(`return (await api('/api/docs/save', { path: ${JSON.stringify(second)}, text: 'edited in app' })).message`)) === '저장했어요', '앱에서 고치기 실패');
  ok(await js(`return (await (await fetch('/api/docs/file?p=' + encodeURIComponent(${JSON.stringify(second)}))).text()) === 'edited in app'`), '고친 내용이 아님');
  const bad = await js(`try { await api('/api/docs/upload', { kind: 'resume', name: 'x.exe', data: 'aGk=' }); return 'ok' } catch (e) { return e.message }`);
  ok(bad !== 'ok', '아무 파일이나 올라감');
  await open('docs'); await js(`await new Promise(r=>setTimeout(r,600))`);
  ok(await js(`return [...document.querySelectorAll('.dc-base input[type=file]')].length > 0`), '새 파일 올리기 버튼 없음');
});

console.log(`\n${total}개 중 ${total - failed}개 통과`);
chrome.kill();
process.exit(failed ? 1 : 0);
