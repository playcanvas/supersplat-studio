// The parts of the File System Access API that TypeScript's dom library doesn't declare yet
// (Chromium-only).

type FileSystemPermissionMode = 'read' | 'readwrite';

interface FileSystemHandle {
    queryPermission(options?: { mode?: FileSystemPermissionMode }): Promise<PermissionState>;
    requestPermission(options?: { mode?: FileSystemPermissionMode }): Promise<PermissionState>;
}

interface FileSystemDirectoryHandle {
    entries(): AsyncIterableIterator<[string, FileSystemHandle]>;
}

interface Window {
    showDirectoryPicker(options?: { mode?: FileSystemPermissionMode }): Promise<FileSystemDirectoryHandle>;
    showOpenFilePicker(options?: {
        multiple?: boolean;
        types?: { description?: string; accept: Record<string, string[]> }[];
    }): Promise<FileSystemFileHandle[]>;
}
