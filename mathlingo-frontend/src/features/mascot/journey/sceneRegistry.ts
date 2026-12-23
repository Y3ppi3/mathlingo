// src/features/mascot/journey/sceneRegistry.ts
//
// MascotSceneRegistry: якоря, зарегистрированные на текущей странице.
// Обычный объект без React-состояния: слой читает его в requestAnimationFrame,
// а перерисовка нужна только при смене сцены выбранного якоря.
import type { MascotActivity, MascotExpression, MascotMotion } from '../../../components/mascot/catalog';

export interface MascotScene {
    emotion?: MascotExpression;
    motion?: MascotMotion;
    activity?: MascotActivity;
}

export interface AnchorEntry {
    id: string;
    el: HTMLElement;
    /** Чем больше, тем важнее при равной видимости. */
    priority: number;
    /** Пара, связанная с шапкой прокруткой (приветствие на дашборде). */
    linked: boolean;
    /** Поза по месту: что делает Чубзик, пока сидит здесь. */
    scene: MascotScene;
    /** Короткая реакция при прилёте сюда. */
    arrive?: MascotScene & { ms?: number };
    /** Подпись для экранных дикторов (если якорь не декоративный). */
    label?: string;
}

type Listener = () => void;

export class MascotSceneRegistry {
    private entries = new Map<string, AnchorEntry>();
    private listeners = new Set<Listener>();

    set(entry: AnchorEntry) { this.entries.set(entry.id, entry); this.emit(); }

    /** Удаляет якорь, только если он всё ещё принадлежит этому элементу. */
    remove(id: string, el: HTMLElement) {
        if (this.entries.get(id)?.el === el) { this.entries.delete(id); this.emit(); }
    }

    get(id: string) { return this.entries.get(id); }
    all() { return [...this.entries.values()]; }

    subscribe(fn: Listener) { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; }
    private emit() { this.listeners.forEach((fn) => fn()); }
}
