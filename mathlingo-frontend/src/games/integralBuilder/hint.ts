// src/games/integralBuilder/hint.ts
//
// Конкретная подсказка к неверной сборке в «Сборке интегралов». Условия
// задач приходят из сценариев (их правят администраторы), поля «подсказка»
// там нет — поэтому подсказка вычисляется: производная выбранного лишнего
// фрагмента сравнивается с подынтегральной функцией. Например, для ∫ x² dx и
// фрагмента «x³»: «производная x³ равна 3x², а под интегралом x²».
//
// Правила проверки ответа здесь НЕ меняются (это делает компонент): модуль
// только объясняет, что не так. Математика — общий экземпляр mathjs.
// Никаких импортов React/DOM.
import type { MathNode } from 'mathjs';
import { math } from '../../utils/mathEngine';

export interface HintProblem {
    question: string;
    solutionPieces: string[];
}

export interface HintPiece {
    text: string;
    isCorrect: boolean;
}

const SUP: Record<string, string> = {
    '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4', '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9', '⁻': '-',
    '⁺': '+', 'ˣ': 'x',
};
const TO_SUP: Record<string, string> = Object.fromEntries(Object.entries(SUP).map(([k, v]) => [v, k]));

/** Учебная запись фрагмента («x³/3», «sin 2x», «1/2x²», «ln|x|») → выражение mathjs. */
export const toMathExpr = (u: string): string => {
    let s = u.trim();
    s = s.replace(/ln\|([^|]+)\|/g, 'log(abs($1))');
    s = s.replace(/([⁰¹²³⁴⁵⁶⁷⁸⁹⁻⁺ˣ]+)/g, (m) => `^(${[...m].map((c) => SUP[c]).join('')})`);
    s = s.replace(/x(?=e\^)/g, 'x*');                       // «xeˣ» = x·eˣ
    // «1/2x²» в учебной записи — это 1/(2x²).
    s = s.replace(/^1\/(\d+x(?:\^\(-?\d+\))?)$/, '1/($1)');
    s = s.replace(/(sin|cos|tan) (\d*x(?:\^\(-?\d+\))?)/g, '$1($2)');
    s = s.replace(/(\d)(x|sin|cos|tan|log)/g, '$1*$2');
    s = s.replace(/·/g, '*');
    return s;
};

/** Подынтегральная функция из вопроса «∫ x² dx» → «x²». */
export const integrandOf = (question: string): string | null => {
    const m = question.match(/∫\s*(.+?)\s*d[a-z]\s*$/);
    return m ? m[1] : null;
};

const isConst = (n: MathNode) => n.type === 'ConstantNode';
const isSimple = (n: MathNode) => n.type === 'ConstantNode' || n.type === 'SymbolNode';

