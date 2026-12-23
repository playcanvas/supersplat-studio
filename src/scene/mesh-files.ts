// Mesh files coming into a project, for meshes: picked or dropped, then copied in as audio is.

/**
 * Whether a file is a mesh, by its name: a .glb.
 *
 * @param name - The file name.
 * @returns Whether it is.
 */
const isMesh = (name: string) => name.toLowerCase().endsWith('.glb');

/**
 * Asks for .glb files to add as meshes.
 *
 * @returns The files, none if the user cancelled.
 */
const pickMeshes = async (): Promise<FileSystemFileHandle[]> => {
    try {
        return await window.showOpenFilePicker({
            multiple: true,
            types: [{ description: 'Mesh (.glb)', accept: { 'model/gltf-binary': ['.glb'] } }]
        });
    } catch (err) {
        if ((err as Error).name === 'AbortError') return [];
        throw err;
    }
};

export { isMesh, pickMeshes };
