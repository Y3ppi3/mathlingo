// Контекст путешествия Чубзика (провайдер — MascotJourney.tsx).
import { createContext, useContext } from 'react';
import type { MascotSceneRegistry, MascotScene } from './sceneRegistry';

export interface JourneyApi {
    registry: MascotSceneRegistry;
    react: (scene: MascotScene, ms?: number) => void;
}

export const JourneyContext = createContext<JourneyApi | null>(null);

export function useMascotJourney() { return useContext(JourneyContext); }

