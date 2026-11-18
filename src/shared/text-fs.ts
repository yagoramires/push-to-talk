/** The little file system the app's own data (state, settings, samples) sits on: Node on desktop, Capacitor on Android. */
export type TextFs = {
  read(path: string): Promise<string | undefined> // undefined = não existe
  write(path: string, data: string): Promise<void> // cria as pastas
  append(path: string, data: string): Promise<void>
  writeBytes(path: string, data: Uint8Array): Promise<void>
  rename(from: string, to: string): Promise<void>
  remove(path: string): Promise<void> // arquivo ou pasta; ausente não é erro
  size(path: string): Promise<number | undefined>
  uri(path: string): Promise<string> // file:// para código nativo e Share
}
