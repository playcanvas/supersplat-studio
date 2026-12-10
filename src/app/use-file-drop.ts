import { useEffect, useRef, useState } from 'react';

/** A file dropped on the window, with its handle where the browser gives one. */
type DroppedFile = { file: File; handle: FileSystemFileHandle | null };

/**
 * Files dropped anywhere on the window. The browser never opens a dropped file (it would leave
 * Studio); a drop while there's a reason to refuse it is refused with that reason.
 *
 * @param refusal - Why a drop now would be refused, or null to take it.
 * @param onDrop - Takes the files dropped, with their handles.
 * @param onRefused - Told the reason, when a drop is refused.
 * @returns Whether files are being dragged over the window.
 */
const useFileDrop = (
    refusal: string | null,
    onDrop: (files: DroppedFile[]) => void,
    onRefused: (reason: string) => void
) => {
    const [dragging, setDragging] = useState(false);
    // the latest of each, for listeners set up once
    const latest = useRef({ refusal, onDrop, onRefused });
    useEffect(() => {
        latest.current = { refusal, onDrop, onRefused };
    });

    useEffect(() => {
        let depth = 0;
        const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files');
        const onEnter = (e: DragEvent) => {
            if (!hasFiles(e)) return;
            depth++;
            setDragging(true);
        };
        const onLeave = (e: DragEvent) => {
            if (!hasFiles(e) || --depth > 0) return;
            depth = 0;
            setDragging(false);
        };
        const onOver = (e: DragEvent) => {
            if (!hasFiles(e)) return;
            e.preventDefault();
            e.dataTransfer!.dropEffect = latest.current.refusal ? 'none' : 'copy';
        };
        const onDropped = (e: DragEvent) => {
            if (!hasFiles(e)) return;
            e.preventDefault();
            depth = 0;
            setDragging(false);
            const { refusal: reason, onDrop: take, onRefused: refuse } = latest.current;
            if (reason) {
                refuse(reason);
                return;
            }
            // read now, handles included: the list empties once the event is over
            const items = [...e.dataTransfer!.items].filter((item) => item.kind === 'file') as (DataTransferItem & {
                getAsFileSystemHandle?: () => Promise<FileSystemHandle | null>;
            })[];
            const pending = items.flatMap((item) => {
                const file = item.getAsFile();
                return file ? [{ file, handle: item.getAsFileSystemHandle?.() ?? null }] : [];
            });
            void Promise.all(
                pending.map(async ({ file, handle }) => {
                    const h = await handle?.catch(() => null);
                    return { file, handle: h?.kind === 'file' ? (h as FileSystemFileHandle) : null };
                })
            ).then(take);
        };
        window.addEventListener('dragenter', onEnter);
        window.addEventListener('dragleave', onLeave);
        window.addEventListener('dragover', onOver);
        window.addEventListener('drop', onDropped);
        return () => {
            window.removeEventListener('dragenter', onEnter);
            window.removeEventListener('dragleave', onLeave);
            window.removeEventListener('dragover', onOver);
            window.removeEventListener('drop', onDropped);
        };
    }, []);

    return dragging;
};

export type { DroppedFile };
export { useFileDrop };
