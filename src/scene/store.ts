// The open document, its id side table and its undo history. Every change goes through here; the
// viewer is given each new document and works out what changed by reference.

import type { ExperienceSettingsV3 } from '@playcanvas/supersplat-viewer/settings';
import { useCallback, useMemo, useReducer } from 'react';

import { setIn } from './edit';
import type { Path } from './edit';
import { makeIds, syncAnimationIds } from './ops';
import type { Scene } from './ops';

// Edits to the same value this close together are one undo step: a slider drag, typing a number
const COALESCE_MS = 800;
const HISTORY = 200;

type State = {
    scene: Scene | null;
    past: Scene[];
    future: Scene[];
    // the value the last edit changed, and when, for coalescing
    lastPath: string | null;
    lastTime: number;
    // edits made between group-start and group-end are one undo step, as a section's paste
    grouping?: boolean;
};

type Action =
    | { type: 'reset'; doc: ExperienceSettingsV3 | null }
    | { type: 'edit'; path: Path; value: unknown; time: number }
    | { type: 'apply'; scene: Scene }
    | { type: 'amend'; scene: Scene }
    | { type: 'group-start' }
    | { type: 'group-end' }
    | { type: 'undo' }
    | { type: 'redo' };

const push = (state: State, scene: Scene): State => ({
    scene,
    past: [...state.past, state.scene!].slice(-HISTORY),
    future: [],
    lastPath: null,
    lastTime: 0
});

const reducer = (state: State, action: Action): State => {
    switch (action.type) {
        case 'reset':
            return {
                scene: action.doc ? { doc: action.doc, ids: makeIds(action.doc) } : null,
                past: [],
                future: [],
                lastPath: null,
                lastTime: 0
            };
        case 'edit': {
            if (!state.scene) return state;
            const doc = setIn(state.scene.doc, action.path, action.value);
            // an edit to the animations keeps their ids in step
            const ids = action.path[0] === 'animations' ? syncAnimationIds(state.scene.ids, doc) : state.scene.ids;
            const scene = { doc, ids };
            if (state.grouping) return { ...state, scene };
            const key = JSON.stringify(action.path);
            if (key === state.lastPath && action.time - state.lastTime < COALESCE_MS) {
                return { ...state, scene, lastTime: action.time };
            }
            return { ...push(state, scene), lastPath: key, lastTime: action.time };
        }
        case 'apply':
            return state.scene ? push(state, action.scene) : state;
        // the step a group's edits make, taken before them
        case 'group-start':
            return state.scene ? { ...push(state, state.scene), grouping: true } : state;
        case 'group-end': {
            if (!state.grouping) return state;
            // a group that changed nothing leaves no step
            const unchanged = state.past[state.past.length - 1] === state.scene;
            return { ...state, past: unchanged ? state.past.slice(0, -1) : state.past, grouping: false };
        }
        // a change that finishes the current step, such as the start camera its first splat gives:
        // undo takes both back together
        case 'amend':
            return state.scene ? { ...state, scene: action.scene, lastPath: null } : state;
        case 'undo': {
            const previous = state.past[state.past.length - 1];
            if (!previous || !state.scene) return state;
            return {
                scene: previous,
                past: state.past.slice(0, -1),
                future: [state.scene, ...state.future],
                lastPath: null,
                lastTime: 0
            };
        }
        case 'redo': {
            const next = state.future[0];
            if (!next || !state.scene) return state;
            return {
                scene: next,
                past: [...state.past, state.scene],
                future: state.future.slice(1),
                lastPath: null,
                lastTime: 0
            };
        }
    }
};

/**
 * The document store.
 *
 * @returns The scene and the ways to change it.
 */
const useDocumentStore = () => {
    const [state, dispatch] = useReducer(reducer, { scene: null, past: [], future: [], lastPath: null, lastTime: 0 });
    const reset = useCallback((doc: ExperienceSettingsV3 | null) => dispatch({ type: 'reset', doc }), []);
    const edit = useCallback(
        (path: Path, value: unknown) => dispatch({ type: 'edit', path, value, time: performance.now() }),
        []
    );
    const apply = useCallback((scene: Scene) => dispatch({ type: 'apply', scene }), []);
    const amend = useCallback((scene: Scene) => dispatch({ type: 'amend', scene }), []);
    const group = useCallback((run: () => void) => {
        dispatch({ type: 'group-start' });
        run();
        dispatch({ type: 'group-end' });
    }, []);
    const undo = useCallback(() => dispatch({ type: 'undo' }), []);
    const redo = useCallback(() => dispatch({ type: 'redo' }), []);
    return useMemo(
        () => ({
            scene: state.scene,
            canUndo: state.past.length > 0,
            canRedo: state.future.length > 0,
            reset,
            edit,
            apply,
            amend,
            group,
            undo,
            redo
        }),
        [state, reset, edit, apply, amend, group, undo, redo]
    );
};

type DocumentStore = ReturnType<typeof useDocumentStore>;

export type { DocumentStore };
export { useDocumentStore };
