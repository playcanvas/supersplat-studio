import type * as React from 'react';

import { cn } from '../lib/cn';

// shadcn/ui's button, with the variants and sizes Studio uses written out as plain maps

const BASE =
    "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium transition-all disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg:not([class*='size-'])]:size-4 shrink-0 [&_svg]:shrink-0 outline-none focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px]";

const VARIANTS = {
    default: 'bg-primary text-primary-foreground hover:bg-primary/90',
    outline:
        'border bg-background shadow-xs hover:bg-accent hover:text-accent-foreground dark:bg-input/30 dark:border-input dark:hover:bg-input/50',
    ghost: 'hover:bg-accent hover:text-accent-foreground dark:hover:bg-accent/50',
    link: 'text-primary underline-offset-4 hover:underline'
};

const SIZES = {
    default: 'h-9 px-4 py-2 has-[>svg]:px-3',
    sm: 'h-8 rounded-md gap-1.5 px-3 has-[>svg]:px-2.5'
};

type ButtonProps = React.ComponentProps<'button'> & {
    variant?: keyof typeof VARIANTS;
    size?: keyof typeof SIZES;
};

function Button({ className, variant = 'default', size = 'default', type = 'button', ...props }: ButtonProps) {
    return (
        <button
            data-slot="button"
            type={type}
            className={cn(BASE, VARIANTS[variant], SIZES[size], className)}
            {...props}
        />
    );
}

export { Button };
