// src/features/mascot/journey/useMascotAnimationController.ts
//
// MascotAnimationController: что сейчас делает Чубзик в слое путешествия.
//
// Приоритеты (выше побеждает):
//   3 travel   — перелёт между якорями: спокойное лицо, без одноразовых жестов;
//   2 reaction — короткая реакция (ответ в демо, прилёт к якорю) с таймером;
//   1 scene    — постоянная поза якоря (читает, печатает, думает);
//   0 idle     — дыхание и моргание.
// Новая реакция отменяет таймер прежней; размонтирование отменяет всё —
// устаревший таймер не перезапишет более свежее состояние. Длительность
// реакции — целое число циклов движения (reactionMs).
import { useCallback, useEffect, useRef, useState } from 'react';
import { MOTIONS } from '../../../components/mascot/catalog';
import type { MascotScene } from './sceneRegistry';

export interface ResolvedScene extends Required<Omit<MascotScene, 'activity'>> { activity?: MascotScene['activity'] }

const IDLE: ResolvedScene = { emotion: 'neutral', motion: 'idle' };

export function resolveScene(scene: MascotScene | undefined, reaction: MascotScene | null, traveling: boolean): ResolvedScene {
    const base: ResolvedScene = { ...IDLE, ...scene } as ResolvedScene;
    if (traveling) return { emotion: reaction?.emotion ?? base.emotion, motion: 'idle', activity: undefined };
    if (reaction) return { ...base, ...reaction } as ResolvedScene;
    return base;
}

/**
 * Длительность реакции по умолчанию — целое число циклов движения (не меньше
 * 1,2 с): анимации начинаются и заканчиваются в позе покоя, поэтому возврат
 * к позе места после реакции не даёт щелчка посреди взмаха или прыжка.
 */
export function reactionMs(scene: MascotScene): number {
    if (!scene.motion) return 1600;
    const d = MOTIONS[scene.motion].duration;
    return d * Math.max(1, Math.ceil(1200 / d));
}

export function useMascotAnimationController() {
    const [reaction, setReaction] = useState<MascotScene | null>(null);
    const timer = useRef<number | undefined>(undefined);

    const clear = useCallback(() => {
        window.clearTimeout(timer.current);
        timer.current = undefined;
        setReaction(null);
    }, []);

    /** Короткая реакция; длительность по умолчанию — длительность движения. */
    const react = useCallback((scene: MascotScene, ms?: number) => {
        window.clearTimeout(timer.current);
        setReaction(scene);
        const duration = ms ?? reactionMs(scene);
        timer.current = window.setTimeout(() => { timer.current = undefined; setReaction(null); }, duration);
    }, []);

    useEffect(() => () => window.clearTimeout(timer.current), []);

    return { reaction, react, clear };
}
