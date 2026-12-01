// Função aposentada em 01/12/2026: substituída pela função agenda (agendamento, sala e registro),
// que aplica as permissões por módulo. Responde 410 se alguém ainda chamar.
// O código antigo está em docs/legado/teleconsulta/ para consulta.
import { cors } from "../_shared/db.ts";

Deno.serve((req) =>
  req.method === "OPTIONS"
    ? new Response("ok", { headers: cors })
    : new Response(JSON.stringify({ erro: "função aposentada" }), { status: 410, headers: { ...cors, "Content-Type": "application/json" } })
);
