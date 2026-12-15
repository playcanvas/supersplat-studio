// Audio files coming into a project, for sounds: picked or dropped, then copied in as splats are.

// the formats browsers play, by extension
const AUDIO_EXTENSIONS = ['.mp3', '.ogg', '.oga', '.opus', '.wav', '.m4a', '.aac', '.flac', '.webm'];

/**
 * Whether a file is audio, by its name.
 *
 * @param name - The file name.
 * @returns Whether it is.
 */
const isAudio = (name: string) => AUDIO_EXTENSIONS.some((ext) => name.toLowerCase().endsWith(ext));

/**
 * Asks for audio files to add as sounds.
 *
 * @returns The files, none if the user cancelled.
 */
const pickAudio = async (): Promise<FileSystemFileHandle[]> => {
    try {
        return await window.showOpenFilePicker({
            multiple: true,
            types: [{ description: 'Audio', accept: { 'audio/*': AUDIO_EXTENSIONS } }]
        });
    } catch (err) {
        if ((err as Error).name === 'AbortError') return [];
        throw err;
    }
};

export { isAudio, pickAudio };
