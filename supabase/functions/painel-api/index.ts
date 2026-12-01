// Função aposentada em 01/12/2026: substituída pela função kanban (conversas, decisões),
// que aplica as permissões por módulo. Responde 410 se alguém ainda chamar.
// O código antigo está em docs/legado/painel-api/ para consulta.
import { cors } from "../_shared/db.ts";

Deno.serve((req) =>
  req.method === "OPTIONS"
    ? new Response("ok", { headers: cors })
    : new Response(JSON.stringify({ erro: "função aposentada" }), { status: 410, headers: { ...cors, "Content-Type": "application/json" } })
);
