import { useEffect } from 'react';

import type { Editor, Tool } from '../editor/editor';

type Shortcuts = {
    /** A dialog is up: it takes the keyboard, and Escape cancels it. */
    dialog: boolean;
    onCancelDialog: () => void;
    /** Editing (not playing): the editing keys work. */
    editing: boolean;
    editor: Editor | null;
    /** The splat element selected, which F frames, or null. */
    splat: number | null;
    undo: () => void;
    redo: () => void;
    /** The tool chosen, or null. */
    tool: Tool | null;
    /** Chooses a tool, or puts it down if it's the one chosen. */
    toggleTool: (tool: Tool) => void;
    /** Puts the tool chosen down. */
    putDownTool: () => void;
    /** Switches the view between orbit and fly. */
    toggleCameraMode: () => void;
    toggleTimeline: () => void;
    togglePreview: () => void;
};

// a keydown in a text field undoes the text, not the document
const typingIn = (target: EventTarget | null) =>
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement ||
    (target instanceof HTMLInputElement && target.type === 'text');

/**
 * Studio's keyboard, as SuperSplat's editor has it: ⌘Z undo, ⇧⌘Z (or ⌘Y) redo, and while editing
 * 1 move, 2 rotate, 3 scale, 4 place (each again, or Escape, puts the tool down), V orbit or fly, F frame the selection,
 * ⇧F frame it with what's below it, R reset the camera to the origin, T show or hide the timeline and P preview. W A S D, Q E and the arrows
 * are the view's own, as the visitor's. None while typing, or with Alt held.
 *
 * @param shortcuts - Whether a dialog is up or editing, and what the keys do.
 */
const useShortcuts = ({
    dialog,
    onCancelDialog,
    editing,
    editor,
    splat,
    undo,
    redo,
    tool,
    toggleTool,
    putDownTool,
    toggleCameraMode,
    toggleTimeline,
    togglePreview
}: Shortcuts) => {
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (dialog) {
                if (e.key === 'Escape') onCancelDialog();
                return;
            }
            if (!editing || typingIn(e.target)) return;
            const key = e.key.toLowerCase();
            if (e.metaKey || e.ctrlKey) {
                if (key === 'z' && !e.shiftKey) undo();
                else if ((key === 'z' && e.shiftKey) || key === 'y') redo();
                else return;
            } else if (e.altKey) {
                return;
            } else if (e.code === 'Digit1') {
                toggleTool('translate');
            } else if (e.code === 'Digit2') {
                toggleTool('rotate');
            } else if (e.code === 'Digit3') {
                toggleTool('scale');
            } else if (e.code === 'Digit4') {
                toggleTool('place');
            } else if (e.key === 'Escape' && tool && !e.defaultPrevented) {
                // after whatever Escape cancels first: a placing, a key selection, a menu
                putDownTool();
            } else if (key === 'v') {
                toggleCameraMode();
            } else if (key === 'f') {
                editor?.focus(splat ?? undefined, e.shiftKey);
            } else if (key === 'r') {
                editor?.resetCamera();
            } else if (key === 't') {
                toggleTimeline();
            } else if (key === 'p') {
                togglePreview();
            } else {
                return;
            }
            e.preventDefault();
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [
        dialog,
        onCancelDialog,
        editing,
        editor,
        splat,
        undo,
        redo,
        tool,
        toggleTool,
        putDownTool,
        toggleCameraMode,
        toggleTimeline,
        togglePreview
    ]);
};

export { useShortcuts };
