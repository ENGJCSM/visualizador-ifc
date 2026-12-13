/**
 * Cache local de modelos convertidos (.frag).
 *
 * Converter IFC → Fragments é a parte cara da abertura. Guardamos o resultado no próprio
 * navegador (Origin Private File System), sem servidor e sem custo: na segunda abertura do
 * mesmo arquivo, pulamos a conversão.
 */

/** Versão do formato em cache: incremente ao atualizar @thatopen/fragments. */
export const CACHE_FORMAT = "frag362";

export interface FileIdentity {
  name: string;
  size: number;
  lastModified: number;
}

export function cacheKeyFor(f: FileIdentity): string {
  const safe = f.name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^A-Za-z0-9._-]+/g, "_")
    .slice(0, 80);
  return `${safe}-${f.size}-${f.lastModified}-${CACHE_FORMAT}.frag`;
}

export interface ModelCache {
  get(key: string): Promise<ArrayBuffer | null>;
  put(key: string, data: ArrayBuffer): Promise<void>;
  clear(): Promise<void>;
}

/** Implementação com OPFS; se o navegador não suportar, vira um cache "vazio" inofensivo. */
export class OpfsModelCache implements ModelCache {
  private dir?: Promise<FileSystemDirectoryHandle | null>;

  private folder(): Promise<FileSystemDirectoryHandle | null> {
    this.dir ??= (async () => {
      try {
        const root = await navigator.storage.getDirectory();
        return await root.getDirectoryHandle("modelos", { create: true });
      } catch {
        return null;
      }
    })();
    return this.dir;
  }

  async get(key: string): Promise<ArrayBuffer | null> {
    const dir = await this.folder();
    if (!dir) return null;
    try {
      const file = await (await dir.getFileHandle(key)).getFile();
      return await file.arrayBuffer();
    } catch {
      return null;
    }
  }

  async put(key: string, data: ArrayBuffer): Promise<void> {
    const dir = await this.folder();
    if (!dir) return;
    try {
      const w = await (await dir.getFileHandle(key, { create: true })).createWritable();
      await w.write(data);
      await w.close();
    } catch {
      /* cache é otimização: falhar aqui não pode impedir a abertura */
    }
  }

  async clear(): Promise<void> {
    const dir = await this.folder();
    if (!dir) return;
    for await (const name of (dir as unknown as { keys(): AsyncIterable<string> }).keys()) {
      await dir.removeEntry(name).catch(() => undefined);
    }
  }
}
