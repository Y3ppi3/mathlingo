// ИИ-Чубзик в занятии (ВКР-09) через настоящий интерфейс на тестовом адаптере:
// без флага кнопок нет → подсказка → неверный ответ и разбор → в проверке помощи
// нет → сбой модели не мешает ответить. 375 и 1280 px, светлая и тёмная.
//   E2E_PILOT=1 AI_ALLOW_MOCK_PROVIDER=true RL_REGISTER_PER_IP=200 python local_stand.py
//   node lesson-ai-flow.cjs        (свежий стенд: маршруты ИИ создаются здесь)
const fs = require('node:fs');
const path = require('node:path');
const { BASE, OUT, sleep, launch, watch, presetStorage, apiFetch, reporter, settle } = require('./lib.cjs');

const PACK = JSON.parse(fs.readFileSync(
    path.resolve(__dirname, '../../../mathlingo-backend/content_packs/pilot_derivatives.json'), 'utf8'));
const ITEMS = new Map(PACK.skills.flatMap((s) => s.tasks).map((t) => [t.title, t]));
const ADMIN = { email: 'root@example.com', password: 'Root-pass-12345' };
const tag = Date.now().toString(36);
const r = reporter('lesson-ai-flow');
const PANEL = '[data-testid="lesson-assistant"]';

