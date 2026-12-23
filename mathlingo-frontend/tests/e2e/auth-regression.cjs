// Регрессия авторизации и шапки (NAV-001…007, AVT-001…010) — то, что
// чинилось в BUG-001/BUG-002; после i18n и cookie-баннера должно работать
// так же. Ожидает русский интерфейс (подписи вида «Меню профиля»).
const { BASE, USERS, sleep, launch, presetStorage, reporter } = require('./lib.cjs');
const LEGACY = ['mathlingo_user_data', 'mathlingo_update_lock', 'user_id', 'user_username', 'user_email', 'user_avatar_id', 'mathlingo_auth_token', 'userId', 'username'];

(async () => {
  const b = await launch();
  const r = reporter('auth-regression');
  const ctx = await b.createBrowserContext();
  const p = await ctx.newPage(); await p.setViewport({ width: 1440, height: 900 });
  await presetStorage(p, { locale: 'ru', theme: 'light' });
  const csp = []; p.on('console', m => { if (/Content Security Policy/i.test(m.text())) csp.push(m.text()); });
  let me = 0; let slow = 0; let hits = [];
  await p.setRequestInterception(true);
  p.on('request', async q => { const u = new URL(q.url()); if (u.pathname === '/api/me') { me++; if (slow) await sleep(slow); }
    if (u.pathname.startsWith('/avatars/')) hits.push(u.pathname); q.continue(); });
  const st = () => p.evaluate(() => { const btn = document.querySelector('nav button[aria-label="Меню профиля"]');
    const logo = document.querySelector('nav [data-testid="brand-logo"]');
    const img = btn?.querySelector('img');
    return { path: location.pathname, logo: logo.getAttribute('href'), img: img?.getAttribute('src') || null,
      imgLoaded: img ? img.complete && img.naturalWidth > 0 : null, txt: btn && !img ? btn.innerText.trim() : null,
      skeleton: !!document.querySelector('nav .animate-pulse'), loginLink: !!document.querySelector('nav a[href="/login"]') }; });
  const clickLogo = async () => { await p.click('nav [data-testid="brand-logo"]'); await sleep(600); };
  async function loginUi(email, pw) {
    await p.goto(BASE + '/login', { waitUntil: 'domcontentloaded' }); await p.waitForSelector('input[name="email"]');
    await p.type('input[name="email"]', email); await p.type('input[name="password"]', pw);
    me = 0; await p.click('button[type="submit"]'); await p.waitForFunction(() => location.pathname === '/dashboard', { timeout: 15000 }); await sleep(800);
  }
  const logout = async () => { await p.goto(BASE + '/logout', { waitUntil: 'domcontentloaded' }); await p.waitForFunction(() => location.pathname === '/login'); await sleep(500); };

  // NAV-001
  await p.goto(BASE + '/', { waitUntil: 'networkidle0' }); await clickLogo(); let s = await st(); r.ok('NAV-001 гость → /', s.path === '/' && s.logo === '/', JSON.stringify(s));
  // AVT-001 + timeline на медленном /api/me
  slow = 1500; await p.goto(BASE + '/login', { waitUntil: 'domcontentloaded' }); await p.waitForSelector('input[name="email"]');
  await p.type('input[name="email"]', USERS.alice.email); await p.type('input[name="password"]', USERS.alice.password);
  me = 0; await p.click('button[type="submit"]'); const seen = []; const t0 = Date.now();
  while (Date.now() - t0 < 4000) { const x = await st(); const k = `${x.path} img=${x.img} txt=${x.txt} sk=${x.skeleton}`; if (seen[seen.length-1] !== k) seen.push(k); await sleep(50); }
  slow = 0; s = await st();
  r.ok('AVT-001 аватар сразу после входа', s.path === '/dashboard' && s.img === '/avatars/5.png' && s.imgLoaded, JSON.stringify(s));
  r.ok('AVT-001 без заглушки «П» по ходу входа', !seen.some(k => k.includes('txt=П')), seen.join(' | '));
  r.ok('AVT-001 /api/me за вход', me === 1, `x${me}`);
  // NAV-002/003, AVT-010
  await p.goto(BASE + '/dashboard', { waitUntil: 'networkidle0' }).catch(()=>{}); // ensure stable
  await p.click('nav a[href="/games"]'); await sleep(600); s = await st(); r.ok('AVT-010 аватар при переходе по страницам', s.path === '/games' && s.img === '/avatars/5.png', JSON.stringify(s));
  await clickLogo(); s = await st(); r.ok('NAV-003 со страницы приложения → /dashboard', s.path === '/dashboard', JSON.stringify(s));
  await p.goto(BASE + '/', { waitUntil: 'domcontentloaded' }); await sleep(1200); await clickLogo(); s = await st(); r.ok('NAV-002 вошедший → /dashboard', s.path === '/dashboard', JSON.stringify(s));
  // AVT-005
  await p.reload({ waitUntil: 'domcontentloaded' }); await sleep(1200); s = await st(); r.ok('AVT-005 F5 на /dashboard', s.img === '/avatars/5.png' && s.imgLoaded, JSON.stringify(s));
  // NAV-005 / AVT-003: медленный /api/me при загрузке
  slow = 2000; await p.goto(BASE + '/games', { waitUntil: 'domcontentloaded' }); await sleep(300); s = await st();
  r.ok('AVT-003 скелетон во время загрузки', s.skeleton && !s.loginLink && !s.img && !s.txt, JSON.stringify(s));
  await p.click('nav [data-testid="brand-logo"]'); await sleep(200); s = await st(); r.ok('NAV-005 клик во время проверки сессии не уводит', s.path === '/games', JSON.stringify(s));
  await sleep(2500); slow = 0; s = await st(); r.ok('NAV-005 после проверки → /dashboard', s.logo === '/dashboard', JSON.stringify(s));
  // NAV-007 мобильный
  await p.setViewport({ width: 375, height: 812 }); await p.goto(BASE + '/games', { waitUntil: 'domcontentloaded' }); await sleep(1200);
  await clickLogo(); s = await st(); r.ok('NAV-007 мобильный 375px → /dashboard', s.path === '/dashboard', JSON.stringify(s));
  await p.setViewport({ width: 1440, height: 900 });
  // AVT-008 / AVT-009 через реальный PUT с CSRF (тот же axios-инстанс)
  const put = (body) => p.evaluate(async (body) => {
    const m = await fetch('/api/me', { credentials: 'include' }); const tok = m.headers.get('X-CSRF-Token');
    const r = await fetch('/api/me/update', { method: 'PUT', credentials: 'include', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': tok }, body: JSON.stringify(body) }); return r.status; }, body);
  await p.goto(BASE + '/profile/settings', { waitUntil: 'domcontentloaded' }); await sleep(1500);
  // через UI: выбрать аватар 7 и сохранить
  await p.evaluate(() => { const b = [...document.querySelectorAll('main button[type=button]')].find(x => /аватар/i.test(x.innerText)); b && b.click(); }); await sleep(400);
  const picked = await p.evaluate(() => { const img = [...document.querySelectorAll('main img, img')].find(i => i.getAttribute('src') === '/avatars/7.png'); if (!img) return false; (img.closest('button') || img).click(); return true; });
  await sleep(300);
  const saved = await p.evaluate(() => { const b = [...document.querySelectorAll('button')].find(x => /Сохранить/.test(x.innerText)); if (!b) return false; b.click(); return true; });
  await sleep(2000); s = await st(); r.ok('AVT-008 смена аватара в UI видна в шапке', picked && saved && s.img === '/avatars/7.png', JSON.stringify({ picked, saved, ...s }));
  const code = await put({ avatarId: null }); await p.goto(BASE + '/dashboard', { waitUntil: 'domcontentloaded' }); await sleep(1200); s = await st();
  r.ok('AVT-009 снятый аватар → инициал', code === 200 && !s.img && s.txt === 'A', JSON.stringify({ code, ...s }));
  await put({ avatarId: 5 });
  // AVT-004 битая картинка
  await p.setRequestInterception(false); await p.setRequestInterception(true);
  // Без кеша: иначе картинка берётся из памяти и подмена на 404 не срабатывает.
  await p.setCacheEnabled(false);
  p.removeAllListeners('request'); p.on('request', r => { if (new URL(r.url()).pathname === '/avatars/5.png') r.respond({ status: 404, body: '' }); else r.continue(); });
  await p.goto(BASE + '/dashboard', { waitUntil: 'domcontentloaded' }); await sleep(1500); s = await st();
  r.ok('AVT-004 ошибка загрузки → инициал', !s.img && s.txt === 'A', JSON.stringify(s));
  p.removeAllListeners('request'); p.on('request', r => r.continue());
  // AVT-006 / NAV-004
  await p.evaluate(() => localStorage.setItem('mathlingo.assistant', JSON.stringify({ minimized: false, proactive: false })));
  await logout(); s = await st();
  const kept = await p.evaluate(() => ['mathlingo.theme', 'mathlingo.locale', 'mathlingo.cookieConsent', 'mathlingo.assistant'].filter((k) => localStorage.getItem(k) === null));
  r.ok('SET-001 после выхода настройки (тема, язык, cookie, помощник) сохранились', kept.length === 0, kept.join(', '));
  const ls = await p.evaluate((legacy) => Object.keys(localStorage).filter(k => legacy.includes(k) || /user/i.test(k)), LEGACY);
  r.ok('AVT-006 после выхода нет профиля', !s.img && !s.txt && ls.length === 0, JSON.stringify({ ...s, ls }));
  await clickLogo(); s = await st(); r.ok('NAV-004 после выхода → /', s.path === '/', JSON.stringify(s));
  // AVT-007 смена аккаунта + истёкшая сессия (бывший «залипший» сценарий)
  await loginUi(USERS.alice.email, USERS.alice.password);
  const c = await p.cookies(BASE); await p.deleteCookie(...c.filter(x => x.name === 'token'));
  await p.reload({ waitUntil: 'domcontentloaded' }); await sleep(1500); s = await st();
  r.ok('NAV-006 истёкшая сессия = гость', s.logo === '/' && !s.img && !s.txt, JSON.stringify(s));
  await loginUi(USERS.carol.email, USERS.carol.password); s = await st();
  r.ok('AVT-007 другой аккаунт → его аватар', s.img === '/avatars/12.png' && s.imgLoaded, JSON.stringify(s));
  await loginUi(USERS.bob.email, USERS.bob.password).catch(async () => {}); // уже вошли? login page редирект не делает
  s = await st(); r.ok('AVT-002 без аватара → инициал', !s.img && s.txt === 'B', JSON.stringify(s));
  r.ok('CSP: нет нарушений', csp.length === 0, csp.slice(0, 2).join(' | '));
  r.finish();
  await b.close();
})().catch(e => { console.error(e); process.exit(1); });