/** Выражение mathjs → учебная запись: «3x²», «cos 2x», «−1/x²», «ln|x|». */
export const pretty = (node: MathNode): string => {
    const n = node as MathNode & {
        value?: unknown; name?: string; op?: string; fn?: string | { name: string };
        args?: MathNode[]; content?: MathNode;
    };
    switch (node.type) {
        case 'ConstantNode': return String(n.value);
        case 'SymbolNode': return String(n.name);
        case 'ParenthesisNode': return pretty(n.content!);
        case 'FunctionNode': {
            const name = typeof n.fn === 'string' ? n.fn : n.fn!.name;
            const [arg] = n.args!;
            if (name === 'log' && arg.type === 'FunctionNode' && (arg as unknown as { fn: { name: string } }).fn.name === 'abs') {
                return `ln|${pretty((arg as unknown as { args: MathNode[] }).args[0])}|`;
            }
            const inner = pretty(arg);
            const bare = isSimple(arg) || /^\d*x$/.test(inner) || /^\d*x[⁰¹²³⁴⁵⁶⁷⁸⁹⁻]+$/.test(inner);
            return bare ? `${name === 'log' ? 'ln' : name} ${inner}` : `${name === 'log' ? 'ln' : name}(${inner})`;
        }
        case 'OperatorNode': {
            const [a, b] = n.args!;
            const wrap = (x: MathNode) => {
                const t = pretty(x);
                return x.type === 'OperatorNode' && ['+', '-'].includes((x as unknown as { op: string }).op) && (x as unknown as { args: MathNode[] }).args.length === 2 ? `(${t})` : t;
            };
            if (n.fn === 'unaryMinus') return `-${wrap(a)}`;
            if (n.op === '^') {
                const exp = b.type === 'ConstantNode' ? String((b as unknown as { value: unknown }).value)
                    : b.type === 'OperatorNode' && (b as unknown as { fn: string }).fn === 'unaryMinus'
                        && (b as unknown as { args: MathNode[] }).args[0].type === 'ConstantNode'
                        ? `-${String(((b as unknown as { args: MathNode[] }).args[0] as unknown as { value: unknown }).value)}` : null;
                const base = isSimple(a) ? pretty(a) : `(${pretty(a)})`;
                if (exp !== null && /^-?\d+$/.test(exp)) return base + [...exp].map((c) => TO_SUP[c]).join('');
                // «eˣ», «eˣ⁺¹»: показатель из x, цифр и знаков — тоже надстрочным.
                const raw = pretty(b).replace(/\s+/g, '');
                if ([...raw].every((c) => c in TO_SUP)) return base + [...raw].map((c) => TO_SUP[c]).join('');
                return `${base}^(${pretty(b)})`;
            }
            if (n.op === '*') {
                const l = wrap(a); const r = wrap(b);
                if (isConst(a) && b.type === 'FunctionNode') return `${l} ${r}`;   // «2 sin x»
                return isConst(a) && !/^\d/.test(r) ? `${l}${r}` : `${l}·${r}`;
            }
            if (n.op === '/') {
                const r = b.type === 'OperatorNode' && (b as unknown as { op: string }).op !== '^' ? `(${pretty(b)})` : wrap(b);
                return `${wrap(a)}/${r}`;
            }
            if (n.op === '+') return `${pretty(a)} + ${pretty(b)}`;
            if (n.op === '-') return `${pretty(a)} - ${wrap(b)}`;
            return node.toString();
        }
        default: return node.toString();
    }
};

/** Производная фрагмента в учебной записи; null — если запись не разобрать или вышли дроби вида 0.333. */
export const derivativeText = (piece: string): string | null => {
    try {
        const text = pretty(math.simplify(math.derivative(toMathExpr(piece), 'x')))
            .replace(/\(sec ([^)]+)\)²/g, '1/cos² $1');            // секанс в школе не проходят
        return /\d\.\d|\^\(/.test(text) ? null : text;
    } catch {
        return null;
    }
};

const SIGN = '-';
const CONSTANT = '+C';

/**
 * Подсказка к неверной сборке. Собранные части остаются на месте — подсказка
 * говорит, что убрать или добавить, а не начинает задачу заново.
 */
export const integralHint = (problem: HintProblem, solution: HintPiece[]): string => {
    if (solution.length === 0) return 'Соберите решение из фрагментов ниже.';
    const integrand = integrandOf(problem.question);
    const wrong = solution.find((p) => !p.isCorrect && p.text !== CONSTANT && p.text !== SIGN);
    if (wrong) {
        const d = derivativeText(wrong.text);
        if (d && integrand) {
            return `Проверьте дифференцированием: производная ${wrong.text} равна ${d}, а под интегралом ${integrand}. `
                + `Уберите «${wrong.text}» и найдите фрагмент, производная которого даёт ${integrand}.`;
        }
        return `Фрагмент «${wrong.text}» лишний: продифференцируйте собранное — должно получиться подынтегральное выражение.`;
    }
    const extra = solution.find((p) => !p.isCorrect);
    if (extra) return `Фрагмент «${extra.text}» лишний — уберите его.`;
    const missing = problem.solutionPieces.filter((t) => !solution.some((p) => p.text === t && p.isCorrect));
    const core = solution.find((p) => p.isCorrect && p.text !== CONSTANT && p.text !== SIGN);
    if (missing.includes(SIGN) && core) {
        const d = derivativeText(core.text);
        return d && integrand
            ? `Проверьте знак: производная ${core.text} равна ${d}, а под интегралом ${integrand}. Не хватает «-» перед ${core.text}.`
            : `Проверьте знак: продифференцируйте собранное — не хватает «-».`;
    }
    if (missing.length === 1 && missing[0] === CONSTANT) {
        return 'Почти: не хватает постоянной +C. Первообразных бесконечно много, они отличаются на константу.';
    }
    if (missing.length) {
        return `Не хватает ещё ${missing.length === 1 ? 'одного фрагмента' : `${missing.length} фрагментов`} ответа. `
            + 'Продифференцируйте собранное и сравните с подынтегральным выражением.';
    }
    return 'Проверьте каждый фрагмент дифференцированием.';
};
