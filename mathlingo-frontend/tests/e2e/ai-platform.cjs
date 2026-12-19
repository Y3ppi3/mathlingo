// AI-шлюз, Чубзик 3.0, флаги, обратная связь, уведомления, «Система» —
// браузерный прогон на локальном стенде (README.md). Реальные провайдеры не
// вызываются: подключение OpenAI создаётся с заведомо фальшивым ключом и НЕ
// проверяется; все запросы к моделям идут в тестовый адаптер (mock), который
// стенд разрешает переменной AI_ALLOW_MOCK_PROVIDER=true.
//
//   AI_SECRETS_KEYS=v1:<base64 32 байта> AI_ALLOW_MOCK_PROVIDER=true python local_stand.py
//   node tests/e2e/ai-platform.cjs
const path = require('node:path');
const { BASE, OUT, USERS, sleep, launch, watch, presetStorage, login, reporter } = require('./lib.cjs');

const r = reporter('ai-platform');
const ADMIN = { email: 'root@example.com', password: 'Root-pass-12345' };
const RUN = Date.now().toString(36);
const FAKE_KEY = 'sk-e2e-not-a-real-key-7f3a9c';  // gitleaks:allow — фальшивый ключ, сеть не вызывается
const text = (page) => page.evaluate(() => document.body.innerText.replace(/\s+/g, ' '));
const shot = (page, name) => page.screenshot({ path: path.join(OUT, `ai-${name}.png`), fullPage: true });

function call(page, method, url, body, scope = 'user') {
    return page.evaluate(async (method, url, body, scope) => {
        const me = await fetch(scope === 'admin' ? '/admin/me' : '/api/me', { credentials: 'include' });
        const token = me.headers.get('X-CSRF-Token');
        const res = await fetch(url, {
            method, credentials: 'include',
            headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': token || '' },
            body: body === undefined ? undefined : JSON.stringify(body),
        });
        let data = null;
        try { data = await res.json(); } catch { /* пусто */ }
        return { status: res.status, data };
    }, method, url, body, scope);
}

