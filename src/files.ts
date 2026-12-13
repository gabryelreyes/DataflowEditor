// Opening and saving spec files. Uses the File System Access API where the
// browser has it (Chromium, on https or localhost), so "Save" writes back to
// the opened file. Elsewhere it falls back to a file input and a download.

type FileHandle = FileSystemFileHandle

interface PickerWindow {
  showOpenFilePicker?: (options?: object) => Promise<FileHandle[]>
  showSaveFilePicker?: (options?: object) => Promise<FileHandle>
}

const pickers = (): PickerWindow => window as unknown as PickerWindow

const FILE_TYPES = [
  { description: 'Dataflow spec (YAML)', accept: { 'application/yaml': ['.yaml', '.yml'] } },
]

const isCancel = (error: unknown) => error instanceof DOMException && error.name === 'AbortError'

export interface OpenedFile {
  name: string
  text: string
  /** Present when the file can be written back in place. */
  handle: FileHandle | null
}

/** Lets the user pick a file. Resolves to null if they cancel. */
export async function openFile(): Promise<OpenedFile | null> {
  const picker = pickers().showOpenFilePicker
  if (picker) {
    try {
      const [handle] = await picker.call(window, { types: FILE_TYPES })
      if (!handle) return null
      const file = await handle.getFile()
      return { name: file.name, text: await file.text(), handle }
    } catch (error) {
      if (isCancel(error)) return null
      throw error
    }
  }

  return new Promise((resolve, reject) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = '.yaml,.yml,text/yaml,application/yaml'
    input.addEventListener('cancel', () => resolve(null))
    input.addEventListener('change', () => {
      const file = input.files?.[0]
      if (!file) return resolve(null)
      file.text().then((text) => resolve({ name: file.name, text, handle: null }), reject)
    })
    input.click()
  })
}

export interface SavedFile {
  name: string
  handle: FileHandle | null
}

/**
 * Writes to `handle` if there is one, otherwise asks where to save. Without the
 * File System Access API the file is downloaded. Resolves to null on cancel.
 */
export async function saveFile(
  name: string,
  text: string,
  handle: FileHandle | null,
): Promise<SavedFile | null> {
  try {
    const picker = pickers().showSaveFilePicker
    const target = handle ?? (picker ? await picker.call(window, { suggestedName: name, types: FILE_TYPES }) : null)
    if (target) {
      const writable = await target.createWritable()
      await writable.write(text)
      await writable.close()
      return { name: target.name, handle: target }
    }
  } catch (error) {
    if (isCancel(error)) return null
    throw error
  }

  downloadFile(name, new Blob([text], { type: 'application/yaml' }))
  return { name, handle: null }
}

/** Hands a file to the browser's downloads. */
export function downloadFile(name: string, content: Blob): void {
  const url = URL.createObjectURL(content)
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  URL.revokeObjectURL(url)
}
