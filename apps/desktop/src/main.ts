/**
 * Casca desktop (Electron). Ela não tem lógica de visualização própria: apenas abre o mesmo
 * build da versão web, servido por um protocolo interno "app://", que permite Web Workers e
 * WebAssembly exatamente como no navegador.
 *
 * Fase F4 acrescentará: abrir .ifc por duplo clique no sistema, diálogo nativo de arquivos,
 * atualização automática e instaladores assinados.
 */
import { app, BrowserWindow, net, protocol } from "electron";
import { dirname, join, normalize, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
// Empacotado: o build web vai em resources/web. Em desenvolvimento: apps/web/dist.
const webDist = app.isPackaged ? normalize(join(process.resourcesPath, "web")) : normalize(join(here, "..", "..", "web", "dist"));

protocol.registerSchemesAsPrivileged([
  { scheme: "app", privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
]);

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    title: "Visualizador IFC",
    backgroundColor: "#15191e",
    autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  const devUrl = process.env.VIFC_DEV_URL; // ex.: http://localhost:5173 durante o desenvolvimento
  void win.loadURL(devUrl ?? "app://bundle/index.html");
}

app.whenReady().then(() => {
  protocol.handle("app", (request) => {
    const { pathname } = new URL(request.url);
    const file = normalize(join(webDist, decodeURIComponent(pathname)));
    // Impede que um caminho malicioso (../) saia da pasta do aplicativo.
    if (file !== webDist && !file.startsWith(webDist + sep)) return new Response("Acesso negado", { status: 403 });
    return net.fetch(pathToFileURL(file).toString());
  });
  createWindow();
  app.on("activate", () => BrowserWindow.getAllWindows().length === 0 && createWindow());
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
