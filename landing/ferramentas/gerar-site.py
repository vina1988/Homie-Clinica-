#!/usr/bin/env python3
"""Gera o site estático (pasta site/) a partir das telas do canvas (pasta fontes-canvas/).
Uso: python3 ferramentas/gerar-site.py   (rodar na raiz do kit)"""
import re, html, json
SRC='fontes-canvas/'; OUT='site/'
LINKS={'Main.dc.html':'index.html','Calculadora.dc.html':'calculadora.html','Ferramentas.dc.html':'ferramentas.html','Avaliacao.dc.html':'avaliacao-1.html','Avaliacao2.dc.html':'avaliacao-2.html','Avaliacao3.dc.html':'avaliacao-3.html','Avaliacao4.dc.html':'avaliacao-4.html','Confirmacao.dc.html':'confirmacao.html','Pagamento.dc.html':'pagamento.html'}
BLOBS={'/_blob/2baffd1eca45937463cdd137c33cb67c':'assets/logo-navy.png','/_blob/1a53617153d9a1cf384ab8f5198b36f3':'assets/logo-gold.png'}
PAGES=[
 ('Main.dc.html','inicio','Homie Health — clínica digital para emagrecimento e saúde metabólica','Clínica de saúde independente com equipe multiprofissional e jornada digital para emagrecer com método. Questionário gratuito: você só paga se a equipe confirmar que pode ajudar.',False),
 ('Calculadora.dc.html','calculadora','Calculadora de manutenção do peso — Homie Health','Veja, com base em estudos clínicos, quanto peso costuma voltar em 12 meses quando o tratamento para obesidade é interrompido e como planejar a manutenção.',False),
 ('Ferramentas.dc.html','ferramentas','Ferramentas gratuitas de saúde — Homie Health','Calculadoras educativas de IMC e cintura, gasto calórico, proteína, passos, hemoglobina glicada e checagem de compra segura de canetas. O cálculo é feito no seu aparelho.',False),
 ('Avaliacao.dc.html','avaliacao-1','Avaliação gratuita — Homie Health','Questionário de saúde gratuito.',True),
 ('Avaliacao2.dc.html','avaliacao-2','Avaliação · saúde — Homie Health','',True),
 ('Avaliacao3.dc.html','avaliacao-3','Avaliação · exames — Homie Health','',True),
 ('Avaliacao4.dc.html','avaliacao-4','Avaliação · contato — Homie Health','',True),
 ('Confirmacao.dc.html','confirmacao','Avaliação recebida — Homie Health','',True),
 ('Pagamento.dc.html','pagamento','Confirmar avaliação — Homie Health','',True),
]
import hashlib
def versao(caminho):
    """Hash curto do conteúdo: muda a cada alteração e obriga o navegador a baixar o arquivo novo."""
    try: return hashlib.sha1(open(OUT+caminho,'rb').read()).hexdigest()[:8]
    except FileNotFoundError: return '0'
BASE='https://homiesaude.healthops.com.br/'
def faq_ld(markup):
    qs=re.findall(r'<summary[^>]*>(.*?)<span class="faq-plus".*?</summary>\s*<p[^>]*>(.*?)</p>',markup,re.S)
    return {"@context":"https://schema.org","@type":"FAQPage","mainEntity":[{"@type":"Question","name":html.unescape(re.sub('<[^>]+>','',q)).strip(),"acceptedAnswer":{"@type":"Answer","text":html.unescape(re.sub('<[^>]+>','',a)).strip()}} for q,a in qs]}
