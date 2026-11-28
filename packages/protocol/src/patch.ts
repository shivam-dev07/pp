import type { DeltaPatch } from './room.js';

/**
 * JSON patch application for the state delta channel (Section 3.3). Supports only the subset the
 * server emits: object keys and array indices in dotted paths, e.g. `room.players.3.name`.
 */

function splitPath(path: string): string[] {
  return path.split('.').filter((p) => p.length > 0);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Apply a single patch in place on the given root (callers pass a structured clone). */
export function applyPatch(root: unknown, patch: DeltaPatch): unknown {
  const parts = splitPath(patch.path);
  const last = parts.pop();
  if (!last) throw new Error('Patch path must not be empty');

  let cursor: unknown = root;
  for (const key of parts) {
    if (isRecord(cursor)) {
      cursor = cursor[key];
    } else if (Array.isArray(cursor)) {
      cursor = cursor[Number(key)];
    } else {
      throw new Error(`Cannot traverse path at "${key}"`);
    }
    if (cursor === undefined || cursor === null) {
      throw new Error(`Path "${patch.path}" does not exist`);
    }
  }

  if (isRecord(cursor)) {
    // Reflect.deleteProperty avoids dynamic `delete` on a computed key and, unlike assignment,
    // cannot walk the prototype chain for names like "__proto__". Params are server-generated.
    if (patch.op === 'remove') Reflect.deleteProperty(cursor, last);
    else cursor[last] = patch.value;
    return root;
  }
  if (Array.isArray(cursor)) {
    const idx = Number(last);
    if (!Number.isInteger(idx)) throw new Error(`Invalid array index "${last}"`);
    if (patch.op === 'remove') cursor.splice(idx, 1);
    else if (patch.op === 'add') cursor.splice(idx, 0, patch.value);
    else cursor[idx] = patch.value;
    return root;
  }
  throw new Error(`Patch target for "${patch.path}" is not a container`);
}

export function applyPatches<T>(base: T, patches: DeltaPatch[]): T {
  const clone = structuredClone(base);
  let out: unknown = clone;
  for (const patch of patches) out = applyPatch(out, patch);
  return out as T;
}
