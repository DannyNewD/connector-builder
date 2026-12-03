// Dependency-free preflight: no login, model request, state reset, or carrier lookup.
import {readFile, mkdir, open, unlink} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {resolve, join} from 'node:path';
import {createServer} from 'node:net';
import http from 'node:http';
import https from 'node:https';
import {spawn, execFile} from 'node:child_process';
import {freemem, release} from 'node:os';
import {randomUUID} from 'node:crypto';

const root = fileURLToPath(new URL('../', import.meta.url));
process.chdir(root); // Match npm run up, including relative DATA_DIR.
let failures = 0;
function report(ok, label, fix = '') {
  if (!ok) failures++;
  console.log(`${ok ? '✓' : '✗'} ${label}${ok ? '' : ` — ${fix}`}`);
}
const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
const version = process.versions.node.split('.').map(Number);
const supported = version[0] >= 24;
report(supported, `Node.js ${process.versions.node} (required ${pkg.engines.node})`, 'Встановіть Node.js 24 або новіший з https://nodejs.org/ (рекомендована LTS: .nvmrc); відкрийте новий термінал.');
if (!supported) process.exit(1); // Before importing TypeScript or using newer Node APIs.

// Bound total request time (including DNS/TLS); never read a carrier response body.
function request(url, method = 'HEAD', json = false, timeout = 6000) {
  return new Promise((resolveRequest, reject) => {
    let timer;
    const req = (url.startsWith('https:') ? https : http).request(url, {method, headers: {'User-Agent': 'Connector-Builder-Doctor/1.0'}}, res => {
      if (!json) { clearTimeout(timer); res.destroy(); resolveRequest({status: res.statusCode}); return; }
      let body = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { body += chunk; if (body.length > 16384) req.destroy(new Error('response too large')); });
      res.on('error', error => { clearTimeout(timer); reject(error); });
      res.on('end', () => { clearTimeout(timer); try { resolveRequest({status: res.statusCode, data: JSON.parse(body)}); } catch { reject(new Error('not JSON')); } });
    });
    timer = setTimeout(() => req.destroy(new Error('timeout')), timeout);
    req.on('error', error => { clearTimeout(timer); reject(error); });
    req.end();
  });
}

async function portCheck(port) {
  const result = await new Promise(done => {
    const server = createServer();
    server.once('error', error => done(error.code));
    server.listen(port, '127.0.0.1', () => server.close(() => done('free')));
  });
  if (result === 'free') { report(true, `Порт ${port} вільний; URL http://127.0.0.1:${port}`); return; }
  if (result === 'EADDRINUSE') {
    try {
      const runtime = await request(`http://127.0.0.1:${port}/api/runtime`, 'GET', true, 1500);
      const provider = await request(`http://127.0.0.1:${port}/api/provider`, 'GET', true, 1500);
      if (runtime.status === 200 && Number.isInteger(runtime.data?.pid) && provider.status === 200 && typeof provider.data?.available === 'boolean') {
        report(true, `Connector Builder вже відповідає на http://127.0.0.1:${port} (PID ${runtime.data.pid}); npm run status`);
        return;
      }
    } catch { /* Another application, or an unresponsive server. */ }
  }
  const next = port < 65535 ? port + 1 : 4317;
  report(false, `Порт ${port}: ${result}`, `Перевірте npm run status; оберіть інший PORT, наприклад ${next}, і повторіть doctor/up (PowerShell: $env:PORT='${next}'; macOS/Linux: PORT=${next} npm run up). Не зупиняйте чужий процес.`);
}

