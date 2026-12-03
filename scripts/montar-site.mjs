// Monta a pasta dist/ publicada no Cloudflare Pages (console clinica.healthops.com.br).
// Só entram os arquivos públicos: o template e as partes ficam fora.
import { execFileSync } from "node:child_process";
import { mkdirSync, copyFileSync, rmSync, cpSync } from "node:fs";
execFileSync(process.execPath, ["scripts/montar-console.mjs"], { stdio: "inherit" });
rmSync("dist", { recursive: true, force: true });
mkdirSync("dist");
for (const f of ["_headers", "index.html", "plano.html", "sala.html", "robots.txt"]) copyFileSync(`prototipo/${f}`, `dist/${f}`);
cpSync("prototipo/img", "dist/img", { recursive: true }); // imagens públicas (ex.: orientação da cintura enviada no WhatsApp)
console.log("dist/ pronto para publicação");
