// src/features/lessonTime/useLessonTime.ts
//
// Активное время открытого занятия (ВКР-10, docs/MEASUREMENT.md). Считается,
// пока вкладка видна и ученик не простаивает дольше IDLE_AFTER_MS. На сервер
// уходит нарастающим итогом: потерянная или повторная отправка ничего не портит.
// Ошибки молчат — занятию учёт времени не мешает.
import { useCallback, useEffect, useRef } from 'react';
import axios from 'axios';
import { sendLessonTime, type LessonStep } from '../../api/studentApi';
import { useFeatures } from '../flags/FeaturesContext';

export const TICK_MS = 1000;
export const SEND_EVERY_MS = 15_000;
// Задачи решают и на бумаге, не трогая экран, поэтому порог большой.
export const IDLE_AFTER_MS = 5 * 60_000;
// Компьютер засыпал или таймер притормозили: разом больше этого не прибавляем.
const MAX_TICK_MS = 5000;
const INPUT_EVENTS = ['pointerdown', 'pointermove', 'keydown', 'touchstart', 'scroll'];

const newVisitId = () =>
    globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

export type LessonSnapshot = { visit_id: string; active_ms: number };

/** Возвращает функцию: какой визит идёт сейчас и сколько в нём уже набралось. */
export function useLessonTime(skillId: number | undefined, step: LessonStep, running: boolean) {
    const current = useRef<(() => LessonSnapshot) | null>(null);
    const { isOn } = useFeatures();
    const enabled = isOn('onboarding') || isOn('adaptive_learning') || isOn('teacher_accounts');

    useEffect(() => {
        if (!enabled || !running || !skillId) return;
        const visitId = newVisitId();
        let active = 0;
        let sent = 0;
        let refused = false;
        let previous = Date.now();
        let lastInput = previous;
        let visible = document.visibilityState === 'visible';
        let attemptedAt = previous;

        const count = () => {
            const now = Date.now();
            if (visible && now - lastInput < IDLE_AFTER_MS) active += Math.min(now - previous, MAX_TICK_MS);
            previous = now;
        };
        const send = () => {
            const total = Math.round(active);
            if (refused || total <= sent) return;
            sent = total;
            attemptedAt = Date.now();
            sendLessonTime({ visit_id: visitId, skill_id: skillId, step, active_ms: total }).catch((error) => {
                const status = axios.isAxiosError(error) ? error.response?.status : undefined;
                // Сервер отказал по существу — не повторяем; сбой связи — повторим позже.
                if (status && status >= 400 && status < 500 && status !== 429) refused = true;
                else sent = 0;
            });
        };
        const input = () => {
            count();
            lastInput = Date.now();
        };
        const visibility = () => {
            count();
            visible = document.visibilityState === 'visible';
            if (visible) lastInput = Date.now();
            else send();
        };

        current.current = () => {
            count();
            return { visit_id: visitId, active_ms: Math.round(active) };
        };

        const timer = window.setInterval(() => {
            count();
            // От прошлой попытки, удачной или нет: после сбоя не повторяем каждую секунду.
            if (Date.now() - attemptedAt >= SEND_EVERY_MS) send();
        }, TICK_MS);
        INPUT_EVENTS.forEach((name) => window.addEventListener(name, input, { capture: true, passive: true }));
        document.addEventListener('visibilitychange', visibility);
        return () => {
            current.current = null;
            window.clearInterval(timer);
            INPUT_EVENTS.forEach((name) => window.removeEventListener(name, input, { capture: true }));
            document.removeEventListener('visibilitychange', visibility);
            count();
            send();
        };
    }, [enabled, skillId, step, running]);

    return useCallback(() => current.current?.() ?? null, []);
}
