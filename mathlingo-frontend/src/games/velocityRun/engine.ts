// src/games/velocityRun/engine.ts
//
// Машина состояний заезда. Чистая и иммутабельная: каждое действие возвращает
// НОВОЕ состояние, компонент только рисует.
//
// Ход — одно нажатие ▲/▼, то есть сдвиг скорости участка на одну позицию
// палитры. Выбор скорости прямо из палитры стоит столько же ходов, сколько
// стоил бы путь до неё стрелками, — иначе удобный ввод был бы ещё и дешевле,
// и эталон par перестал бы быть достижимой планкой, а стал бы подарком.
//
// Провала нет. «Запуск» с нарушением не отнимает ничего: заезд обрывается на
// первом же нарушении и показывает разбор. Тон проекта — ошибка учит.
import {
    checkProfile, defaultProfile, speedIndex,
    type Track, type Violation,
} from './track';

export interface RunState {
    profile: number[];
    /** Нажатий ▲/▼ (или эквивалент при выборе из палитры). */
    moves: number;
    /** Сколько раз жали «Запуск» — попадает в телеметрию, на звёзды не влияет. */
    launches: number;
    /** Где оборвался последний заезд; null — заезда ещё не было или он прошёл. */
    lastViolation: Violation | null;
    status: 'editing' | 'done';
}

/** Насколько можно превысить эталон и всё ещё получить две звезды. */
export const SLACK_FOR_TWO_STARS = 2;

export const createRun = (track: Track): RunState => ({
    profile: defaultProfile(track),
    moves: 0,
    launches: 0,
    lastViolation: null,
    status: 'editing',
});

/** Живая проверка профиля — для галочек ✓/✗ рядом с ограничениями. */
export const violations = (track: Track, state: RunState): Violation[] =>
    checkProfile(track, state.profile);

export const isReady = (track: Track, state: RunState): boolean =>
    violations(track, state).length === 0;

/**
 * Поставить участку скорость. Ходов списывается столько, на сколько позиций
 * палитры сдвинулись, — 0 при попытке поставить то же самое.
 */
export const setSpeed = (track: Track, state: RunState, index: number, speed: number): RunState => {
    if (state.status !== 'editing') return state;
    if (index < 0 || index >= track.segments) return state;

    const to = speedIndex(track, speed);
    const from = speedIndex(track, state.profile[index]);
    if (to < 0 || to === from) return state;

    const profile = [...state.profile];
    profile[index] = speed;
    return {
        ...state,
        profile,
        moves: state.moves + Math.abs(to - from),
        // Старый разбор относится к старому профилю — снимаем, чтобы он не
        // висел укором над уже исправленным участком.
        lastViolation: null,
    };
};

/** Сдвинуть скорость участка на `delta` позиций палитры (стрелки ▲/▼). */
export const bumpSpeed = (track: Track, state: RunState, index: number, delta: number): RunState => {
    if (state.status !== 'editing') return state;
    if (index < 0 || index >= track.segments) return state;

    const next = speedIndex(track, state.profile[index]) + delta;
    if (next < 0 || next >= track.speeds.length) return state;
    return setSpeed(track, state, index, track.speeds[next]);
};

/**
 * Запустить заезд. Прошёл — уровень закрыт; не прошёл — состояние остаётся
 * редактируемым, а первое нарушение попадает в `lastViolation`.
 */
export const launch = (track: Track, state: RunState): RunState => {
    if (state.status !== 'editing') return state;
    const problems = checkProfile(track, state.profile);
    return {
        ...state,
        launches: state.launches + 1,
        lastViolation: problems[0] ?? null,
        status: problems.length === 0 ? 'done' : 'editing',
    };
};

/**
 * Докуда доедет курьер при текущем профиле: номер участка, на котором заезд
 * обрывается, либо все участки, если профиль верный. Нужно анимации.
 */
export const reachableSegments = (track: Track, state: RunState): number => {
    const problems = checkProfile(track, state.profile);
    return problems.length === 0 ? track.segments : problems[0].at;
};

/**
 * Звёзды: эталон — три, до двух лишних ходов — две, дальше — одна. Провала
 * нет, «ещё раз» существует ради трёх звёзд, а не ради права идти дальше.
 */
export const starsForRun = (track: Track, state: RunState): 0 | 1 | 2 | 3 => {
    if (state.status !== 'done') return 0;
    if (state.moves <= track.par) return 3;
    return state.moves <= track.par + SLACK_FOR_TWO_STARS ? 2 : 1;
};
