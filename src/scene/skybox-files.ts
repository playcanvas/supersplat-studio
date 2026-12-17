// Skybox images coming into a project, as superspl.at takes them: an equirect .webp already RGBP
// encoded, or a Radiance .hdr, converted to one. Picked or dropped, then copied in.

import { convertHdr } from '../convert/skybox/run-skybox';

/**
 * Whether a file is a skybox image, by its name.
 *
 * @param name - The file name.
 * @returns Whether it is.
 */
const isSkybox = (name: string) => /\.(hdr|webp)$/i.test(name);

/**
 * A skybox image as the project keeps it: a .webp as it is, a .hdr converted to one.
 *
 * @param file - The image.
 * @returns The .webp.
 */
const skyboxImage = (file: File) => (/\.hdr$/i.test(file.name) ? convertHdr(file) : Promise.resolve(file));

/**
 * Asks for a skybox image.
 *
 * @returns The file, or null if the user cancelled.
 */
const pickSkybox = async (): Promise<FileSystemFileHandle | null> => {
    try {
        const [handle] = await window.showOpenFilePicker({
            types: [
                {
                    description: 'Equirect skybox (.hdr, or an RGBP .webp)',
                    accept: { 'image/webp': ['.webp'], 'image/vnd.radiance': ['.hdr'] }
                }
            ]
        });
        return handle ?? null;
    } catch (err) {
        if ((err as Error).name === 'AbortError') return null;
        throw err;
    }
};

export { isSkybox, pickSkybox, skyboxImage };
