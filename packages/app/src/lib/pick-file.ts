import { desktop } from "./desktop";

export type PickedText = { name: string; text: string };

// Pick a single text file and return its contents. Uses the Electron native file
// dialog when running in the desktop app (openFilePicker → readPickedFile), and a
// transient <input type="file"> in the browser. Resolves null when nothing is chosen.
export async function pickTextFile(opts?: { extensions?: string[] }): Promise<PickedText | null> {
  const api = desktop();
  if (api?.openFilePicker) {
    const picked = await api.openFilePicker({ extensions: opts?.extensions });
    const file = picked?.files[0];
    if (!picked || !file) return null;
    const bytes = await api.readPickedFile(picked.token, file.path);
    void api.releasePickedFiles(picked.token).catch(() => {});
    return { name: file.name, text: new TextDecoder().decode(bytes) };
  }
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    if (opts?.extensions?.length) input.accept = opts.extensions.map((e) => `.${e}`).join(",");
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) return resolve(null);
      file.text().then((text) => resolve({ name: file.name, text }));
    };
    input.click();
  });
}
