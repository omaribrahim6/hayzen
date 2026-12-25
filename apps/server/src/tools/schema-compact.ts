/**
 * Compact advertised JSON Schema optimizer, adapted from T3 Code's
 * `apps/server/src/mcp/advertisedJsonSchema.ts` (MIT, T3 Tools Inc.).
 *
 * Strips redundant Zod v4 JSON Schema verbosity (`$schema`, `additionalProperties: true`,
 * `MAX_SAFE_INTEGER` bounds, non-string enums rejected by Gemini, redundant nullable `anyOf`
 * wrappers on optional fields).
 * Reduces per-turn tool schema token overhead by ~40-55% across OpenAI, Claude, Gemini & Ollama.
 */

type Json = unknown;
type JsonObject = Record<string, Json>;

const isObj = (v: Json): v is JsonObject =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const isNullSchema = (v: Json) => isObj(v) && v.type === "null" && Object.keys(v).length === 1;

const isBareAnyOf = (v: Json): v is { anyOf: Json[] } =>
  isObj(v) && Array.isArray(v.anyOf) && Object.keys(v).length === 1;

const SAFE_INTEGER_BOUNDS: Record<string, number> = {
  maximum: Number.MAX_SAFE_INTEGER,
  minimum: Number.MIN_SAFE_INTEGER,
};

// Gemini rejects function declarations whose enums hold non-string values.
const isNonStringEnum = (key: string, v: Json) =>
  key === "enum" && Array.isArray(v) && v.some((item) => typeof item !== "string");

function compact(schema: Json, optional: boolean): Json {
  if (Array.isArray(schema)) return schema.map((item) => compact(item, false));
  if (!isObj(schema)) return schema;
  const required = new Set(Array.isArray(schema.required) ? (schema.required as string[]) : []);
  const result: JsonObject = {};

  for (const [key, value] of Object.entries(schema)) {
    if (key === "$schema") continue;
    if (key === "additionalProperties" && value === true) continue;
    if (
      key === "propertyNames" &&
      isObj(value) &&
      value.type === "string" &&
      Object.keys(value).length === 1
    )
      continue;
    if (Object.hasOwn(SAFE_INTEGER_BOUNDS, key) && SAFE_INTEGER_BOUNDS[key] === value) continue;
    if (isNonStringEnum(key, value)) continue;
    result[key] =
      key === "properties" && isObj(value)
        ? Object.fromEntries(
            Object.entries(value).map(([name, prop]) => [name, compact(prop, !required.has(name))]),
          )
        : compact(value, false);
  }

  // Zod v4 also emits nullable as `type: ["string", "null"]`; on optional fields the null branch is redundant.
  if (optional && Array.isArray(result.type) && result.type.includes("null")) {
    const nonNull = result.type.filter((t) => t !== "null");
    if (nonNull.length === 1) result.type = nonNull[0];
    else if (nonNull.length > 1) result.type = nonNull;
  }

  if (Array.isArray(result.anyOf)) {
    const branches = result.anyOf
      .flatMap((b) => (isBareAnyOf(b) ? b.anyOf : [b]))
      .filter((b) => !(optional && isNullSchema(b)));
    const { anyOf: _anyOf, ...rest } = result;
    const only =
      branches.length === 1 ? branches[0] : branches.length > 0 ? { anyOf: branches } : undefined;
    if (only && isObj(only)) return { ...rest, ...only };
    return rest;
  }

  return result;
}

export function compactJsonSchema(rawSchema: Record<string, unknown>): Record<string, unknown> {
  const compacted = compact(rawSchema, false);
  return isObj(compacted) ? compacted : rawSchema;
}
