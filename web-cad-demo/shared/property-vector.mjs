/** @param {unknown} value @returns {value is [number|string, number|string, number|string]} */
export function isPropertyVector(value) {
  return Array.isArray(value) && value.length === 3 && Array.from(value).every(part =>
    typeof part === 'number' ? Number.isFinite(part) :
      typeof part === 'string' && part.trim().length > 0 && new TextEncoder().encode(part).length <= 512);
}

/** Split only at commas between components, preserving function arguments.
 * @param {string} text
 */
export function splitPropertyVector(text) {
  const parts = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (char === '(') depth++;
    else if (char === ')') depth--;
    else if (char === ',' && depth === 0) {
      parts.push(text.slice(start, index));
      start = index + 1;
    }
    if (depth < 0) return [];
  }
  return depth === 0 ? [...parts, text.slice(start)] : [];
}

/** Prepare a global XYZ point in mm for the native vector evaluator.
 * Bare numbers are mm. Adding zero length enforces units for expressions.
 * @param {unknown} value
 */
export function propertyLengthCoordinates(value) {
  if (!isPropertyVector(value)) throw new Error('坐标必须由三个数字或长度表达式组成。');
  return value.map(part => {
    if (typeof part === 'number') return part;
    const text = part.trim();
    if (/^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?$/.test(text) && Number.isFinite(Number(text))) return Number(text);
    const expression = '(' + text + ') + 0 mm';
    if (splitPropertyVector(text).length !== 1 || new TextEncoder().encode(expression).length > 512)
      throw new Error('坐标表达式的括号不匹配、包含多余分隔符或过长。');
    return expression;
  });
}
