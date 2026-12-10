import { useEffect } from 'react';

import type { Editor, Tool } from '../editor/editor';

type Shortcuts = {
    /** A dialog is up: it takes the keyboard, and Escape cancels it. */
    dialog: boolean;
    onCancelDialog: () => void;
    /** Editing (not playing): the editing keys work. */
    editing: boolean;
    editor: Editor | null;
    undo: () => void;
    redo: () => void;
    setTool: (tool: Tool) => void;
};

// a keydown in a text field undoes the text, not the document
const typingIn = (target: EventTarget | null) =>
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement ||
    (target instanceof HTMLInputElement && target.type === 'text');

/**
 * Studio's keyboard: ⌘Z undo, ⇧⌘Z (or ⌘Y) redo, and while editing W move, E rotate and F frame
 * the selection. None while typing, flying, or with Alt held.
 *
 * @param shortcuts - Whether a dialog is up or editing, and what the keys do.
 */
const useShortcuts = ({ dialog, onCancelDialog, editing, editor, undo, redo, setTool }: Shortcuts) => {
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
            } else if (e.altKey || editor?.camera.flying) {
                return;
            } else if (key === 'w') {
                setTool('translate');
            } else if (key === 'e') {
                setTool('rotate');
            } else if (key === 'f') {
                editor?.focus();
            } else {
                return;
            }
            e.preventDefault();
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [dialog, onCancelDialog, editing, editor, undo, redo, setTool]);
};

export { useShortcuts };