async function adminLogin(page) {
    await page.goto(BASE + '/admin/login', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('input[type="password"]');
    const inputs = await page.$$('input');
    await inputs[0].type(ADMIN.email);
    await page.type('input[type="password"]', ADMIN.password);
    await Promise.all([page.waitForNavigation({ timeout: 15000 }).catch(() => {}), page.keyboard.press('Enter')]);
    await sleep(1200);
}

async function clickText(page, label, scope = 'body') {
    const h = await page.waitForFunction((scope, label) => {
        const root = scope === 'dialog' ? document.querySelector('[role="dialog"]') : document.querySelector(scope);
        return root && [...root.querySelectorAll('button, a')].find((el) =>
            el.innerText.replace(/\s+/g, ' ').trim().includes(label) && !el.disabled && el.offsetParent !== null) || null;
    }, { timeout: 8000 }, scope, label);
    await h.asElement().click();
    await sleep(500);
}

(async () => {
    const adminBrowser = await launch();
    const studentBrowser = await launch();
    try {
        const admin = await adminBrowser.newPage();
        const aIssues = watch(admin);
        const external = [];
        admin.on('request', (q) => { if (!q.url().startsWith(BASE) && !q.url().startsWith('data:')) external.push(q.url()); });
        await presetStorage(admin, { locale: 'ru', theme: 'light' });
        await admin.setViewport({ width: 1440, height: 900 });
        await adminLogin(admin);
        r.ok('A1 вход superadmin', admin.url().includes('/admin/'), admin.url());

        // --- Обзор: без платных запросов при открытии
        await admin.goto(BASE + '/admin/ai/overview', { waitUntil: 'networkidle0' });
        r.ok('A2 обзор AI открывается', /Искусственный интеллект/.test(await text(admin)));
        await shot(admin, 'overview-light-1440');

        // --- Подключение с секретом через форму: ключ только на запись
        await admin.goto(BASE + '/admin/ai/providers', { waitUntil: 'networkidle0' });
        await clickText(admin, 'Добавить подключение');
        await admin.waitForSelector('[role="dialog"] select');
        await admin.select('[role="dialog"] select', 'openai');
        await sleep(300);
        const nameInput = await admin.$('[role="dialog"] input:not([type="password"]):not([type="checkbox"])');
        await nameInput.type('OpenAI (e2e, ключ фальшивый)');
        await admin.type('[data-testid="ai-secret-api_key"]', FAKE_KEY);
        await clickText(admin, 'Сохранить', 'dialog');
        await admin.waitForFunction(() => !document.querySelector('[role="dialog"]'), { timeout: 8000 }).catch(() => {});
        await sleep(600);
        const page = await admin.content();
        const conns = await call(admin, 'GET', '/admin/ai/connections', undefined, 'admin');
        const storage = await admin.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }));
        r.ok('A3 ключ не виден на странице после сохранения, только «…» и 4 последних символа', !page.includes(FAKE_KEY) && page.includes('…' + FAKE_KEY.slice(-4)));
        r.ok('A3 GET API не возвращает ключ, только подсказку', conns.status === 200 && !JSON.stringify(conns.data).includes(FAKE_KEY)
            && JSON.stringify(conns.data).includes('a9c'), JSON.stringify(conns.data).slice(0, 200));
        r.ok('A3 ключ не попал в localStorage/sessionStorage', !storage.includes(FAKE_KEY));
        await shot(admin, 'providers-light-1440');

        // --- Тестовый адаптер, модель, маршрут подсказок, режим «гибридный», флаг
        const mock = await call(admin, 'POST', '/admin/ai/connections', { provider: 'mock', name: 'Тестовый адаптер' }, 'admin');
        const model = await call(admin, 'POST', '/admin/ai/models', { connection_id: mock.data?.id, model_id: 'mock-small', display_name: 'Mock small' }, 'admin');
        const route = await call(admin, 'PUT', '/admin/ai/routes/hint', { enabled: true, chain: [{ model: model.data?.id }] }, 'admin');
        const mode = await call(admin, 'PUT', '/admin/ai/settings/assistant', { mode: 'hybrid' }, 'admin');
        const flag = await call(admin, 'PUT', '/admin/feature-flags/ai_assistant', { enabled: true, rules: {} }, 'admin');
        r.ok('A4 настройка: mock, модель, маршрут, режим, флаг', [mock, model].every((x) => x.status === 201)
            && [route, mode, flag].every((x) => x.status === 200), [mock, model, route, mode, flag].map((x) => x.status).join(','));

        // --- Playground: математический набор на тестовом адаптере
        await admin.goto(BASE + '/admin/ai/testing', { waitUntil: 'networkidle0' });
        await admin.evaluate(() => {
            const label = [...document.querySelectorAll('label')].find((l) => l.textContent.includes('Mock small'));
            label?.querySelector('input')?.click();
        });
        await clickText(admin, 'Запустить');
        await admin.waitForSelector('[role="dialog"]');
        const dlg = await admin.$eval('[role="dialog"]', (d) => d.innerText);
        r.ok('A5 оценка перед запуском: тестовый адаптер бесплатен, подтверждение оплаты не нужно', /бесплатно/.test(dlg) && !/возможны расходы/.test(dlg), dlg.slice(0, 160));
        await clickText(admin, 'Запустить', 'dialog');
        await admin.waitForFunction(() => document.body.innerText.includes('Результаты'), { timeout: 60000 });
        const res = await text(admin);
        r.ok('A5 результаты помечены как тестовый адаптер, проверка кодом', /тестовый адаптер/.test(res) && /\d+\/\d+/.test(res));
        await shot(admin, 'testing-light-1440');

        // --- Остальные вкладки и разделы без ошибок загрузки
        for (const p of ['models', 'routing', 'prompts', 'content', 'usage', 'logs']) {
            await admin.goto(BASE + `/admin/ai/${p}`, { waitUntil: 'networkidle0' });
            const t = await text(admin);
            r.ok(`A6 вкладка ${p}`, !/Не удалось загрузить/.test(t) && t.length > 200, t.slice(0, 120));
            await shot(admin, `${p}-light-1440`);
        }
        const logs = await text(admin);
        r.ok('A6 журнал: только метаданные, тестовые записи помечены', /тестовый адаптер/.test(logs) && !logs.includes('ОТВЕТ:'));
        for (const p of ['feature-flags', 'feedback', 'system']) {
            await admin.goto(BASE + `/admin/${p}`, { waitUntil: 'networkidle0' });
            const t = await text(admin);
            r.ok(`A7 раздел ${p}`, !/Не удалось загрузить/.test(t) && t.length > 150, t.slice(0, 120));
            await shot(admin, `${p}-light-1440`);
        }
        const sys = await text(admin);
        r.ok('A7 «Система»: БД и Redis в порядке', /База данных/.test(sys) && /в порядке/.test(sys));

        // --- Тёмная тема и узкий экран: .dark = тёмная (D5)
        await admin.evaluate(() => localStorage.setItem('mathlingo.theme', 'dark'));
        await admin.goto(BASE + '/admin/ai/routing', { waitUntil: 'networkidle0' });
        const dark = await admin.evaluate(() => ({
            cls: document.documentElement.classList.contains('dark'),
            bg: getComputedStyle(document.querySelector('table') || document.body).backgroundColor,
        }));
        r.ok('A8 тёмная тема включает .dark', dark.cls, JSON.stringify(dark));
        await shot(admin, 'routing-dark-1440');
        await admin.setViewport({ width: 375, height: 800 });
        await admin.goto(BASE + '/admin/ai/overview', { waitUntil: 'networkidle0' });
        const overflow = await admin.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        r.ok('A8 375px: страница не шире экрана', overflow <= 1, `overflow=${overflow}`);
        await shot(admin, 'overview-dark-375');
        await admin.evaluate(() => localStorage.setItem('mathlingo.theme', 'light'));
        await admin.setViewport({ width: 1440, height: 900 });

        // --- Ученик: подсказка Чубзика с AI-пояснением тестового адаптера
        const student = await studentBrowser.newPage();
        const sIssues = watch(student);
        await presetStorage(student, { locale: 'ru', theme: 'light' });
        await student.setViewport({ width: 1280, height: 900 });
        await login(student, USERS.alice);
        let hintBody = null;
        student.on('response', async (resp) => {
            if (/\/api\/exam\/tasks\/\d+\/hint$/.test(new URL(resp.url()).pathname)) hintBody = await resp.json().catch(() => null);
        });
        await student.goto(BASE + '/exam/train', { waitUntil: 'networkidle0' });
        await student.waitForSelector('[data-testid="assistant-ask"]');
        await student.click('[data-testid="assistant-ask"]');
        await student.waitForSelector('[data-testid="assistant-hint"]', { timeout: 15000 });
        await sleep(500);
        const hasAi = !!(await student.$('[data-testid="assistant-ai-text"]'));
        const hasTestBadge = !!(await student.$('[data-testid="assistant-ai-test"]'));
        r.ok('S1 подсказка по правилам есть всегда', !!hintBody?.key, JSON.stringify(hintBody)?.slice(0, 160));
        r.ok('S1 гибридный режим: AI-пояснение с пометкой «тестовый ответ» или тихий запасной вариант',
            (hintBody?.ai_status === 'ok' && hasAi && hasTestBadge) || (['filtered', 'unavailable', 'limit'].includes(hintBody?.ai_status) && !hasAi),
            `ai_status=${hintBody?.ai_status} ai=${hasAi} badge=${hasTestBadge}`);
        r.note('S1 ветка', `ai_status=${hintBody?.ai_status}, mode=${hintBody?.mode}`);
        await shot(student, 'student-hint');

        // --- Отзыв ученика → входящие → ответ → уведомление
        await student.click('[data-testid="feedback-open"]');
        await student.waitForSelector('[data-testid="feedback-message"]');
        await student.type('[data-testid="feedback-message"]', `Подсказка показалась непонятной (e2e ${RUN})`);
        await student.click('[data-testid="feedback-send"]');
        await student.waitForSelector('[data-testid="feedback-sent"]', { timeout: 8000 });
        r.ok('S2 отзыв отправлен', true);
        await shot(student, 'student-feedback');
        const inbox = await call(admin, 'GET', '/admin/feedback?status=new', undefined, 'admin');
        const item = inbox.data?.items?.find((f) => f.message.includes(`(e2e ${RUN})`));
        r.ok('S3 отзыв во входящих с безопасным контекстом', !!item && item.context?.page === '/exam/train' && !JSON.stringify(item).includes(USERS.alice.email),
            JSON.stringify(item)?.slice(0, 200));
        await call(admin, 'POST', `/admin/feedback/${item?.id}/notes`, { text: 'Спасибо, переписали подсказку', reply: true }, 'admin');
        await student.goto(BASE + '/dashboard', { waitUntil: 'networkidle0' });
        await student.waitForSelector('[data-testid="notifications-badge"]', { timeout: 8000 }).catch(() => {});
        r.ok('S4 колокольчик показывает непрочитанное', !!(await student.$('[data-testid="notifications-badge"]')));
        await student.click('[data-testid="notifications-button"]');
        await student.waitForSelector('[data-testid="notifications-panel"]');
        const panel = await student.$eval('[data-testid="notifications-panel"]', (p) => p.innerText);
        r.ok('S4 ответ виден в центре уведомлений', /переписали подсказку/.test(panel), panel.slice(0, 160));
        await shot(student, 'student-notifications');

        // --- Режим обслуживания: ученик видит баннер, админка работает
        const mOn = await call(admin, 'PUT', '/admin/feature-flags/maintenance_mode', { enabled: true, rules: {}, confirm: true, reason: 'e2e' }, 'admin');
        const mNoConfirm = await call(admin, 'PUT', '/admin/feature-flags/maintenance_mode', { enabled: true, rules: {} }, 'admin');
        await sleep(11000); // кэш флагов процесса — 10 с
        await student.goto(BASE + '/exam/train', { waitUntil: 'networkidle0' });
        await student.waitForSelector('[data-testid="maintenance-banner"]', { timeout: 10000 }).catch(() => {});
        r.ok('M1 критичный флаг без подтверждения отклоняется', mNoConfirm.status === 409, String(mNoConfirm.status));
        r.ok('M1 техработы: баннер у ученика', mOn.status === 200 && !!(await student.$('[data-testid="maintenance-banner"]')));
        await shot(student, 'student-maintenance');
        const adminDuring = await call(admin, 'GET', '/admin/system', undefined, 'admin');
        r.ok('M1 админка доступна во время техработ', adminDuring.status === 200, String(adminDuring.status));
        const mOff = await call(admin, 'PUT', '/admin/feature-flags/maintenance_mode', { enabled: false, rules: {}, confirm: true, reason: 'e2e done' }, 'admin');
        r.ok('M1 техработы выключены', mOff.status === 200);

        // --- Сценарии 8–11: основной провайдер падает → резерв; все упали → обучение без AI
        const taskId = hintBody?.task_id;
        const askHint = () => call(student, 'POST', `/api/exam/tasks/${taskId}/hint`, { level: 1, attempts: 0, locale: 'ru' });
        await call(admin, 'PUT', '/admin/ai/settings/assistant', { mode: 'hybrid', max_ai_hints_per_task: 10 }, 'admin');
        const bad = await call(admin, 'POST', '/admin/ai/connections', { provider: 'mock', name: 'Тест: ошибка 500', params: { behavior: 'fail_500' } }, 'admin');
        const badModel = await call(admin, 'POST', '/admin/ai/models', { connection_id: bad.data?.id, model_id: 'mock-broken', display_name: 'Mock broken' }, 'admin');
        await call(admin, 'PUT', '/admin/ai/routes/hint', { enabled: true, allow_fallback: true, chain: [{ model: badModel.data?.id }, { model: model.data?.id }] }, 'admin');
        const fb = await askHint();
        const logs1 = (await call(admin, 'GET', '/admin/ai/logs?purpose=hint&page_size=10', undefined, 'admin')).data;
        const items1 = Array.isArray(logs1) ? logs1 : logs1?.items ?? [];
        r.ok('E8/9 основной провайдер 500 → резервная модель ответила', fb.status === 200 && fb.data?.ai_status === 'ok',
            `status=${fb.status} ai=${fb.data?.ai_status}`);
        r.ok('E8/9 журнал: ошибка основного шага и успех резервного, без текста запроса',
            items1.some((x) => x.status === 'error' && x.model === 'mock-broken') && items1.some((x) => x.status === 'ok' && x.model === 'mock-small')
            && !JSON.stringify(items1).includes('Вычислите'), JSON.stringify(items1).slice(0, 200));
        await call(admin, 'PUT', '/admin/ai/routes/hint', { enabled: true, chain: [{ model: badModel.data?.id }] }, 'admin');
        const down = await askHint();
        r.ok('E10/11 все модели недоступны → подсказка по правилам, ai_status=unavailable',
            down.status === 200 && down.data?.ai_status === 'unavailable' && !!down.data?.key && !down.data?.ai_text, JSON.stringify(down.data).slice(0, 160));
        await student.goto(BASE + '/exam/train', { waitUntil: 'networkidle0' });
        await student.waitForSelector('[data-testid="assistant-ask"]');
        await student.click('[data-testid="assistant-ask"]');
        await student.waitForSelector('[data-testid="assistant-hint"]', { timeout: 15000 });
        r.ok('E10/11 в интерфейсе: обычная подсказка и тихая пометка, без ошибки',
            !!(await student.$('[data-testid="assistant-ai-fallback"]')) && !(await student.$('[data-testid="assistant-ai-text"]')));
        await shot(student, 'student-ai-unavailable');
        await call(admin, 'PUT', '/admin/ai/routes/hint', { enabled: true, chain: [{ model: model.data?.id }] }, 'admin');

        // --- Сценарий 4: проверка подключения кнопкой «Проверить» (тестовый адаптер, без внешней сети)
        await admin.goto(BASE + '/admin/ai/providers', { waitUntil: 'networkidle0' });
        const checkRow = async (name) => {
            await admin.evaluate((name) => {
                const row = [...document.querySelectorAll('[data-testid="ai-connection-row"]')].find((r) => r.innerText.includes(name));
                [...row.querySelectorAll('button')].find((b) => b.innerText.trim() === 'Проверить').click();
            }, name);
            await admin.waitForFunction((name) => [...document.querySelectorAll('[role="status"], [role="alert"], div')].some((n) => n.children.length === 0 && n.textContent.startsWith(name + ':')), { timeout: 15000 }, name).catch(() => {});
            return admin.evaluate((name) => [...document.querySelectorAll('div')].find((n) => n.children.length === 0 && n.textContent.startsWith(name + ':'))?.textContent || '', name);
        };
        const okMsg = await checkRow('Тестовый адаптер');
        const badMsg = await checkRow('Тест: ошибка 500');
        r.ok('E4 «Проверить»: рабочее подключение — успех, сломанное — понятная ошибка',
            okMsg.length > 0 && badMsg.length > 0 && okMsg !== badMsg && /500/.test(badMsg), `ok=«${okMsg}» bad=«${badMsg}»`);
        await shot(admin, 'providers-check-light-1440');

        // --- Сценарий 17: флаг отключает AI-функцию
        await call(admin, 'PUT', '/admin/feature-flags/ai_assistant', { enabled: false, rules: {} }, 'admin');
        await sleep(11000); // кэш флагов — 10 с
        const flagged = await askHint();
        r.ok('E17 флаг ai_assistant выключен → без AI, подсказка по правилам есть',
            flagged.data?.ai_status === 'disabled' && !flagged.data?.ai_text && !!flagged.data?.key, JSON.stringify(flagged.data).slice(0, 120));

        // --- Сценарий 18: без прав нет доступа к настройкам AI
        const asStudent = await student.evaluate(async () => (await fetch('/admin/ai/connections', { credentials: 'include' })).status);
        const anon = await (await adminBrowser.createBrowserContext()).newPage();
        await anon.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
        const asAnon = await anon.evaluate(async () => (await fetch('/admin/ai/connections', { credentials: 'include' })).status);
        await anon.goto(BASE + '/admin/ai/providers', { waitUntil: 'networkidle0' });
        r.ok('E18 ученик и аноним не получают настройки AI (API), админка уводит на вход',
            [401, 403].includes(asStudent) && [401, 403].includes(asAnon) && /\/admin\/login/.test(anon.url()), `student=${asStudent} anon=${asAnon} url=${anon.url()}`);

        // --- Сценарии 12–15: генерация → проверка → модерация → публикация (тестовый генератор)
        const subj = (await call(admin, 'GET', '/admin/subjects', undefined, 'admin')).data;
        const subjectId = (Array.isArray(subj) ? subj : subj?.items ?? [])[0]?.id;
        const skill = await call(admin, 'POST', '/admin/skills/', { name: `Навык e2e ${RUN}`, code: `e2e_${RUN}`, subject_id: subjectId }, 'admin');
        const tpl = await call(admin, 'POST', '/admin/ai/prompt-templates', { name: `e2e ${RUN}`, template_text: 'Составь задание по теме ${skill}', task_type: 'single_answer' }, 'admin');
        const order = await call(admin, 'POST', '/admin/ai/orders', { subject_id: subjectId, skill_id: skill.data?.id, task_type: 'single_answer', count: 2,
            prompt_template_id: tpl.data?.id, provider: 'mock', idempotency_key: `e2e-${RUN}-order` }, 'admin');
        const again = await call(admin, 'POST', '/admin/ai/orders', { subject_id: subjectId, skill_id: skill.data?.id, task_type: 'single_answer', count: 2,
            prompt_template_id: tpl.data?.id, provider: 'mock', idempotency_key: `e2e-${RUN}-order` }, 'admin');
        const ready = (order.data?.items ?? []).filter((i) => i.status === 'ready' && i.task_id);
        r.ok('E12/13 заказ выполнен, элементы прошли проверки и стали черновиками; повтор с тем же ключом не создаёт второй заказ',
            order.status === 200 && ready.length >= 1 && again.data?.id === order.data?.id,
            `order=${order.status} ready=${ready.length} statuses=${(order.data?.items ?? []).map((i) => i.status)} again=${again.data?.id}`);
        const tid = ready[0]?.task_id;
        const st1 = await call(admin, 'POST', `/admin/tasks/${tid}/submit-review`, {}, 'admin');
        const st2 = await call(admin, 'POST', `/admin/tasks/${tid}/approve`, {}, 'admin');
        const pub = await call(admin, 'POST', `/admin/tasks/${tid}/publish`, {}, 'admin');
        const pub2 = await call(admin, 'POST', `/admin/tasks/${tid}/publish`, {}, 'admin');
        r.ok('E14/15 модерация и публикация; повторная публикация отклонена',
            st1.status === 200 && st2.status === 200 && pub.status === 200 && pub.data?.status === 'published' && pub2.status >= 400 && pub2.status < 500,
            `submit=${st1.status} approve=${st2.status} publish=${pub.status} again=${pub2.status}`);
        await admin.goto(BASE + '/admin/ai/content', { waitUntil: 'networkidle0' });
        await shot(admin, 'content-studio-light-1440');
        r.note('E16 ученик видит опубликованное AI-задание', 'не покрыто в браузере: задания навыка доступны ученику через диагностику, а на стенде её нет');

        // --- Режим «off»: помощник выключен администратором
        const offMode = await call(admin, 'PUT', '/admin/ai/settings/assistant', { mode: 'off' }, 'admin');
        await student.goto(BASE + '/exam/train', { waitUntil: 'networkidle0' });
        await student.waitForSelector('[data-testid="assistant-ask"]');
        await student.click('[data-testid="assistant-ask"]');
        await student.waitForFunction(() => /выключены/.test(document.querySelector('[data-testid="assistant-message"]')?.textContent || ''), { timeout: 8000 }).catch(() => {});
        const offMsg = await student.$eval('[data-testid="assistant-message"]', (e) => e.textContent).catch(() => '');
        r.ok('C1 режим off: «Подсказки сейчас выключены», кнопки подсказки нет, подсказок нет',
            offMode.status === 200 && /выключены/.test(offMsg) && !(await student.$('[data-testid="assistant-ask"]')) && !(await student.$('[data-testid="assistant-hint"]')),
            `status=${offMode.status} msg=${offMsg}`);
        await shot(student, 'student-assistant-off');
        await call(admin, 'PUT', '/admin/ai/settings/assistant', { mode: 'deterministic' }, 'admin');

        r.ok('X админ: без ошибок JS и нарушений CSP', aIssues.errors.length === 0 && aIssues.csp.length === 0, [...aIssues.errors, ...aIssues.csp].slice(0, 2).join(' | '));
        r.ok('X ученик: без ошибок JS и нарушений CSP', sIssues.errors.length === 0 && sIssues.csp.length === 0, [...sIssues.errors, ...sIssues.csp].slice(0, 2).join(' | '));
        r.ok('X админка не обращалась к внешним адресам', external.length === 0, external.slice(0, 3).join(' '));
    } catch (e) {
        r.ok('исключение в прогоне', false, String(e && e.stack || e).slice(0, 400));
    } finally {
        await adminBrowser.close();
        await studentBrowser.close();
        r.finish();
    }
})();
