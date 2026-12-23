// Игры с пробным примером перед полем: level_start уходит один раз — когда
// игрок впервые попал на обычное поле. Выбор уровня и сам пример заход не
// открывают; ушёл из примера — ни level_start, ни level_abandon; повтор
// примера через «Как играть» не трогает текущий раунд и новый заход не открывает.
import { act, type ComponentType } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const emit = vi.fn();
vi.mock('../hooks/useGameTelemetry', () => ({
    useGameTelemetry: () => ({ emit, resetSession: vi.fn() }),
}));
vi.mock('../api/studentApi', async (orig) => ({
    ...(await orig<typeof import('../api/studentApi')>()),
    getGameProgress: vi.fn(async () => []),
    upsertGameProgress: vi.fn(async () => ({})),
    postGameEvents: vi.fn(async () => ({})),
}));

import RankRecipeGamePage from './RankRecipeGamePage';
import TangentBeatGamePage from './TangentBeatGamePage';
import EigenArrowGamePage from './EigenArrowGamePage';
import BrakeLineGamePage from './BrakeLineGamePage';
import { RANK_RECIPE_LEVELS } from '../games/rankRecipe/levels';
import { BEAT_CHARTS } from '../games/tangentBeat/levels';
import { EIGEN_ARROW_LEVELS } from '../games/eigenArrow/levels';
import { BRAKE_TRACKS } from '../games/brakeLine/levels';
import { resetRankRecipeSessionForTests } from '../games/rankRecipe/session';
import { resetTangentBeatSessionForTests } from '../games/tangentBeat/session';
import { resetEigenArrowSessionForTests } from '../games/eigenArrow/session';
import { resetBrakeLineSessionForTests } from '../games/brakeLine/session';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
const q = (sel: string) => document.body.querySelector<HTMLElement>(sel);
const byText = (re: RegExp) => [...document.body.querySelectorAll('button')].find((b) => re.test(b.textContent ?? ''));
const click = (el: Element | null | undefined) => { expect(el).toBeTruthy(); act(() => (el as HTMLElement).click()); };
const events = (type: string) => emit.mock.calls.flatMap(([batch]) => batch as { event_type: string; payload: { level_id: string } }[])
    .filter((e) => e.event_type === type);

/** Закрыть экран правил, если он есть (флаг «уже видел» живёт в модуле игры). */
const passIntro = () => { const go = byText(/^Понятно, к /); if (go) click(go); };

interface Case {
    name: string;
    Page: ComponentType;
    levelTitle: string;
    levelId: string;
    prefix: string;                         // rank / beat / eigen / brake
    reset: () => void;
    move: () => void;                       // один ход на обычном поле
}

const CASES: Case[] = [
    {
        name: 'Рецепт ранга', Page: RankRecipeGamePage, prefix: 'rank',
        levelTitle: RANK_RECIPE_LEVELS[0].title, levelId: RANK_RECIPE_LEVELS[0].level_id,
        reset: resetRankRecipeSessionForTests,
        move: () => click([...container.querySelectorAll<HTMLButtonElement>('button.p-3.text-left')].find((b) => !b.disabled)),
    },
    {
        name: 'Тангенс на бите', Page: TangentBeatGamePage, prefix: 'beat',
        levelTitle: BEAT_CHARTS[0].title, levelId: BEAT_CHARTS[0].level_id,
        reset: resetTangentBeatSessionForTests,
        move: () => click(q('button[aria-label="плоско"]')),
    },
    {
        name: 'Стрелка Судьбы', Page: EigenArrowGamePage, prefix: 'eigen',
        levelTitle: EIGEN_ARROW_LEVELS[0].title, levelId: EIGEN_ARROW_LEVELS[0].level_id,
        reset: resetEigenArrowSessionForTests,
        move: () => {
            click(byText(/Запустить судьбу/));
            click(byText(/Тик \(подсмотреть\)/));
            expect(q('[data-testid="eigen-ticks"]')?.textContent).toBe('1');
        },
    },
    {
        name: 'Тормози по касательной', Page: BrakeLineGamePage, prefix: 'brake',
        levelTitle: BRAKE_TRACKS[0].title, levelId: BRAKE_TRACKS[0].level_id,
        reset: resetBrakeLineSessionForTests,
        move: () => click([...container.querySelectorAll<HTMLButtonElement>('button[aria-label$=": медленнее"]')].find((b) => !b.disabled)),
    },
];

beforeEach(() => {
    emit.mockClear();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
});
afterEach(() => { act(() => root.unmount()); container.remove(); });

const mount = async (c: Case) => {
    c.reset();
    await act(async () => root.render(<MemoryRouter><c.Page /></MemoryRouter>));
    const pick = [...container.querySelectorAll('li button')].find((b) => b.textContent?.includes(c.levelTitle));
    click(pick);
    passIntro();
};

describe.each(CASES)('$name: level_start — при первом попадании на поле', (c) => {
    it('выбор уровня и пример заход не открывают; пропуск примера — один level_start', async () => {
        await mount(c);
        expect(q(`[data-testid="${c.prefix}-trial"]`)).toBeTruthy();
        expect(events('level_start')).toHaveLength(0);

        click(q(`[data-testid="${c.prefix}-trial-skip"]`));
        expect(events('level_start')).toHaveLength(1);
        expect(events('level_start')[0].payload.level_id).toBe(c.levelId);
    });

    it('уход из примера до поля — ни level_start, ни level_abandon', async () => {
        await mount(c);
        expect(q(`[data-testid="${c.prefix}-trial"]`)).toBeTruthy();
        act(() => root.unmount());
        root = createRoot(container);
        expect(events('level_start')).toHaveLength(0);
        expect(events('level_abandon')).toHaveLength(0);
    });

    it('повтор примера через «Как играть» сохраняет ход раунда и второй level_start не шлёт', async () => {
        await mount(c);
        click(q(`[data-testid="${c.prefix}-trial-skip"]`));
        c.move();
        const board = container.textContent;

        click(q('button[aria-label="Как играть"]'));
        click(q(`[data-testid="${c.prefix}-trial-replay"]`));
        expect(q(`[data-testid="${c.prefix}-trial"]`)).toBeTruthy();
        click(q(`[data-testid="${c.prefix}-trial-skip"]`));

        expect(container.textContent).toBe(board);                // ход на месте
        expect(events('level_start')).toHaveLength(1);
        expect(events('level_abandon')).toHaveLength(0);
    });
});

describe('без примера (уже видел) заход открывается сразу на поле', () => {
    it('Тормози по касательной: второй выбор трассы — level_start без примера', async () => {
        const c = CASES[3];
        await mount(c);
        click(q('[data-testid="brake-trial-skip"]'));
        click(byText(/← К трассам/));
        expect(events('level_abandon')).toHaveLength(1);           // с поля ушёл — обычный брошенный заход
        click([...container.querySelectorAll('li button')].find((b) => b.textContent?.includes(c.levelTitle)));
        passIntro();
        expect(q('[data-testid="brake-trial"]')).toBeNull();
        expect(events('level_start')).toHaveLength(2);
    });
});
