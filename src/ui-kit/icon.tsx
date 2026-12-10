import { useId } from 'react';

// The editor's SVG icons (copied from supersplat src/ui/svg, MIT), drawn inline so they take their
// colour from the text (`currentColor`), as the editor's createSvg does. Toolbar icons are drawn
// on a 38px canvas, panel, menu and tree icons on 16px, the chevron (arrow) on 12px. Where the
// editor has none (the transform tools, play, Studio's look sections and element kinds), the icon
// is lucide's (ISC, icons/LICENSE-lucide.txt), at 18px for toolbars and 16px otherwise.
const sources = import.meta.glob<string>('./icons/*.svg', { query: '?raw', import: 'default', eager: true });

const icons = new Map(
    Object.entries(sources).map(([path, svg]) => [path.slice('./icons/'.length, -'.svg'.length), svg])
);

/** The names of the kit's icons, the editor's file names without .svg. */
const iconNames = [...icons.keys()].sort();

type IconProps = {
    /** The icon's name, such as `shown`, `node-splat` or `select-box`. */
    name: string;
    /** Its width and height in px; the art's own size when not given. */
    size?: number;
    className?: string;
    /** Its accessible name; without one it's hidden from assistive technology, as decoration. */
    label?: string;
};

// The SVG at a size, its gradient ids made unique to this copy (several icons on a page would
// otherwise share, and the first's would win), as the editor's createIcon does
const prepare = (svg: string, size: number | undefined, suffix: string) => {
    let out = svg.replace(/\bid="([^"]+)"/g, `id="$1-${suffix}"`).replace(/url\(#([^)]+)\)/g, `url(#$1-${suffix})`);
    if (size !== undefined) {
        out = out.replace(/<svg([^>]*)>/, (_, attrs: string) => {
            const rest = attrs.replace(/\s(width|height)="[^"]*"/g, '');
            return `<svg${rest} width="${size}" height="${size}">`;
        });
    }
    return out;
};

/**
 * One of the editor's icons, coloured by the surrounding text.
 *
 * @param props - The icon's name, size, class and accessible name.
 * @returns The icon, or nothing for a name the kit doesn't have.
 */
const Icon = ({ name, size, className, label }: IconProps) => {
    const id = useId().replace(/[^a-zA-Z0-9-]/g, '');
    const svg = icons.get(name);
    if (!svg) {
        if (import.meta.env.DEV) console.warn(`The UI kit has no icon named ${name}`);
        return null;
    }
    return (
        <span
            className={className ? `kit-icon ${className}` : 'kit-icon'}
            role={label ? 'img' : undefined}
            aria-label={label}
            aria-hidden={label ? undefined : true}
            dangerouslySetInnerHTML={{ __html: prepare(svg, size, id) }}
        />
    );
};

export { Icon, iconNames };
