// Gera prototipo/index.html a partir do template e das partes (node scripts/montar-console.mjs)
import { readFileSync, writeFileSync } from "node:fs";
const p = (f) => readFileSync(new URL("../prototipo/" + f, import.meta.url), "utf8");
const out = p("console.template.html").replace("{{SIM_HTML}}", () => p("partes/simulador.html")).replace("{{SIM_JS}}", () => p("partes/simulador.js")).replace("{{DEC_JS}}", () => p("partes/decisao-inicial.js"));
writeFileSync(new URL("../prototipo/index.html", import.meta.url), out);
console.log("prototipo/index.html gerado:", out.length, "bytes");
