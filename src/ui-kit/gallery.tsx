import type { ReactNode } from 'react';

import { GalleryComponents } from './gallery-components';
import { GalleryKeyButtons, GalleryTimeline } from './gallery-timeline';
import { GalleryWhen } from './gallery-when';
import { Icon, iconNames } from './icon';

// Development only, at /ui-kit: the kit's tokens and components in every state, drawn in the kit's
// own style, to compare against screenshots of the SuperSplat editor. Components join as they're
// built.

type Swatch = { name: string; role: string };

const BACKGROUNDS: Swatch[] = [
    { name: '--kit-bg-canvas', role: 'behind the canvas' },
    { name: '--kit-bg-darkest', role: 'tooltips, menu row hover, wells' },
    { name: '--kit-bg-darker', role: 'dialog headers, selected rows, pressed' },
    { name: '--kit-bg-dark', role: 'title bars, toolbars, menus, inputs' },
    { name: '--kit-bg-primary', role: 'panel and dialog bodies, menu bar' },
    { name: '--kit-bg-lighter', role: 'scrollbar thumb, borders' },
    { name: '--kit-bg-light', role: 'separators' },
    { name: '--kit-tree-line', role: 'tree guide line' },
    { name: '--kit-toolbar-hover', role: 'toolbar button hover' },
    { name: '--kit-toolbar-well', role: 'toolbar well' }
];

const TEXT: Swatch[] = [
    { name: '--kit-text-primary', role: 'titles, values, hovered' },
    { name: '--kit-text-secondary', role: 'labels and control text' },
    { name: '--kit-text-dark', role: 'disabled, shortcuts, placeholders' },
    { name: '--kit-glyph-default', role: 'toolbar icons at rest, chevrons' },
    { name: '--kit-glyph-disabled', role: 'disabled icons' },
    { name: '--kit-placeholder', role: 'floating input placeholder' }
];

const ACCENTS: Swatch[] = [
    { name: '--kit-accent', role: 'active, on, selected, focus (editor: #f60)' },
    { name: '--kit-accent-hover-glyph', role: 'hovered header buttons (editor: #ff9900)' },
    { name: '--kit-accent-lighter', role: 'hovered accent text' },
    { name: '--kit-accent-soft', role: 'hover glow, focus ring' },
    { name: '--kit-accent-faint', role: 'selection fills, drop badges' },
    { name: '--kit-accent-2', role: 'dialog header icons, keyframes, warnings' },
    { name: '--kit-error', role: 'errors' },
    { name: '--kit-error-secondary', role: 'error ring on inputs' }
];

// the value a token resolves to on the page
const valueOf = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

const Section = ({ title, children }: { title: string; children: ReactNode }) => (
    <section className="overflow-hidden rounded-kit-island bg-kit-primary">
        <h2
            className="m-0 flex items-center px-2 text-kit-text uppercase"
            style={{
                height: 'var(--kit-header-height)',
                background: 'var(--kit-bg-dark)',
                fontWeight: 'var(--kit-font-weight-bold)'
            }}
        >
            {title}
        </h2>
        <div className="p-3">{children}</div>
    </section>
);

const Swatches = ({ list }: { list: Swatch[] }) => (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-2">
        {list.map((s) => (
            <div key={s.name} className="flex items-center gap-2" data-token={s.name}>
                <span
                    className="h-8 w-8 shrink-0 rounded-kit-control border border-kit-light"
                    style={{ background: `var(${s.name})` }}
                />
                <span className="min-w-0">
                    <span className="block font-kit-mono text-kit-text">{s.name.slice('--kit-'.length)}</span>
                    <span className="block text-kit-dim">
                        {valueOf(s.name)} · {s.role}
                    </span>
                </span>
            </div>
        ))}
    </div>
);

const SIZES: [string, string][] = [
    ['--kit-row-height', 'property, tree and modifier rows'],
    ['--kit-header-height', 'panel headers and section bars'],
    ['--kit-input-height', 'inputs'],
    ['--kit-button-height', 'buttons'],
    ['--kit-toolbar-control', 'toolbar controls (square)'],
    ['--kit-menu-row-height', 'menu rows']
];

