// src/utils/gameLink.ts
// Ссылка запуска игры из записи каталога. Все игры, включая сценарные
// («Падение производных», «Приближение» и др.), живут на /games/{id}:
// сценарной игре предмет не нужен — задания приходят из опубликованного
// сценария. Раньше ссылка вела на /subject/{sid}/game/{id}, а sid угадывался
// по русскому названию предмета (а при неудаче — первый предмет или 1), и
// выход из игры приводил на чужую или пустую карту приключений.
// Старые адреса /subject/{sid}/game/{id} продолжают работать.
import type { GameCatalogEntry } from '../api/studentApi';

export interface SubjectLite { id: number; name: string }

export const buildGameLink = (entry: Pick<GameCatalogEntry, 'id'>): string => `/games/${entry.id}`;