CLINIC={"@context":"https://schema.org","@type":"MedicalClinic","name":"Homie Health","legalName":"Homie Saúde Integral Ltda","taxID":"31.291.763/0001-62","url":BASE,"logo":BASE+"assets/logo-navy.png","telephone":"+55-11-97098-5331","medicalSpecialty":"Obesity","isAcceptingNewPatients":True,"availableService":{"@type":"MedicalTherapy","name":"Acompanhamento multiprofissional digital para emagrecimento e saúde metabólica"},"address":{"@type":"PostalAddress","streetAddress":"[ENDEREÇO DA SEDE]","addressLocality":"[CIDADE]","addressRegion":"[UF]","addressCountry":"BR"}}
for src,pid,title,desc,noindex in PAGES:
    s=open(SRC+src,encoding='utf-8').read()
    helmet=re.search(r'<helmet>(.*?)</helmet>',s,re.S).group(1).strip()
    markup=s[s.index('<x-dc>')+6:s.index('</x-dc>')]
    markup=re.sub(r'<helmet>.*?</helmet>','',markup,flags=re.S).strip()
    js=s[s.index('class Component'):s.rindex('</script>')]
    for k,v in LINKS.items(): markup=markup.replace('href="'+k,'href="'+v)
    for k,v in BLOBS.items(): markup=markup.replace(k,v)
    markup=markup.replace('href="#termos"','href="termos.html"').replace('href="#privacidade"','href="privacidade.html"').replace('href="#cancelamento"','href="cancelamento.html"')
    markup=markup.replace('<a href="#simular"','<a href="#" data-wa="LP-REEMBOLSO"')
    markup=markup.replace('<a href="#entrar" style="font-size: 16px; text-decoration: none; color: #003153; padding: 12px 8px; font-weight: 500">Entrar</a>','<a href="#" data-wa="LP-MENU" style="font-size: 16px; text-decoration: none; color: #003153; padding: 12px 8px; font-weight: 500">WhatsApp</a>')
    markup=markup.replace('href="#nao-seguir"','href="#" data-wa="PAGAMENTO-NAO-SEGUIR"').replace('href="#pago"','href="#" data-acao="pagar"')
    if pid.startswith('avaliacao') or pid in ('confirmacao','pagamento'):
        markup=markup.replace('width: 390px; height: 844px; box-sizing: border-box;','width: 100%; max-width: 480px; min-height: 100vh; min-height: 100dvh; margin: 0 auto; box-sizing: border-box;',1)
    if pid=='inicio':
        js=js.replace("this.state = { persona: 'marina', shown: 0, typing: null, paused: false, cookie: false };",
          "let ck = null; try { ck = localStorage.getItem('homie_cookies'); } catch (e) {}\n    this.state = { persona: 'marina', shown: 0, typing: null, paused: false, cookie: !!ck };")
        js=js.replace("acceptCookies: () => this.setState({ cookie: true }),","acceptCookies: () => { try { localStorage.setItem('homie_cookies', 'all'); } catch (e) {} this.setState({ cookie: true }); },")
        js=js.replace("essentialCookies: () => this.setState({ cookie: true })","essentialCookies: () => { try { localStorage.setItem('homie_cookies', 'essential'); } catch (e) {} this.setState({ cookie: true }); }")
        assert "localStorage.setItem('homie_cookies', 'all')" in js
    open(f'{OUT}js/paginas/{pid}.js','w',encoding='utf-8').write('/* Lógica da tela gerada a partir do canvas (fontes-canvas/'+src+'). */\n'+js+'\nDCLite.start(Component);\n')
    meta=[f'<meta name="description" content="{html.escape(desc)}">' if desc else '']
    if noindex: meta.append('<meta name="robots" content="noindex, nofollow">')
    else:
        url=BASE+('' if pid=='inicio' else pid+'.html')
        meta+=[f'<link rel="canonical" href="{url}">',f'<meta property="og:title" content="{html.escape(title)}">',f'<meta property="og:description" content="{html.escape(desc)}">',f'<meta property="og:url" content="{url}">',f'<meta property="og:image" content="{BASE}assets/logo-navy.png">','<meta property="og:locale" content="pt_BR">']
    ld=''
    if pid=='inicio':
        ld='<script type="application/ld+json">'+json.dumps(CLINIC,ensure_ascii=False)+'</script>\n<script type="application/ld+json">'+json.dumps(faq_ld(markup),ensure_ascii=False)+'</script>'
    scripts=['js/config.js','js/dc-lite.js','js/homie-origem.js']
    if pid in ('calculadora','ferramentas','avaliacao-4'): scripts.append('js/homie-intake.js')
    if pid.startswith('avaliacao') or pid=='confirmacao': scripts.append('js/homie-funnel.js')
    scripts.append(f'js/paginas/{pid}.js')
    doc=f'''<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{html.escape(title)}</title>
{chr(10).join(m for m in meta if m)}
<link rel="icon" href="favicon.ico" sizes="48x48">
<link rel="icon" type="image/png" sizes="32x32" href="assets/favicon-32.png">
<link rel="icon" type="image/png" sizes="16x16" href="assets/favicon-16.png">
<link rel="apple-touch-icon" href="assets/apple-touch-icon.png">
<meta name="theme-color" content="#003153">
{helmet}
{ld}
</head>
<body data-pagina="{pid}">
<div id="app"></div>
<noscript><p style="font-family: sans-serif; padding: 24px">Para usar o site, ative o JavaScript ou fale com a equipe pelo WhatsApp (11) 97098-5331.</p></noscript>
<template id="dc-template">
{markup}
</template>
{chr(10).join(f'<script src="{x}?v={versao(x)}" defer></script>' for x in scripts)}
</body>
</html>
'''
    open(OUT+LINKS[src],'w',encoding='utf-8').write(doc)
    print('ok', pid)