const RADII = ['--kit-radius-island', '--kit-radius-button', '--kit-radius-small', '--kit-radius-control'];

const SHADOWS: [string, string][] = [
    ['--kit-glow-hover', 'hover glow (inputs, buttons, toggles)'],
    ['--kit-ring-focus', 'focus ring'],
    ['--kit-ring-error', 'error ring']
];

/** The gallery page. */
const Gallery = () => (
    <div
        className="min-h-full bg-kit-canvas p-4 text-kit-secondary"
        style={{ fontFamily: 'var(--kit-font-ui)', fontSize: 'var(--kit-font-size)' }}
    >
        <div className="mx-auto flex max-w-[1100px] flex-col gap-3">
            <h1 className="m-0 text-kit-text" style={{ fontSize: 'var(--kit-font-size-xl)', fontWeight: 600 }}>
                Studio UI kit
            </h1>
            <p className="m-0 text-kit-dim">
                The SuperSplat editor&apos;s tokens and components, with Studio&apos;s blue accent. Development only.
            </p>

            <Section title="Backgrounds">
                <Swatches list={BACKGROUNDS} />
            </Section>
            <Section title="Text and glyphs">
                <Swatches list={TEXT} />
            </Section>
            <Section title="Accent and states">
                <Swatches list={ACCENTS} />
            </Section>

            <Section title="Type">
                <div className="flex flex-col gap-2">
                    {(
                        [
                            ['--kit-font-size-xs', '10px: small buttons, placeholders, histogram stats'],
                            ['--kit-font-size-s', '11px: options section labels, status bar'],
                            ['--kit-font-size', '12px: everything else'],
                            ['--kit-font-size-m', '13px: header glyphs'],
                            ['--kit-font-size-l', '14px: menu glyphs, rename input'],
                            ['--kit-font-size-xl', '16px: toolbar glyphs, popup icons']
                        ] as const
                    ).map(([name, role]) => (
                        <div key={name} className="flex items-baseline gap-4">
                            <span className="w-28 shrink-0 font-kit-mono text-kit-dim">{name.slice(6)}</span>
                            <span className="text-kit-text" style={{ fontSize: `var(${name})` }}>
                                Field of View · Frame Selection
                            </span>
                            <span className="text-kit-dim">{role}</span>
                        </div>
                    ))}
                    <div className="flex items-baseline gap-4">
                        <span className="w-28 shrink-0 font-kit-mono text-kit-dim">bold</span>
                        <span className="text-kit-text uppercase" style={{ fontWeight: 'var(--kit-font-weight-bold)' }}>
                            Scene Manager · Transform
                        </span>
                        <span className="text-kit-dim">titles and section labels, upper case</span>
                    </div>
                    <div className="flex items-baseline gap-4">
                        <span className="w-28 shrink-0 font-kit-mono text-kit-dim">mono</span>
                        <span className="font-kit-mono text-kit-secondary">0.000 1.250 -180 2,080,000</span>
                        <span className="text-kit-dim">inputs and values (IBM Plex Mono)</span>
                    </div>
                </div>
            </Section>

            <Section title="Sizes and radii">
                <div className="flex flex-col gap-2">
                    {SIZES.map(([name, role]) => (
                        <div key={name} className="flex items-center gap-4" data-token={name}>
                            <span className="w-40 shrink-0 font-kit-mono text-kit-dim">
                                {name.slice(6)} {valueOf(name)}
                            </span>
                            <span
                                className="rounded-kit-control bg-kit-dark"
                                style={{
                                    height: `var(${name})`,
                                    width: name === '--kit-toolbar-control' ? `var(${name})` : 160
                                }}
                            />
                            <span className="text-kit-dim">{role}</span>
                        </div>
                    ))}
                    <div className="mt-2 flex flex-wrap gap-4">
                        {RADII.map((name) => (
                            <div key={name} className="flex flex-col items-center gap-1" data-token={name}>
                                <span
                                    className="h-12 w-20 border border-kit-light bg-kit-dark"
                                    style={{ borderRadius: `var(${name})` }}
                                />
                                <span className="font-kit-mono text-kit-dim">
                                    {name.slice(13)} {valueOf(name)}
                                </span>
                            </div>
                        ))}
                    </div>
                </div>
            </Section>

            <Section title="Shadows">
                <div className="flex flex-wrap gap-6">
                    {SHADOWS.map(([name, role]) => (
                        <div key={name} className="flex flex-col items-center gap-2" data-token={name}>
                            <span
                                className="h-6 w-28 rounded-kit-control bg-kit-dark"
                                style={{ boxShadow: `var(${name})` }}
                            />
                            <span className="text-kit-dim">{role}</span>
                        </div>
                    ))}
                    <div className="flex flex-col items-center gap-2">
                        <span
                            className="h-6 w-28 rounded-kit-island bg-kit-dark"
                            style={{ filter: 'var(--kit-shadow-float)' }}
                        />
                        <span className="text-kit-dim">menus and dialogs</span>
                    </div>
                </div>
            </Section>

            <section className="flex flex-col gap-2">
                <h2 className="m-0 text-kit-text" style={{ fontSize: 'var(--kit-font-size-m)', fontWeight: 600 }}>
                    Components
                </h2>
                <p className="m-0 text-kit-dim">
                    Live: type, drag a number&apos;s handle (Shift for fine steps), use the arrow keys, collapse
                    sections.
                </p>
                <GalleryComponents />
            </section>

            <section className="flex flex-col gap-2" data-gallery="timeline">
                <h2 className="m-0 text-kit-text" style={{ fontSize: 'var(--kit-font-size-m)', fontWeight: 600 }}>
                    Timeline
                </h2>
                <p className="m-0 text-kit-dim">
                    Play, scrub the ruler, drag the orange end, scroll sideways to pan, Ctrl or Cmd with the wheel (or
                    the wheel over the ruler) to zoom, middle-drag to pan, drag the line beside the list. Click a key to
                    select it, Ctrl or Cmd to toggle, drag on an empty lane to box-select; drag keys to move them (Shift
                    copies, Alt doesn&apos;t snap, Escape cancels); Delete, ⌘C, ⌘X, ⌘V at the playhead, the arrow keys
                    nudge; double-click a lane to add a key, right-click for a menu. The group rows sum up their
                    tracks&apos; keys; the rotation repeats every 2 seconds, its repeats locked.
                </p>
                <GalleryTimeline />
                <GalleryKeyButtons />
            </section>

            <section className="flex flex-col gap-2" data-gallery="events">
                <h2 className="m-0 text-kit-text" style={{ fontSize: 'var(--kit-font-size-m)', fontWeight: 600 }}>
                    When rows
                </h2>
                <p className="m-0 text-kit-dim">
                    What makes a thing happen, edited on the thing: remove a row with its cross, add one from the
                    picker, a source then its event. A row can carry a warning.
                </p>
                <GalleryWhen />
            </section>

            <Section title={`Icons (${iconNames.length}), at their drawn size`}>
                <p className="mt-0 mb-2 text-kit-dim">
                    Toolbar icons are drawn on a 38px canvas; panel, menu and tree icons on 16px; the chevron on 12px.
                    Hover for the accent.
                </p>
                <div className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-1">
                    {iconNames.map((name) => (
                        <div
                            key={name}
                            className="group flex items-center gap-2 rounded-kit-control px-2 py-1 text-kit-glyph hover:bg-kit-dark hover:text-kit-accent"
                            data-icon={name}
                        >
                            <span className="flex h-[38px] w-[38px] shrink-0 items-center justify-center overflow-hidden [&_svg]:max-h-[38px] [&_svg]:max-w-[38px]">
                                <Icon name={name} />
                            </span>
                            <span className="truncate text-kit-secondary group-hover:text-kit-text">{name}</span>
                        </div>
                    ))}
                </div>
            </Section>
        </div>
    </div>
);

export { Gallery };
