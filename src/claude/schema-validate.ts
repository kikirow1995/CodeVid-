/**
 * Minimal JSON-schema checks for tool inputs: required keys, primitive types, enums/const,
 * nested objects, array items and anyOf/oneOf. Streamed tool inputs can arrive silently
 * truncated, so every input is checked before a tool runs.
 */
import type { ToolInputSchema } from '../services';

type JsonObject = Record<string, unknown>;

const MAX_DEPTH = 12;

export function isPlainObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Returns a short description of the first problem, or undefined when the input fits. */
export function validateToolInput(input: unknown, schema: ToolInputSchema): string | undefined {
  if (!isPlainObject(input)) return `input must be a JSON object (got ${describe(input)})`;
  return checkValue(input, schema, '', 0);
}

/** Validates any value against a schema fragment (used for structured outputs too). */
export function checkValue(value: unknown, schema: unknown, path: string, depth: number): string | undefined {
  if (depth > MAX_DEPTH || !isPlainObject(schema)) return undefined;
  const where = path || 'input';

  if (Array.isArray(schema.enum) && !schema.enum.some((option) => sameJson(option, value))) {
    return `${where} must be one of ${schema.enum.map((o) => JSON.stringify(o)).join(', ')}`;
  }
  if ('const' in schema && !sameJson(schema.const, value)) {
    return `${where} must be ${JSON.stringify(schema.const)}`;
  }

  const types = typeof schema.type === 'string' ? [schema.type] : Array.isArray(schema.type) ? schema.type.filter(isString) : [];
  if (types.length > 0 && !types.some((t) => matchesType(value, t))) {
    return `${where} must be ${types.join(' or ')} (got ${describe(value)})`;
  }

  const branches = [schema.anyOf, schema.oneOf].find(Array.isArray);
  if (branches && branches.length > 0 && branches.every((branch) => checkValue(value, branch, path, depth + 1) !== undefined)) {
    return `${where} doesn't match any allowed shape`;
  }

  if (isPlainObject(value)) {
    const required = Array.isArray(schema.required) ? schema.required.filter(isString) : [];
    for (const key of required) {
      if (!(key in value) || value[key] === undefined) return `missing required "${join(path, key)}"`;
    }
    if (isPlainObject(schema.properties)) {
      for (const [key, sub] of Object.entries(schema.properties)) {
        if (value[key] === undefined) continue;
        const problem = checkValue(value[key], sub, join(path, key), depth + 1);
        if (problem) return problem;
      }
    }
  }

  if (Array.isArray(value) && isPlainObject(schema.items)) {
    for (let i = 0; i < value.length; i++) {
      const problem = checkValue(value[i], schema.items, `${where}[${i}]`, depth + 1);
      if (problem) return problem;
    }
  }
  return undefined;
}

function matchesType(value: unknown, type: string): boolean {
  switch (type) {
    case 'string':
      return typeof value === 'string';
    case 'number':
      return typeof value === 'number' && Number.isFinite(value);
    case 'integer':
      return typeof value === 'number' && Number.isInteger(value);
    case 'boolean':
      return typeof value === 'boolean';
    case 'object':
      return isPlainObject(value);
    case 'array':
      return Array.isArray(value);
    case 'null':
      return value === null;
    default:
      return true;
  }
}

function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

function describe(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}

function join(path: string, key: string): string {
  return path ? `${path}.${key}` : key;
}

function isString(v: unknown): v is string {
  return typeof v === 'string';
}
