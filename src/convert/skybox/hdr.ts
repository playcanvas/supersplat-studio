// A Radiance .hdr equirect image as the RGBP-encoded pixels an image skybox is stored in, the way
// superspl.at converts one: the engine's HdrParser reads the RGBE pixels, and each is decoded as
// the engine's decodeRGBE and packed as its encodeRGBP, here on the CPU, row for row.

/** An image's 8-bit RGBA pixels, row by row from the top. */
type Pixels = { rgba: Uint8Array; width: number; height: number };

// The header's text lines, through the resolution line after the empty one that ends them, and
// where the pixels start; null when there's none in the first 64KB
const readHeader = (bytes: Uint8Array) => {
    const lines: string[] = [];
    let start = 0;
    for (let i = 0; i < Math.min(bytes.length, 65536); i++) {
        if (bytes[i] !== 10) continue;
        const line = String.fromCharCode(...bytes.subarray(start, i));
        start = i + 1;
        // the resolution line follows the empty line that ends the header
        if (lines.length && lines[lines.length - 1] === '') return { lines: [...lines, line], offset: start };
        lines.push(line);
    }
    return null;
};

/**
 * Reads a Radiance .hdr file's RGBE pixels: flat, or run-length encoded by scanline.
 *
 * @param buffer - The file.
 * @returns Its RGBE pixels, row by row from the top, or why it can't be read.
 */
const readHdr = (buffer: ArrayBuffer): Pixels | string => {
    const bytes = new Uint8Array(buffer);
    const header = readHeader(bytes);
    if (!header || !(header.lines[0].startsWith('#?RADIANCE') || header.lines[0].startsWith('#?RGBE'))) {
        return 'it isn’t a Radiance .hdr file';
    }
    if (!header.lines.some((line) => line.startsWith('FORMAT=32-bit_rle_rgbe'))) {
        return 'only RGBE .hdr files are supported';
    }
    const resolution = header.lines[header.lines.length - 1].split(' ');
    if (resolution.length !== 4 || resolution[2] !== '+X' || !['-Y', '+Y'].includes(resolution[0])) {
        return 'its pixels are in an order Studio doesn’t read';
    }
    const height = parseInt(resolution[1], 10);
    const width = parseInt(resolution[3], 10);
    // -Y: the first scanline is the top; +Y, the bottom
    const top = resolution[0] === '-Y';
    const rgba = new Uint8Array(width * height * 4);
    let at = header.offset;
    const flat = () => {
        if (bytes.length - at !== rgba.length) return 'it ends early';
        for (let y = 0; y < height; y++) {
            const row = top ? y : height - 1 - y;
            rgba.set(bytes.subarray(at + y * width * 4, at + (y + 1) * width * 4), row * width * 4);
        }
        return { rgba, width, height };
    };
    // a scanline of the new run-length encoding starts 2, 2, then its width
    if (width < 8 || width > 0x7fff || bytes[at] !== 2 || bytes[at + 1] !== 2 || bytes[at + 2] & 0x80) return flat();
    for (let y = 0; y < height; y++) {
        if (bytes[at] !== 2 || bytes[at + 1] !== 2 || (bytes[at + 2] << 8) + bytes[at + 3] !== width) {
            return 'its pixels are damaged';
        }
        at += 4;
        const row = (top ? y : height - 1 - y) * width * 4;
        for (let channel = 0; channel < 4; channel++) {
            for (let x = 0; x < width;) {
                let count = bytes[at++];
                if (count > 128) {
                    count -= 128;
                    if (x + count > width) return 'its pixels are damaged';
                    const value = bytes[at++];
                    for (let i = 0; i < count; i++) rgba[row + channel + 4 * x++] = value;
                } else {
                    if (count === 0 || x + count > width) return 'its pixels are damaged';
                    for (let i = 0; i < count; i++) rgba[row + channel + 4 * x++] = bytes[at++];
                }
            }
        }
        if (at > bytes.length) return 'it ends early';
    }
    return { rgba, width, height };
};

/**
 * Packs RGBE pixels as RGBP: each colour decoded to linear (the engine's decodeRGBE), its square
 * root scaled into 8 bits by a factor kept in alpha, which holds up to 8 times white (its
 * encodeRGBP). Alpha is kept off 0, which the engine gives the brightest pixels: lossless WebP
 * doesn't keep the colour under a fully transparent pixel, so the sun would lose its colour. The
 * brightest then hold 63.6 times white in linear rather than 64.
 *
 * @param rgbe - RGBE pixels.
 * @returns RGBP pixels, in the same order.
 */
const rgbeToRgbp = (rgbe: Uint8Array) => {
    const out = new Uint8Array(rgbe.length);
    for (let i = 0; i < rgbe.length; i += 4) {
        const e = rgbe[i + 3];
        const scale = e === 0 ? 0 : 2 ** (e - 128) / 255;
        const r = Math.sqrt(rgbe[i] * scale);
        const g = Math.sqrt(rgbe[i + 1] * scale);
        const b = Math.sqrt(rgbe[i + 2] * scale);
        const max = Math.min(8, Math.max(1, r, g, b));
        const v = Math.max(1, Math.ceil((1 - (max - 1) / 7) * 255)) / 255;
        const d = 8 - 7 * v;
        out[i] = Math.round(Math.min(1, r / d) * 255);
        out[i + 1] = Math.round(Math.min(1, g / d) * 255);
        out[i + 2] = Math.round(Math.min(1, b / d) * 255);
        out[i + 3] = Math.round(v * 255);
    }
    return out;
};

export type { Pixels };
export { readHdr, rgbeToRgbp };
