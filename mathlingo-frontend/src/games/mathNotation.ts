// src/games/mathNotation.ts
//
// Запись выражения из контента («2*exp(-x)», «2/(1 + x^2)») в привычном
// математическом виде. Только показ: сравнение ответов идёт по исходной строке.
import { math } from '../utils/mathEngine';

type Node = {
    type: string;
    op?: string;
    fn?: { name?: string } | string;
    args?: Node[];
    toTex: (options?: object) => string;
};

/** exp(u) → e^{u}; «число × выражение» — без знака умножения. */
const handler = (node: Node, options: object): string | undefined => {
    if (node.type === 'FunctionNode' && typeof node.fn === 'object' && node.fn.name === 'exp') {
        return `e^{${node.args![0].toTex(options)}}`;
    }
    if (node.type === 'OperatorNode' && node.op === '*') {
        const [a, b] = node.args!;
        if (a.type === 'ConstantNode' && b.type !== 'ConstantNode') return `${a.toTex(options)}\\,${b.toTex(options)}`;
    }
    return undefined;
};

/** TeX для выражения; null — строка не разбирается, показываем как есть. */
export const expressionToTex = (expr: string): string | null => {
    try {
        return (math.parse(expr) as unknown as Node).toTex({ handler, parenthesis: 'auto' });
    } catch {
        return null;
    }
};
