// Immutable edits to the document. The viewer's applySettings tells what changed by reference,
// so every edit copies the objects on the path to the value it changes and shares the rest.

type Path = readonly (string | number)[];

/**
 * Returns a copy of `root` with the value at `path` replaced, copying only the objects along the
 * path. `undefined` removes the key (or array entry's key) at the end of the path.
 *
 * @param root - The object to edit.
 * @param path - Keys and indices to the value.
 * @param value - The new value.
 * @returns The edited copy.
 */
const setIn = <T>(root: T, path: Path, value: unknown): T => {
    if (path.length === 0) return value as T;
    const [key, ...rest] = path;
    const current = (root as Record<string | number, unknown> | undefined)?.[key];
    const next = setIn(current, rest, value);
    if (Array.isArray(root)) {
        const copy = root.slice();
        copy[key as number] = next;
        return copy as T;
    }
    const copy = { ...(root as object) } as Record<string | number, unknown>;
    if (next === undefined) {
        delete copy[key];
    } else {
        copy[key] = next;
    }
    return copy as T;
};

/** Reads the value at `path`, or undefined. */
const getIn = (root: unknown, path: Path): unknown =>
    path.reduce<unknown>((value, key) => (value as Record<string | number, unknown> | undefined)?.[key], root);

export type { Path };
export { getIn, setIn };