const adminFetch = (page, method, url, body) => page.evaluate(async (method, url, body) => {
    const me = await fetch('/admin/me', { credentials: 'include' });
    const res = await fetch(url, {
        method, credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': me.headers.get('X-CSRF-Token') || '' },
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    let data = null;
    try { data = await res.json(); } catch { /* пусто */ }
    return { status: res.status, data };
}, method, url, body);

async function newPage(browser, { width, theme }) {
    const context = await browser.createBrowserContext();
    const page = await context.newPage();
    await page.setViewport({ width, height: 900, isMobile: width < 500, hasTouch: width < 500 });
    await presetStorage(page, { locale: 'ru', theme });
    page.issues = watch(page);
    return page;
}

async function clickText(page, label) {
    const handle = await page.waitForFunction((v) => [...document.querySelectorAll('button, a')]
        .find((el) => el.textContent.trim() === v && !el.disabled), { timeout: 10000 }, label);
    await handle.asElement().click();
}

/** Ученик с пройденной диагностикой на первом задании практики. */
async function toPractice(browser, view, name) {
    const page = await newPage(browser, view);
    await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
    await apiFetch(page, 'POST', '/api/register/', { username: name, email: `${name}@example.com`, password: 'Learner-pass-123' });
    const skill = (await apiFetch(page, 'GET', '/api/learning/pilot')).data.skills.find((s) => s.code === 'power_rule');
    const diagnostic = (await apiFetch(page, 'GET', `/gamification/skills/${skill.skill_id}/diagnostic`)).data;
    await apiFetch(page, 'POST', `/gamification/diagnostics/${diagnostic.id}/submit`, {
        answers: diagnostic.tasks.map((t) => ({ task_id: t.id, answer: ITEMS.get(t.title).correct_answer })),
    });
    const base = `${BASE}/subject/${skill.subject_id}/skill/${skill.skill_id}`;
    await page.goto(`${base}/practice`, { waitUntil: 'networkidle0' });
    await page.waitForSelector('[data-testid="pilot-practice"]');
    return { page, skill, base };
}

const title = (page) => page.$eval('[data-testid^="pilot-"] h1', (el) => el.textContent);

async function answer(page, wrong) {
    const item = ITEMS.get(await title(page));
    if (item.options) {
        const index = (Number(item.correct_answer) + (wrong ? 1 : 0)) % item.options.length;
        await page.click(`input[name="answer"][value="${index}"]`);
    } else {
        await page.type('input[aria-label="Ваш ответ"]', wrong ? `${item.correct_answer}0` : item.correct_answer);
    }
    await clickText(page, 'Ответить');
}

async function layout(page, id) {
    const found = await page.evaluate((selector) => {
        const panel = document.querySelector(selector);
        const small = [...panel.querySelectorAll('button')].filter((el) => el.getBoundingClientRect().height < 43.5)
            .map((el) => el.textContent);
        return { overflow: document.documentElement.scrollWidth - window.innerWidth, small };
    }, PANEL);
    r.ok(`${id}: вёрстка панели`, found.overflow <= 0 && found.small.length === 0, JSON.stringify(found));
    await page.screenshot({ path: path.join(OUT, `lesson-ai-${id.replace(/[^a-z0-9]+/gi, '-')}.png`), fullPage: true });
}

async function run(browser, view) {
    const at = `${view.width}-${view.theme}`;
    const { page, base } = await toPractice(browser, view, `ai_${tag}_${view.width}${view.theme[0]}`);

    await page.waitForSelector(PANEL);
    r.ok(`${at}: до ответа предлагается подсказка`, (await page.$eval(PANEL, (el) => el.textContent)).includes('Подсказка Чубзика'));
    await clickText(page, 'Подсказка Чубзика');
    await page.waitForSelector('[data-testid="lesson-assistant-reply"]');
    const hint = await page.$eval(PANEL, (el) => el.textContent);
    r.ok(`${at}: подсказка с пометками «ИИ» и «тестовый ответ»`, hint.includes('ответ ИИ') && hint.includes('тестовый ответ') && hint.includes('[тест]'), hint);
    await layout(page, `${at}-hint`);

    await answer(page, true);
    await page.waitForSelector('[data-testid="pilot-verdict"][data-correct="false"]');
    r.ok(`${at}: после неверного ответа разбор виден сразу, подсказка убрана`, !(await page.$('[data-testid="lesson-assistant-reply"]')));
    await clickText(page, 'Почему неверно? Спросить Чубзика');
    await page.waitForSelector('[data-testid="lesson-assistant-reply"]');
    r.ok(`${at}: Чубзик объясняет ошибку`, await page.$eval(PANEL, (el) => el.dataset.action === 'mistake'));
    await layout(page, `${at}-mistake`);

    const first = await title(page);
    await clickText(page, 'Дальше');
    await page.waitForFunction((old) => document.querySelector('[data-testid^="pilot-"] h1')?.textContent !== old, {}, first);
    r.ok(`${at}: у следующего задания прошлого ответа нет`, !(await page.$('[data-testid="lesson-assistant-reply"]')));
    for (;;) {
        await answer(page, false);
        await page.waitForSelector('[data-testid="pilot-verdict"][data-correct="true"]');
        r.ok(`${at}: после верного ответа помощник не предлагается`, !(await page.$(PANEL)));
        const done = await page.evaluate(() => [...document.querySelectorAll('button')]
            .some((b) => b.textContent.trim() === 'Завершить'));
        const current = await title(page);
        await clickText(page, done ? 'Завершить' : 'Дальше');
        if (done) break;
        await page.waitForFunction((old) => document.querySelector('[data-testid^="pilot-"] h1')?.textContent !== old, {}, current);
    }
    await page.waitForSelector('[data-testid="pilot-summary"]');
    await page.goto(`${base}/recheck`, { waitUntil: 'networkidle0' });
    await page.waitForSelector('[data-testid="pilot-recheck"]');
    r.ok(`${at}: в проверке помощи нет`, !(await page.$(PANEL)));
    r.ok(`${at}: без ошибок страницы и CSP`, !page.issues.errors.length && !page.issues.csp.length, JSON.stringify(page.issues));
    await page.browserContext().close();
}

(async () => {
    const browser = await launch();
    console.log('Браузер:', await browser.version());
    const admin = await newPage(browser, { width: 1280, theme: 'light' });
    await admin.goto(BASE + '/admin/login', { waitUntil: 'domcontentloaded' });
    await admin.waitForSelector('input[type="password"]');
    await (await admin.$$('input'))[0].type(ADMIN.email);
    await admin.type('input[type="password"]', ADMIN.password);
    await Promise.all([admin.waitForNavigation({ timeout: 15000 }).catch(() => {}), admin.keyboard.press('Enter')]);
    await sleep(1200);
    const flag = (key, enabled) => adminFetch(admin, 'PUT', `/admin/feature-flags/${key}`, { enabled });
    const model = async (name, params) => {
        const conn = await adminFetch(admin, 'POST', '/admin/ai/connections', { provider: 'mock', name, params });
        const made = await adminFetch(admin, 'POST', '/admin/ai/models', { connection_id: conn.data?.id, model_id: name, display_name: name });
        return made.data?.id;
    };
    const route = (purpose, id) => adminFetch(admin, 'PUT', `/admin/ai/routes/${purpose}`, { enabled: true, chain: [{ model: id }] });

    const good = await model('mock-ok', {});
    const broken = await model('mock-broken', { behavior: 'fail_500' });
    const setup = [await route('hint', good), await route('error_analysis', good),
        await adminFetch(admin, 'PUT', '/admin/ai/settings/assistant', { mode: 'hybrid' }), await flag('adaptive_learning', true)];
    r.ok('настройка: маршруты, режим, пилот', setup.every((x) => x.status === 200), setup.map((x) => x.status).join());

    const plain = await toPractice(browser, { width: 375, theme: 'light' }, `noai_${tag}`);
    await settle(plain.page);
    r.ok('без флага ai_lessons помощника нет', !(await plain.page.$(PANEL)));
    await plain.page.browserContext().close();

    r.ok('флаг ai_lessons включён', (await flag('ai_lessons', true)).status === 200);
    for (const width of [375, 1280]) {
        for (const theme of ['light', 'dark']) await run(browser, { width, theme });
    }

    // Модель отказывает: сообщение, а ответ отправляется как обычно.
    await route('hint', broken);
    const down = await toPractice(browser, { width: 375, theme: 'dark' }, `down_${tag}`);
    await down.page.waitForSelector(PANEL);
    await clickText(down.page, 'Подсказка Чубзика');
    await down.page.waitForSelector('[data-testid="lesson-assistant-problem"]');
    r.ok('сбой модели: понятное сообщение', (await down.page.$eval(PANEL, (el) => el.textContent)).includes('Чубзик сейчас недоступен'));
    await layout(down.page, '375-dark-down');
    await answer(down.page, false);
    await down.page.waitForSelector('[data-testid="pilot-verdict"][data-correct="true"]');
    r.ok('сбой модели: ответ принят', true);
    await down.page.browserContext().close();

    await flag('ai_lessons', false);
    await flag('adaptive_learning', false);
    r.finish();
    await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
