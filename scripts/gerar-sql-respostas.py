# Regenera o bloco de carga das respostas prontas na migration a partir de conteudo/respostas.json.
# Uso: python3 scripts/gerar-sql-respostas.py   (depois de rodar conteudo/gerar.py)
import json, pathlib, re
raiz = pathlib.Path(__file__).resolve().parent.parent
dados = json.loads((raiz / "conteudo/respostas.json").read_text(encoding="utf-8"))
mig = raiz / "supabase/migrations/20261117000010_respostas_prontas.sql"
q = lambda t: "'" + str(t).replace("'", "''") + "'"
arr = lambda l: ("array[" + ",".join(q(x) for x in l) + "]::text[]") if l else "'{}'::text[]"
linhas = [f"({q(r['id'])},{q(r['tipo'])},{q(r['categoria'])},{q(r['volume'])},{q(r['titulo'])},{q(r['pergunta'])},{arr(r['palavras_chave'])},"
          f"{q(r['texto'])},{q(r['canal'])},{'true' if r['clinico'] else 'false'},{q(r['observacao']) if r['observacao'] else 'null'},{q(r.get('escopo','clinica'))})" for r in dados]
bloco = ("insert into clinica.respostas_prontas (id, tipo, categoria, volume, titulo, pergunta, palavras_chave, texto, canal, clinico, observacao, escopo) values\n"
         + ",\n".join(linhas) + "\non conflict (id) do nothing;")
s = mig.read_text(encoding="utf-8")
s, n = re.subn(r"insert into clinica\.respostas_prontas \(id,.*?\non conflict \(id\) do nothing;", lambda m: bloco, s, flags=re.S)
assert n == 1, n
mig.write_text(s, encoding="utf-8")
print(f"{len(dados)} respostas gravadas em {mig.name}")
