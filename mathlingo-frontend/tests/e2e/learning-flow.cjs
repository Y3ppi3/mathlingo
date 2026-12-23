// Сквозные сценарии учебной архитектуры (ТЗ §31) в настоящем браузере:
// администратор работает через интерфейс админки, ученики — через интерфейс
// ученика; аккаунты и данные создаются заново на каждый прогон.
//
//   OUT_DIR=… node tests/e2e/learning-flow.cjs        (стенд — local_stand.py)
//
// Номера в названиях проверок — пункты §31. Что проверено только на уровне
// API (tests/test_learning.py), а не здесь, перечислено в docs/TEST_REPORT.md.
const fs = require('node:fs');
const path = require('node:path');
const { BASE, OUT, sleep, launch, watch, presetStorage, reporter } = require('./lib.cjs');

const SHOTS = path.join(OUT, 'learning-flow');
fs.mkdirSync(SHOTS, { recursive: true });
const r = reporter('learning-flow');
const tag = Date.now().toString(36);
const ADMIN = { email: 'root@example.com', password: 'Root-pass-12345' };

const shot = (page, name) => page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true });
const text = (page) => page.evaluate(() => document.body.innerText.replace(/\s+/g, ' '));

/** Кнопка/ссылка по видимому тексту (внутри scope, если задан). */
async function clickText(page, label, { scope = 'body', exact = false, timeout = 8000 } = {}) {
    const handle = await page.waitForFunction((scope, label, exact) => {
        const root = scope === 'dialog' ? document.querySelector('[role="dialog"]') : document.querySelector(scope);
        if (!root) return null;
        return [...root.querySelectorAll('button, a')].find((el) => {
            const t = el.innerText.replace(/\s+/g, ' ').trim();
            return (exact ? t === label : t.includes(label)) && !el.disabled && el.offsetParent !== null;
        }) || null;
    }, { timeout }, scope, label, exact);
    await handle.asElement().click();
    await sleep(400);
}

async function selectByLabel(page, ariaLabel, value) {
    await page.waitForSelector(`select[aria-label="${ariaLabel}"]`);
    await page.select(`select[aria-label="${ariaLabel}"]`, String(value));
    await sleep(300);
}

/** Запрос из страницы с CSRF-токеном нужной сессии (ученик — /api/me, админ — /admin/me). */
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

