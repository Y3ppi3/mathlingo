// src/games/rankRecipe/flavors.ts
//
// Подача вектора игроку: координата ↔ «вкус». Решение по открытому вопросу
// №1 роадмапа — метафора по умолчанию, сырые числа по тумблеру. Метафора даёт
// новичку интуицию «направления в пространстве свойств», тумблер оставляет
// продвинутому (и любому, кому полоски читать тяжело) точные числа.
//
// Осей ровно четыре: выше четырёх измерений и метафора, и любая
// пространственная интуиция ломаются — роадмап сам выносит это в стретч.
//
// Никаких импортов React/DOM.

export interface FlavorAxis {
    key: string;
    label: string;
    /** Цвет полоски (токен палитры MathLingo, не произвольный hex). */
    tone: 'brand' | 'feather' | 'macaw' | 'bee';
}

export const FLAVOR_AXES: FlavorAxis[] = [
    { key: 'bitter', label: 'горечь', tone: 'brand' },
    { key: 'fresh', label: 'свежесть', tone: 'feather' },
    { key: 'smoke', label: 'дым', tone: 'macaw' },
    { key: 'salt', label: 'соль', tone: 'bee' },
];

export const axesFor = (dimension: number): FlavorAxis[] => {
    if (dimension < 2 || dimension > FLAVOR_AXES.length) {
        throw new RangeError(`Размерность ${dimension} вне поддерживаемого диапазона 2..${FLAVOR_AXES.length}`);
    }
    return FLAVOR_AXES.slice(0, dimension);
};

/**
 * Названия ингредиентов. Намеренно нейтральные и не намекающие на «силу»:
 * если бы «Драконья кровь» звучала мощнее «Пера», игрок выбирал бы по
 * названию, а не по составу, и игра перестала бы быть про независимость.
 */
export const INGREDIENT_NAMES: Array<{ emoji: string; name: string }> = [
    { emoji: '🍄', name: 'Мухомор' },
    { emoji: '🌿', name: 'Полынь' },
    { emoji: '🧊', name: 'Лёд' },
    { emoji: '🌰', name: 'Жёлудь' },
    { emoji: '🍋', name: 'Цедра' },
    { emoji: '🐚', name: 'Ракушка' },
    { emoji: '🪶', name: 'Перо' },
    { emoji: '🍯', name: 'Смола' },
    { emoji: '🌙', name: 'Лунник' },
    { emoji: '🪻', name: 'Вереск' },
    { emoji: '🔥', name: 'Уголь' },
    { emoji: '💧', name: 'Роса' },
    { emoji: '🍁', name: 'Багульник' },
    { emoji: '⭐', name: 'Звездоцвет' },
];

export const RECIPE_NAMES = [
    'Настой ясности',
    'Отвар равновесия',
    'Эликсир полноты',
    'Зелье четырёх граней',
    'Философская взвесь',
];