// Kill the status probe's process tree on timeout, including npm CLI wrappers.
function authStatus(cli, args) {
  return new Promise(done => {
    const env = {...process.env}; delete env.CLAUDECODE;
    const child = spawn(cli.command, [...cli.prefix, ...args], {env, cwd: root, shell: false, windowsHide: true, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe']});
    let output = '', timedOut = false;
    const collect = chunk => { output = (output + chunk).slice(-16384); };
    child.stdout.on('data', collect); child.stderr.on('data', collect);
    const timer = setTimeout(() => {
      timedOut = true;
      if (process.platform === 'win32' && child.pid) {
        execFile('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], {windowsHide: true, timeout: 3000}, () => child.kill());
      } else {
        try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); }
      }
    }, 12000);
    child.once('error', () => { clearTimeout(timer); done({code: -1, output: '', timedOut}); });
    child.once('close', code => { clearTimeout(timer); done({code, output, timedOut}); });
  });
}

for (const name of Object.keys(pkg.dependencies)) {
  try {
    await import(name === '@modelcontextprotocol/sdk' ? '@modelcontextprotocol/sdk/server/mcp.js' : name);
    report(true, `Залежність ${name} завантажується`);
  } catch {
    report(false, `Залежність ${name} відсутня або несумісна`, 'Виконайте npm ci у цій папці; для proxy/lockfile див. TROUBLESHOOTING.md.');
  }
}
const port = Number(process.env.PORT || 4317);
if (Number.isInteger(port) && port > 0 && port <= 65535) await portCheck(port);
else report(false, 'Некоректний PORT', 'Вкажіть ціле число 1–65535 (типово 4317).');

const {cliCommand, providerInfo} = await import('../src/provider.ts');
let selected;
try { selected = providerInfo().provider; report(selected !== 'none', `Обраний LLM: ${selected}`, 'Встановіть Codex: npm install -g @openai/codex, або Claude: https://code.claude.com/docs/en/setup; перевірте PATH і відкрийте новий термінал.'); }
catch { report(false, 'Некоректний LLM_PROVIDER', 'Вкажіть codex або claude; видаліть застаріле перевизначення середовища.'); }
if (selected === 'custom') report(false, 'Custom LLM: автоматична перевірка входу недоступна', 'Перевірте LLM_COMMAND/LLM_ARGS вручну або приберіть їх для стандартного CLI; doctor не запускає custom-команди.');
for (const name of ['codex', 'claude']) {
  const cli = cliCommand(name);
  if (!cli) {
    if (selected === name) report(false, `${name} відсутній на PATH`, 'Перевстановіть CLI за офіційною інструкцією; перезапустіть термінал і сервер.');
    else console.log(`  ${name}: не знайдено (достатньо одного CLI).`);
    continue;
  }
  console.log(`  ${name}: ${cli.command}${cli.prefix.length ? ` ${JSON.stringify(cli.prefix)}` : ''}`);
  const result = await authStatus(cli, name === 'codex' ? ['login', 'status'] : ['auth', 'status']);
  // Codex transport forces ChatGPT login; an API-key login is insufficient here.
  const authenticated = result.code === 0 && !result.timedOut && (name !== 'codex' || /ChatGPT/i.test(result.output));
  report(authenticated, `${name}: ${authenticated ? 'вхід підтверджено' : result.timedOut ? 'status timeout (12 с)' : 'вхід не підтверджено'}`, name === 'codex' ? 'Виконайте codex login з ChatGPT у звичайному терміналі; потім codex login status. Для timeout перевірте VPN/антивірус; див. TROUBLESHOOTING.md.' : 'Запустіть claude і виконайте вхід (/login); потім claude auth status. Якщо status не підтримується, оновіть CLI; для timeout перевірте VPN/антивірус.');
}

// Same bundled source hosts as runtime; no tracking payload, POST, or redirects.
const hosts = new Set();
for (const id of ['yangming', 'yangming-html', 'one', 'thpa']) {
  try { hosts.add(new URL(JSON.parse(await readFile(join(root, 'fixtures', `${id}.json`), 'utf8')).url).hostname); }
  catch { report(false, `Fixture ${id} відсутній/пошкоджений`, 'Повторно розпакуйте повний ZIP (разом із fixtures).'); }
}
await Promise.all([...hosts].map(async host => {
  try {
    let response = await request(`https://${host}/`);
    if (response.status === 405 || response.status === 501) response = await request(`https://${host}/`, 'GET');
    report(response.status >= 200 && response.status < 400 || response.status === 404, `${host}: HTTPS ${response.status} (лише корінь host)`, 'Перевірте сайт у браузері, firewall/VPN/proxy; 403/429 — обмеження перевізника, зачекайте. Записане демо доступне; це не доказ помилки парсера.');
  } catch (error) {
    const code = error.code || error.message;
    report(false, `${host}: ${code}`, 'Перевірте DNS/firewall/VPN та довірений корпоративний CA; probes використовують прямий HTTPS. Див. TROUBLESHOOTING.md; записане демо доступне.');
  }
}));

for (const [label, directory] of [['DATA_DIR', resolve(root, process.env.DATA_DIR || 'data')], ['logs', join(root, 'logs')]]) {
  const probe = join(directory, `.doctor-${randomUUID()}`);
  try {
    await mkdir(directory, {recursive: true});
    const file = await open(probe, 'wx');
    try { await file.writeFile('doctor'); } finally { await file.close(); }
    await unlink(probe);
    report(true, `${label} доступний для запису: ${directory}`);
  } catch {
    await unlink(probe).catch(() => {});
    report(false, `${label} недоступний для запису: ${directory}`, 'Перемістіть проєкт у власну локальну папку або задайте доступний DATA_DIR; перевірте вільне місце й антивірус.');
  }
}
report(freemem() >= 512 * 1024 * 1024, `Вільна RAM: ${Math.round(freemem() / 1024 / 1024)} MiB (орієнтир 512 MiB)`, 'Закрийте зайві програми або додайте RAM/swap; виконуйте один build за раз.');
if (/microsoft/i.test(release())) console.log('  WSL: Node, npm, CLI та login мають бути в тому самому Linux-середовищі; зупинка WSL зупинить сервер.');
console.log(`\n${failures ? `Знайдено проблем: ${failures}. Усуньте ✗ і повторіть doctor; CLI потрібен для AI, carrier HTTPS — лише для live.` : 'Готово. Виконайте npm run up, потім відкрийте URL вище.'}\nStatus не перевіряє квоту/дійсність токена онлайн; HTTPS host check не гарантує доступність tracking API. TROUBLESHOOTING.md містить подальші кроки.`);
process.exitCode = failures ? 1 : 0;