async function newStudent(browser, name) {
    const page = await browser.newPage();
    await presetStorage(page, { locale: 'ru', theme: 'light' });
    await page.setViewport({ width: 1440, height: 900 });
    await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
    const res = await call(page, 'POST', '/api/register/', { username: `${name}_${tag}`, email: `${name}_${tag}@example.com`, password: 'Learner-pass-123' });
    const me = await call(page, 'GET', '/api/me');
    return { page, id: me.data?.id, username: `${name}_${tag}`, status: res.status };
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

/**
 * Проходит тренировочную игру с выбором варианта (8 раундов): «Приближение»,
 * «Наполнение», «Наклон». Ответы берутся из опубликованного сценария, как их
 * видит ученик. firstWrong — в первом раунде сначала ошибка (проверка
 * подсказки: ответ не раскрыт, затем половина балла).
 */
const KIND = {
    // «Приближение»: задача узнаётся по формуле функции.
    limits: { find: (t, view) => view.fx && view.fx.includes(`f(x) = ${t.function_expression},`), label: (o) => o },
    // «Наполнение» и «Наклон»: по тексту вопроса и набору вариантов (пара уникальна в контенте).
    series: { find: (t, view) => view.body.includes(t.question) && t.options.every((o) => view.buttons.includes(o)), label: (o) => o },
    slope: { find: (t, view) => view.body.includes(t.question) && t.options.every((o) => view.buttons.includes(`y = ${o}`)), label: (o) => `y = ${o}` },
};

async function clickOption(page, label) {
    const ok = await page.evaluate((label) => {
        const b = [...document.querySelectorAll('button')].filter((x) => !x.closest('nav')).find((x) => (x.querySelector('[data-option]') ? `y = ${x.querySelector('[data-option]').dataset.option}` : x.innerText.replace(/\s+/g, ' ').trim()) === label);
        if (!b || b.disabled) return false;
        b.click();
        return true;
    }, label);
    if (!ok) throw new Error(`нет активной кнопки «${label}»`);
    await sleep(300);
}

async function playChoice(page, tasks, kind = 'limits', { firstWrong = false } = {}) {
    const k = KIND[kind];
    const log = { hintShownWithoutAnswer: null, afterHintFeedback: null, rounds: 0 };
    await clickText(page, 'Начать', { exact: true, timeout: 15000 });
    // «Приближение» и «Наполнение»: перед раундами — исследование, его пропускаем.
    await sleep(400);
    const explorer = await page.$('[data-testid="explorer-done"]');
    if (explorer) await explorer.click();
    for (let round = 0; round < 8; round++) {
        await page.waitForFunction(() => document.querySelectorAll('button').length > 3, { timeout: 10000 });
        await sleep(300);
        // «Наклон»: перед выбором кривой — два шага по полю; неверный вариант гаснет.
        for (let i = 0; i < 8 && await page.$('[data-testid="slope-step"]'); i += 1) {
            await page.click('[data-testid="slope-step"] button:not([disabled])');
            await sleep(200);
        }
        const view = await page.evaluate(() => ({
            body: document.body.innerText,
            fx: [...document.querySelectorAll('p')].map((p) => p.innerText).find((t) => t.startsWith('f(x) =')),
            buttons: [...document.querySelectorAll('button')].filter((x) => !x.closest('nav')).map((b) => (b.querySelector('[data-option]') ? `y = ${b.querySelector('[data-option]').dataset.option}` : b.innerText.replace(/\s+/g, ' ').trim())),
        }));
        const found = tasks.filter((t) => k.find(t, view));
        if (found.length !== 1) throw new Error(`${kind}: найдено задач ${found.length} для раунда ${round + 1}`);
        const task = found[0];
        if (firstWrong && round === 0) {
            const wrong = task.options.find((o) => o !== task.correct_answer);
            await clickOption(page, k.label(wrong));
            await page.waitForSelector('[data-practice-feedback="hint"]');
            log.hintShownWithoutAnswer = await page.evaluate((correct) => {
                const fb = document.querySelector('[data-practice-feedback]').innerText;
                const btn = [...document.querySelectorAll('button')].filter((x) => !x.closest('nav')).find((b) => (b.querySelector('[data-option]') ? `y = ${b.querySelector('[data-option]').dataset.option}` : b.innerText.replace(/\s+/g, ' ').trim()) === correct);
                return !fb.includes('Правильный ответ') && !!btn && !btn.disabled && !btn.className.includes('feather');
            }, k.label(task.correct_answer));
        }
        await clickOption(page, k.label(task.correct_answer));
        await page.waitForSelector('[data-practice-feedback="first_try"], [data-practice-feedback="after_hint"]');
        if (firstWrong && round === 0) log.afterHintFeedback = await page.$eval('[data-practice-feedback]', (el) => el.getAttribute('data-practice-feedback'));
        await clickText(page, round === 7 ? 'Завершить' : 'Дальше', { exact: true });
        log.rounds += 1;
    }
    await sleep(1500);
    return log;
}
const playLimits = (page, tasks, opts) => playChoice(page, tasks, 'limits', opts);

const live = [];
(async () => {
    const adminBrowser = await launch();
    const studentBrowser = await launch();
    const otherBrowser = await launch();
    const admin = await adminBrowser.newPage();
    live.push(['admin', admin]);
    const adminIssues = watch(admin);
    await presetStorage(admin, { locale: 'ru', theme: 'light' });
    await admin.setViewport({ width: 1440, height: 900 });
    await adminLogin(admin);
    r.ok('0 вход администратора', admin.url().includes('/admin/'), admin.url());

    const s1 = await newStudent(studentBrowser, 'learner');
    const s2 = await newStudent(otherBrowser, 'mover');
    const stuIssues = watch(s1.page);
    live.push(['s1', s1.page], ['s2', s2.page]);
    r.ok('0 регистрация двух учеников', s1.status === 200 && s2.status === 200 && s1.id && s2.id, `${s1.status} ${s2.status}`);
    const limits = (await call(s1.page, 'GET', '/gamification/game-scenarios/active/mathlab?mode=limits')).data;
    const tasks = limits?.config?.tasks ?? [];
    r.ok('0 встроенный сценарий «Приближения» отдаётся ученику', tasks.length >= 8, `tasks=${tasks.length}`);

    // §1, §3, §4: без групп, карт и назначений — маршрут есть, игра открывается.
    const before = (await call(admin, 'GET', '/admin/learning/overview', undefined, 'admin')).data;
    await s1.page.goto(BASE + '/games', { waitUntil: 'domcontentloaded' });
    await s1.page.waitForSelector('[data-route-source]', { timeout: 15000 });
    const src = await s1.page.$eval('[data-route-source]', (el) => el.getAttribute('data-route-source'));
    await shot(s1.page, 's1-hub-no-config');
    r.ok('§3/§4 нет карт и назначений — маршрут по уровню', src === 'auto' && before.maps.published === 0 && before.assignments.active === 0, `source=${src}`);
    const firstStage = await s1.page.$eval('[data-stage-status="available"]', (a) => a.getAttribute('href'));
    await s1.page.goto(BASE + firstStage, { waitUntil: 'domcontentloaded' });
    await sleep(2500);
    const t1 = await text(s1.page);
    r.ok('§1 ученик без группы открывает игру из маршрута', !/недоступн|не найден|не удалось/i.test(t1) && !/assignment=/.test(firstStage), firstStage);

    // §2: группа без карты.
    await admin.goto(BASE + '/admin/groups', { waitUntil: 'domcontentloaded' });
    await clickText(admin, 'Новая группа');
    await admin.type('[role="dialog"] input', `9Б ${tag}`);
    await clickText(admin, 'Сохранить', { scope: 'dialog' });
    await admin.waitForFunction(() => /\/admin\/groups\/\d+/.test(location.pathname));
    const groupId = Number(admin.url().match(/groups\/(\d+)/)[1]);
    await clickText(admin, 'Добавить учеников');
    await admin.type('[role="dialog"] input[aria-label="Поиск"]', `learner_${tag}`);
    // Ждём, пока список отфильтруется до нужного ученика, и только потом отмечаем.
    await admin.waitForFunction((name) => {
        const items = [...document.querySelectorAll('[role="dialog"] li')];
        return items.length === 1 && items[0].innerText.includes(name);
    }, { timeout: 8000 }, `learner_${tag}`);
    await admin.click('[role="dialog"] input[type="checkbox"]');
    await clickText(admin, 'Добавить (1)', { scope: 'dialog' });
    await sleep(800);
    const gText = await text(admin);
    await shot(admin, 'admin-group-no-map');
    const route2 = (await call(s1.page, 'GET', '/api/learning/route')).data;
    r.ok('§2 новая группа без карты: предупреждение у админа, маршрут у ученика', /Карта не назначена/.test(gText) && route2.source === 'auto', `source=${route2.source}`);

    // §5: ошибочную карту опубликовать нельзя.
    await admin.goto(BASE + '/admin/maps/new', { waitUntil: 'domcontentloaded' });
    await admin.waitForSelector('select[aria-label="Добавить этап с игрой"]');
    await admin.type('input[maxlength="160"]', `Пределы ${tag}`);
    await selectByLabel(admin, 'Добавить этап с игрой', 'limits-approach');
    await selectByLabel(admin, 'Добавить этап с игрой', 'limit_reach');
    await clickText(admin, 'Сохранить черновик');
    await admin.waitForFunction(() => /\/admin\/maps\/\d+/.test(location.pathname));
    const mapId = Number(admin.url().match(/maps\/(\d+)/)[1]);
    // Второй этап требует первый; ставим его первым — требование указывает «вперёд».
    const moveUp = await admin.$$('button[aria-label="Выше"]');
    await moveUp[1].click();
    await admin.waitForFunction(() => /Ошибок: \d/.test(document.body.innerText), { timeout: 8000 });
    // Черновик с ошибками сохранить можно — опубликовать нельзя.
    await clickText(admin, 'Сохранить черновик');
    await admin.waitForFunction(() => /Черновик сохранён/.test(document.body.innerText), { timeout: 8000 });
    const publishDisabled = await admin.evaluate(() => [...document.querySelectorAll('button')].filter((x) => !x.closest('nav')).find((b) => b.innerText.trim() === 'Опубликовать')?.disabled);
    const direct = await call(admin, 'POST', `/admin/learning/maps/${mapId}/publish`, undefined, 'admin');
    await shot(admin, 'admin-map-invalid');
    r.ok('§5 ошибочная карта: ошибка на этапе, публикация заблокирована и в интерфейсе, и на сервере',
        publishDisabled === true && /стоит позже|переставьте/.test(await text(admin)) && direct.status === 422 && direct.data?.detail?.code === 'invalid_map',
        `disabled=${publishDisabled} api=${direct.status}`);

    // §7: исправляем порядок, сохраняем, публикуем через окно с последствиями.
    const moveDown = await admin.$$('button[aria-label="Ниже"]');
    await moveDown[0].click();
    await admin.waitForFunction(() => /Проверка пройдена/.test(document.body.innerText), { timeout: 8000 });
    await clickText(admin, 'Сохранить черновик');
    await clickText(admin, 'Опубликовать', { exact: true });
    await admin.waitForSelector('[role="dialog"]');
    const impact = await admin.$eval('[role="dialog"]', (d) => d.innerText);
    await clickText(admin, 'Опубликовать', { scope: 'dialog', exact: true });
    await admin.waitForFunction(() => /Опубликована версия v1/.test(document.body.innerText), { timeout: 8000 });
    await shot(admin, 'admin-map-published');
    r.ok('§7 валидная карта публикуется (v1), окно показывает последствия', /Общий прогресс учеников/.test(impact), impact.slice(0, 120));

    // §8: назначение карты группе — из редактора карты.
    await clickText(admin, 'Назначить', { exact: true });
    await selectByLabel(admin, 'Группе', groupId);
    await clickText(admin, 'Назначить', { scope: 'dialog', exact: true });
    await admin.waitForFunction(() => /Назначение создано/.test(document.body.innerText), { timeout: 8000 });
    const dup = await call(admin, 'POST', '/admin/learning/assignments', { target_type: 'group', target_id: groupId, content_type: 'map', content_id: String(mapId) }, 'admin');
    const list = (await call(admin, 'GET', '/admin/learning/assignments?status=active', undefined, 'admin')).data;
    const mapAssignment = list.find((a) => a.content_type === 'map' && a.content_id === String(mapId));
    r.ok('§8 карта назначена группе; повторное назначение отклонено', mapAssignment && mapAssignment.map_version === 1 && dup.status === 409, `dup=${dup.status}`);

    // §11: самостоятельная игра (из каталога, без контекста) задание не закрывает.
    await s1.page.goto(BASE + '/games/limits-approach', { waitUntil: 'domcontentloaded' });
    const selfPlay = await playLimits(s1.page, tasks, { firstWrong: true });
    const afterSelf = (await call(s1.page, 'GET', '/api/learning/assignments')).data.find((a) => a.id === mapAssignment.id);
    r.ok('§11 самостоятельная практика не закрывает задание', afterSelf && afterSelf.status === 'active' && afterSelf.done_count === 0 && selfPlay.rounds === 8,
        `status=${afterSelf?.status} done=${afterSelf?.done_count}`);
    r.ok('§Ф1 подсказка после первой ошибки, ответ не раскрыт; после неё — половина балла',
        selfPlay.hintShownWithoutAnswer === true && selfPlay.afterHintFeedback === 'after_hint', JSON.stringify(selfPlay));

    // §9, §10: ученик видит маршрут группы и проходит этап из задания.
    await s1.page.goto(BASE + '/games', { waitUntil: 'domcontentloaded' });
    await s1.page.waitForSelector('[data-route-source="group"]', { timeout: 15000 });
    await shot(s1.page, 's1-hub-group-route');
    const stageHref = await s1.page.$eval('[data-stage-status="available"]', (a) => a.getAttribute('href'));
    const locked = await s1.page.$$eval('[data-stage-status="locked"]', (els) => els.length);
    r.ok('§9 ученик видит карту группы: первый этап открыт, второй закрыт', /assignment=\d+&stage=/.test(stageHref) && locked === 1, `${stageHref} locked=${locked}`);
    await s1.page.goto(BASE + stageHref, { waitUntil: 'domcontentloaded' });
    await playLimits(s1.page, tasks);
    await s1.page.waitForSelector('[data-assignment-result]:not([data-assignment-result="pending"])', { timeout: 10000 });
    const result = await s1.page.$eval('[data-assignment-result]', (el) => el.getAttribute('data-assignment-result'));
    await shot(s1.page, 's1-stage-recorded');
    const viewAfter = (await call(s1.page, 'GET', '/api/learning/assignments')).data.find((a) => a.id === mapAssignment.id);
    r.ok('§10 этап из задания засчитан (ученик видит подтверждение)', result === 'recorded' && viewAfter.done_count === 1, `result=${result} done=${viewAfter.done_count}`);

    // §13, §14: карту правят и публикуют v2 — у назначения v1, выполненное цело.
    const progressBefore = (await call(admin, 'GET', `/admin/learning/students/${s1.id}`, undefined, 'admin')).data;
    await admin.goto(`${BASE}/admin/maps/${mapId}`, { waitUntil: 'domcontentloaded' });
    await admin.waitForSelector('select[aria-label="Добавить этап с игрой"]');
    await selectByLabel(admin, 'Добавить этап с игрой', 'tangent_beat');
    await clickText(admin, 'Опубликовать', { exact: true });
    await admin.waitForSelector('[role="dialog"]');
    const impact2 = await admin.$eval('[role="dialog"]', (d) => d.innerText);
    await clickText(admin, 'Опубликовать', { scope: 'dialog', exact: true });
    await admin.waitForFunction(() => /Опубликована версия v2/.test(document.body.innerText), { timeout: 8000 });
    const viewV2 = (await call(s1.page, 'GET', '/api/learning/assignments')).data.find((a) => a.id === mapAssignment.id);
    const progressAfter = (await call(admin, 'GET', `/admin/learning/students/${s1.id}`, undefined, 'admin')).data;
    r.ok('§13 обновлённая карта (v2) не трогает выданное назначение (v1)', viewV2.stages.length === 2 && viewV2.done_count === 1 && /остаются на своей версии/.test(impact2),
        `stages=${viewV2.stages.length} done=${viewV2.done_count}`);
    r.ok('§14 ранее заработанный прогресс цел', JSON.stringify(progressAfter.games) === JSON.stringify(progressBefore.games)
        && progressAfter.attempts.game?.total === progressBefore.attempts.game?.total, `${progressAfter.attempts.game?.total}`);

    // §6: игру из карты снимают с публикации — назначение помечено, ученик видит, админ — в «Обзоре».
    await admin.goto(BASE + '/admin/catalog', { waitUntil: 'domcontentloaded' });
    await admin.waitForSelector('[data-game-row="limit_reach"]');
    await admin.$eval('[data-game-row="limit_reach"]', (row) => [...row.querySelectorAll('button')].find((b) => b.innerText.includes('Снять')).click());
    await admin.waitForSelector('[role="dialog"]');
    const archImpact = await admin.$eval('[role="dialog"]', (d) => d.innerText);
    await shot(admin, 'admin-archive-impact');
    await clickText(admin, 'Снять с публикации', { scope: 'dialog' });
    await sleep(800);
    await s1.page.goto(BASE + '/games', { waitUntil: 'domcontentloaded' });
    await s1.page.waitForSelector('[data-route-source]');
    await sleep(500);
    const stuText = await text(s1.page);
    const unavailable = await s1.page.$$eval('[data-stage-status="unavailable"]', (els) => els.length);
    await shot(s1.page, 's1-hub-unavailable-stage');
    await admin.goto(BASE + '/admin/overview', { waitUntil: 'domcontentloaded' });
    await admin.waitForSelector('[data-learning-overview]');
    const ov = await text(admin);
    await shot(admin, 'admin-overview-attention');
    r.ok('§6 недоступная игра в назначенной карте: предупреждение до снятия, этап «недоступно» у ученика, пункт в «Обзоре»',
        /Пределы/.test(archImpact) && unavailable === 1 && /временно недоступн/i.test(stuText) && /снята с публикации, но используется|ссылается на недоступные/.test(ov),
        `unavailable=${unavailable}`);

    // §17: снятая игра остаётся закрытой и по прямой ссылке, и в запасном маршруте.
    await s2.page.goto(BASE + '/games/limit_reach', { waitUntil: 'domcontentloaded' });
    const catalogS2 = (await call(s2.page, 'GET', '/api/games/catalog')).data.entries.map((e) => e.id);
    const routeS2 = (await call(s2.page, 'GET', '/api/learning/route')).data;
    const progressS2 = await call(s2.page, 'POST', '/api/games/progress', { game_id: 'limit_reach', level_id: 'l1', stars: 3 });
    r.ok('§17 ограничение не обходится запасным маршрутом', !catalogS2.includes('limit_reach')
        && !routeS2.stages.some((s) => s.content.id === 'limit_reach') && progressS2.status === 409, `progress=${progressS2.status}`);

    // §12: ученика переводят в другую группу — требования новой группы, выполненное сохранено.
    const g2 = await call(admin, 'POST', '/admin/learning/groups', { name: `10А ${tag}` }, 'admin');
    await call(admin, 'POST', '/admin/learning/assignments', { target_type: 'group', target_id: g2.data.id, content_type: 'game', content_id: 'tangent_beat' }, 'admin');
    admin.once('dialog', (d) => d.accept());
    await admin.goto(`${BASE}/admin/students/${s1.id}`, { waitUntil: 'domcontentloaded' });
    await selectByLabel(admin, 'Группа', g2.data.id);
    await admin.waitForFunction(() => /Группа ученика изменена/.test(document.body.innerText), { timeout: 8000 });
    await shot(admin, 'admin-student-profile');
    const mine = (await call(s1.page, 'GET', '/api/learning/assignments')).data;
    const kept = (await call(admin, 'GET', `/admin/learning/assignments/${mapAssignment.id}`, undefined, 'admin')).data;
    r.ok('§12 смена группы: задания новой группы; прежние не висят; профиль обновлён',
        mine.length === 1 && mine[0].content_id === 'tangent_beat' && kept.students.every((s) => s.id !== s1.id), JSON.stringify(mine.map((a) => a.content_id)));
    const profileAfterMove = (await call(admin, 'GET', `/admin/learning/students/${s1.id}`, undefined, 'admin')).data;
    const former = profileAfterMove.assignments.find((a) => a.id === mapAssignment.id);
    r.ok('§12 выполненное по прежней группе видно в профиле как история', former && former.former === true && former.done_count === 1
        && profileAfterMove.attempts.game?.total === progressAfter.attempts.game?.total, JSON.stringify(former && { done: former.done_count, former: former.former }));

    // §15: предпросмотр в браузере, где открыта и сессия ученика, — ничего не записывается.
    const pre = (await call(admin, 'GET', `/admin/learning/students/${s1.id}`, undefined, 'admin')).data;
    await adminLogin(s1.page);
    const preview = s1.page;
    const net = [];
    // Любой изменяющий запрос со вкладки предпросмотра — нарушение (вход администратора был раньше).
    preview.on('request', (q) => { if (q.method() !== 'GET' && q.url().startsWith(BASE)) net.push(`${q.method()} ${q.url().replace(BASE, '')}`); });
    await preview.goto(BASE + '/admin/preview/games/limits-approach', { waitUntil: 'domcontentloaded' });
    await preview.waitForSelector('[data-preview-banner]');
    await shot(preview, 'admin-preview-limits');
    await playLimits(preview, tasks);
    await preview.goto(BASE + '/admin/preview/games/gauss_jordan', { waitUntil: 'domcontentloaded' });
    await sleep(2500);
    const post = (await call(admin, 'GET', `/admin/learning/students/${s1.id}`, undefined, 'admin')).data;
    r.ok('§15 предпросмотр не меняет результаты ученика (сессия ученика открыта в том же браузере)',
        net.length === 0 && post.attempts.game?.total === pre.attempts.game?.total && JSON.stringify(post.games) === JSON.stringify(pre.games),
        `writes=${net.join(',') || 0} attempts ${pre.attempts.game?.total}→${post.attempts.game?.total}`);

    // §18: остальные переработанные игры — полная сессия в браузере, с ошибкой в первом раунде.
    const attemptsBefore18 = (await call(admin, 'GET', `/admin/learning/students/${s2.id}`, undefined, 'admin')).data.attempts.game?.total ?? 0;
    for (const [gid, mode, kind] of [['series-filling', 'series', 'series'], ['slope-field', 'slopefield', 'slope']]) {
        const conf = (await call(s2.page, 'GET', `/gamification/game-scenarios/active/mathlab?mode=${mode}`)).data;
        await s2.page.goto(`${BASE}/games/${gid}`, { waitUntil: 'domcontentloaded' });
        const log = await playChoice(s2.page, conf.config.tasks, kind, { firstWrong: true });
        await shot(s2.page, `s2-${gid}-finished`);
        r.ok(`§18 «${gid}»: 8 раундов в браузере; подсказка без раскрытия ответа; затем половина балла`,
            log.rounds === 8 && log.hintShownWithoutAnswer === true && log.afterHintFeedback === 'after_hint', JSON.stringify(log));
    }
    const attemptsAfter18 = (await call(admin, 'GET', `/admin/learning/students/${s2.id}`, undefined, 'admin')).data.attempts.game?.total ?? 0;
    r.ok('§18 обе сессии записаны как попытки ученика', attemptsAfter18 === attemptsBefore18 + 2, `${attemptsBefore18}→${attemptsAfter18}`);

    // §10 для игры с уровнями: назначение «Уравнения-весов», запуск с карточки задания, уровень 1.
    const bsAssign = await call(admin, 'POST', '/admin/learning/assignments', { target_type: 'user', target_id: s2.id, content_type: 'game', content_id: 'balance-scales', title: `Весы ${tag}` }, 'admin');
    await s2.page.goto(BASE + '/games', { waitUntil: 'domcontentloaded' });
    await s2.page.waitForSelector(`[data-assignment-status] a[href*="assignment=${bsAssign.data.id}"]`, { timeout: 15000 });
    const bsHref = await s2.page.$eval(`[data-assignment-status] a[href*="assignment=${bsAssign.data.id}"]`, (a) => a.getAttribute('href'));
    await s2.page.goto(BASE + bsHref, { waitUntil: 'domcontentloaded' });
    await clickText(s2.page, 'Первое равновесие', { timeout: 15000 });
    await sleep(800);
    // Новый ученик впервые видит «Как играть» — закрываем, как сделал бы человек.
    if (await s2.page.evaluate(() => [...document.querySelectorAll('button')].filter((x) => !x.closest('nav')).some((b) => b.innerText.trim() === 'Понятно'))) {
        await clickText(s2.page, 'Понятно', { exact: true });
    }
    for (let i = 0; i < 6 && !(await s2.page.$('[data-testid="solved"]')); i++) {
        await clickText(s2.page, 'Подсказать ход');
        await s2.page.evaluate(() => [...document.querySelectorAll('[data-testid^="op-"]')].find((b) => b.className.includes('bg-brand/10'))?.click());
        await sleep(700);
    }
    await s2.page.waitForSelector('[data-assignment-result]', { timeout: 10000 });
    const bsResult = await s2.page.$eval('[data-assignment-result]', (el) => el.getAttribute('data-assignment-result'));
    await shot(s2.page, 's2-balance-assignment-completed');
    const bsView = (await call(s2.page, 'GET', '/api/learning/assignments')).data.find((a) => a.id === bsAssign.data.id);
    r.ok('§10 игра с уровнями из задания: контекст назначения доходит до записи, задание выполнено',
        bsHref.includes('stage=') && bsResult === 'completed' && bsView?.status === 'completed', `${bsHref} result=${bsResult} status=${bsView?.status}`);

    // §16: ученик не может выполнять действия администратора.
    const forbidden = [];
    for (const [m, u, b] of [
        ['GET', '/admin/learning/overview'], ['POST', '/admin/learning/maps', { title: 'x', stages: [] }],
        ['PUT', '/admin/learning/games/gauss_jordan/status', { status: 'archived' }],
        ['POST', '/admin/learning/assignments', { target_type: 'user', target_id: s2.id, content_type: 'game', content_id: 'gauss_jordan' }],
        ['GET', '/admin/game-scenarios/preview-active/derivfall'],
    ]) forbidden.push((await call(s2.page, m, u, b)).status);
    await s2.page.goto(BASE + '/admin/catalog', { waitUntil: 'domcontentloaded' });
    await sleep(1200);
    r.ok('§16 ученик получает 401/403 на действия админки и не видит её', forbidden.every((s) => s === 401 || s === 403) && s2.page.url().includes('/admin/login'),
        `${forbidden.join(',')} → ${s2.page.url()}`);

    r.ok('Нет необработанных ошибок страниц', adminIssues.errors.length === 0 && stuIssues.errors.length === 0,
        [...adminIssues.errors, ...stuIssues.errors].join(' | ').slice(0, 400));

    await adminBrowser.close();
    await studentBrowser.close();
    await otherBrowser.close();
    r.finish();
})().catch(async (e) => {
    console.error(e);
    for (const [name, page] of live) {
        try {
            await page.screenshot({ path: path.join(SHOTS, `FAIL-${name}.png`), fullPage: true });
            console.error(`[${name}] ${page.url()} :: ${(await text(page)).slice(0, 600)}`);
        } catch { /* страница закрыта */ }
    }
    process.exit(1);
});
