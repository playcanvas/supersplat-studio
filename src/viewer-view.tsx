import type { ExperienceSettingsV3 } from '@playcanvas/supersplat-viewer/settings';
import { createViewer } from '@playcanvas/supersplat-viewer/viewer';
import type { ViewerHandle } from '@playcanvas/supersplat-viewer/viewer';
import { useEffect, useRef, useState } from 'react';
import '@playcanvas/supersplat-viewer/viewer.css';

import type { SceneSource } from './scene/load';

type ViewerViewProps = {
    source: SceneSource;
    /** The document as opened, which the viewer is created with. */
    initial: ExperienceSettingsV3;
    /** The document as edited. */
    document: ExperienceSettingsV3;
    onViewer?: (viewer: ViewerHandle | null) => void;
};

/**
 * The viewer, showing the document. Studio has no renderer of its own: the viewer is created
 * once per open scene with the document as its settings, and every edit after that goes to
 * `applySettings`, the path loading takes too.
 */
const ViewerView = ({ source, initial, document, onViewer }: ViewerViewProps) => {
    const container = useRef<HTMLDivElement>(null);
    const [viewer, setViewer] = useState<ViewerHandle | null>(null);
    const [error, setError] = useState<string | null>(null);
    // the document the viewer was created with or last given
    const applied = useRef<ExperienceSettingsV3 | null>(null);

    // one viewer per open scene. It reads the document's relative asset urls through the scene's
    // base: a folder's are served by Studio's service worker
    useEffect(() => {
        let cancelled = false;
        let handle: ViewerHandle | null = null;
        applied.current = initial;
        createViewer({
            container: container.current!,
            settings: initial,
            // relative asset paths map into the folder (or served directory)
            resolveFile: (path) => new URL(path, source.base).href,
            onInfo: false
        }).then(
            (created) => {
                if (cancelled) {
                    created.destroy();
                    return;
                }
                handle = created;
                setViewer(created);
                setError(null);
            },
            (err: Error) => {
                if (!cancelled) setError(err.message);
            }
        );
        return () => {
            cancelled = true;
            handle?.destroy();
            setViewer(null);
        };
    }, [source, initial]);

    useEffect(() => onViewer?.(viewer), [viewer, onViewer]);

    // every edit after creation
    useEffect(() => {
        if (!viewer || applied.current === document) return;
        applied.current = document;
        viewer.applySettings(document);
    }, [viewer, document]);

    return (
        <div className="viewer-view">
            <div className="viewer-container" ref={container} />
            {error && <div className="viewer-error">{error}</div>}
        </div>
    );
};

export { ViewerView };
