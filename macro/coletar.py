#!/usr/bin/env python3
"""Coleta os indicadores macro e grava dados/macro.json.

Roda no GitHub Actions uma vez por dia útil (ver .github/workflows/macro.yml), só com a
biblioteca padrão do Python. Cada fonte é independente: se uma falhar, as outras seguem e
a série que falhou mantém o valor da última coleta (lido do macro.json anterior).

Fontes (todas gratuitas e sem chave):
  Banco Central (SGS) .......... Selic, IPCA, dívida bruta e líquida, M2, IBC-Br, dólar
  Tesouro Transparente ......... taxas do Tesouro Direto (prefixado e IPCA+ ~10 anos)
  B3 ........................... curva de juros futuros (contratos DI1) do dia
  Tesouro dos EUA .............. curva de Treasuries (nominal e real) e dívida federal
  Federal Reserve (H.6) ........ M2 dos EUA
  Yahoo Finance ................ índice do dólar (DXY), VIX e VIX de 3 meses
  DefiLlama .................... estoque de stablecoins
"""
import csv, datetime as dt, io, json, os, sys, time, urllib.request

SAIDA = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'dados', 'macro.json')
HOJE = dt.date.today()
INICIO = HOJE - dt.timedelta(days=365 * 5 + 30)
UA = {'User-Agent': 'Mozilla/5.0 (analise-ativos; coleta diaria)'}


def baixar(url, tentativas=3):
    for i in range(tentativas):
        try:
            req = urllib.request.Request(url, headers=UA)
            with urllib.request.urlopen(req, timeout=60) as r:
                return r.read()
        except Exception as e:  # noqa: BLE001
            erro = e
            time.sleep(3 * (i + 1))
    raise RuntimeError(f'{url[:90]}: {erro}')


def semanal(pontos):
    """Reduz uma série diária ao último valor de cada semana, mantendo o último ponto exato."""
    pontos = sorted(pontos)
    if not pontos:
        return []
    out, chave_ant = [], None
    for d, v in pontos:
        chave = d.isocalendar()[:2]
        if chave == chave_ant:
            out[-1] = (d, v)
        else:
            out.append((d, v))
        chave_ant = chave
    return out


def serie(nome, unidade, fonte, url, freq, pontos, casas=2):
    pontos = [(d, v) for d, v in pontos if d >= INICIO and v is not None]
    if freq == 'diaria':
        pontos = semanal(pontos)
    return {'nome': nome, 'unidade': unidade, 'fonte': fonte, 'url': url, 'freq': freq,
            'pontos': [[d.isoformat(), round(v, casas)] for d, v in pontos]}


# ---------- Banco Central ----------
def sgs(codigo, diaria):
    fim = HOJE.strftime('%d/%m/%Y')
    ini = INICIO.strftime('%d/%m/%Y')
    url = f'https://api.bcb.gov.br/dados/serie/bcdata.sgs.{codigo}/dados?formato=json&dataInicial={ini}&dataFinal={fim}'
    dados = json.loads(baixar(url))
    return [(dt.datetime.strptime(x['data'], '%d/%m/%Y').date(), float(x['valor'])) for x in dados if x['valor'] not in ('', None)]


def coletar_bcb(s):
    link = 'https://www3.bcb.gov.br/sgspub/consultarvalores/consultarValoresSeries.do?method=consultarGraficoPorId&hdOidSeriesSelecionadas='
    itens = [
        ('br_selic', 432, 'Selic meta', '% a.a.', 'diaria', True, 2),
        ('br_ipca12', 13522, 'IPCA acumulado em 12 meses', '%', 'mensal', False, 2),
        ('br_dbgg', 13762, 'Dívida bruta do governo geral', '% do PIB', 'mensal', False, 2),
        ('br_dlsp', 4513, 'Dívida líquida do setor público', '% do PIB', 'mensal', False, 2),
        ('br_m2', 27810, 'Meios de pagamento M2', 'R$ mil', 'mensal', False, 0),
        ('br_ibc', 24363, 'IBC-Br (prévia do PIB)', 'índice', 'mensal', False, 2),
        ('br_usd', 1, 'Dólar PTAX', 'R$', 'diaria', True, 4),
    ]
    for chave, cod, nome, un, freq, diaria, casas in itens:
        try:
            s[chave] = serie(nome, un, f'Banco Central (SGS {cod})', link + str(cod), freq, sgs(cod, diaria), casas)
        except Exception as e:  # noqa: BLE001
            print('falhou', chave, e, file=sys.stderr)


# ---------- Tesouro Direto: taxa constante de ~10 anos ----------
def taxa_10_anos(linhas, tipos):
    """Interpola, em cada data, a taxa de compra no prazo de 10 anos entre os títulos vizinhos."""
    por_data = {}
    for r in linhas:
        if r[0] not in tipos:
            continue
        try:
            venc = dt.datetime.strptime(r[1], '%d/%m/%Y').date()
            base = dt.datetime.strptime(r[2], '%d/%m/%Y').date()
            taxa = float(r[3].replace(',', '.'))
        except (ValueError, IndexError):
            continue
        if base < INICIO or taxa <= 0:
            continue
        por_data.setdefault(base, []).append(((venc - base).days / 365.25, taxa))
    pontos = []
    for base, lst in por_data.items():
        lst.sort()
        antes = [x for x in lst if x[0] <= 10]
        depois = [x for x in lst if x[0] > 10]
        if antes and depois:
            (p0, t0), (p1, t1) = antes[-1], depois[0]
            taxa = t0 + (t1 - t0) * (10 - p0) / (p1 - p0)
        elif antes and antes[-1][0] >= 7:
            taxa = antes[-1][1]
        elif depois and depois[0][0] <= 13:
            taxa = depois[0][1]
        else:
            continue
        pontos.append((base, taxa))
    return pontos


def coletar_tesouro(s):
    url = ('https://www.tesourotransparente.gov.br/ckan/dataset/df56aa42-484a-4a59-8184-7676580c81e3/'
           'resource/796d2059-14e9-44e3-80c9-2d9e30b405c1/download/precotaxatesourodireto.csv')
    pagina = 'https://www.tesourotransparente.gov.br/ckan/dataset/taxas-dos-titulos-ofertados-pelo-tesouro-direto'
    try:
        linhas = list(csv.reader(io.StringIO(baixar(url).decode('latin-1')), delimiter=';'))[1:]
    except Exception as e:  # noqa: BLE001
        print('falhou tesouro', e, file=sys.stderr)
        return
    pre = taxa_10_anos(linhas, {'Tesouro Prefixado', 'Tesouro Prefixado com Juros Semestrais'})
    ipca = taxa_10_anos(linhas, {'Tesouro IPCA+', 'Tesouro IPCA+ com Juros Semestrais'})
    if pre:
        s['br_pre10'] = serie('Juro prefixado ~10 anos', '% a.a.', 'Tesouro Direto (Tesouro Transparente)', pagina, 'diaria', pre)
    if ipca:
        s['br_real10'] = serie('Juro real (IPCA+) ~10 anos', '% a.a.', 'Tesouro Direto (Tesouro Transparente)', pagina, 'diaria', ipca)


def coletar_curva_di():
    try:
        j = json.loads(baixar('https://cotacao.b3.com.br/mds/api/v1/DerivativeQuotation/DI1'))
    except Exception as e:  # noqa: BLE001
        print('falhou curva DI', e, file=sys.stderr)
        return None
    vert = []
    for x in j.get('Scty', []):
        q, venc = x.get('SctyQtn') or {}, ((x.get('asset') or {}).get('AsstSummry') or {}).get('mtrtyCode')
        if (x.get('mkt') or {}).get('cd') != 'FUT' or not venc:
            continue
        taxa = q.get('curPrc') or q.get('prvsDayAdjstmntPric')
        if not taxa:
            continue
        anos = (dt.date.fromisoformat(venc) - HOJE).days / 365.25
        if anos <= 0:
            continue
        vert.append({'codigo': x.get('symb'), 'venc': venc, 'anos': round(anos, 2), 'taxa': taxa,
                     'anterior': q.get('prvsDayAdjstmntPric')})
    vert.sort(key=lambda v: v['anos'])
    return {'data': (j.get('Msg') or {}).get('dtTm'), 'fonte': 'B3 (contratos DI1)',
            'url': 'https://www.b3.com.br/pt_br/market-data-e-indices/servicos-de-dados/market-data/consultas/mercado-de-derivativos/precos-referenciais/taxas-referenciais-bm-fbovespa/',
            'vertices': vert}


def taxa_no_prazo(vert, anos):
    """Interpola linearmente a taxa da curva no prazo pedido (em anos)."""
    for v0, v1 in zip(vert, vert[1:]):
        if v0['anos'] <= anos <= v1['anos']:
            return round(v0['taxa'] + (v1['taxa'] - v0['taxa']) * (anos - v0['anos']) / (v1['anos'] - v0['anos']), 3)
    return None


# ---------- EUA ----------
def coletar_treasury(s):
    base = 'https://home.treasury.gov/resource-center/data-chart-center/interest-rates/daily-treasury-rates.csv/{a}/all?type={t}&field_tdr_date_value={a}&page&_format=csv'
    pagina = 'https://home.treasury.gov/resource-center/data-chart-center/interest-rates/TextView?type=daily_treasury_yield_curve'
    nom, real = {}, {}
    curva = None
    for ano in range(INICIO.year, HOJE.year + 1):
        for tipo, destino in (('daily_treasury_yield_curve', nom), ('daily_treasury_real_yield_curve', real)):
            try:
                txt = baixar(base.format(a=ano, t=tipo)).decode('utf-8-sig')
            except Exception as e:  # noqa: BLE001
                print('falhou treasury', ano, tipo, e, file=sys.stderr)
                continue
            for r in csv.DictReader(io.StringIO(txt)):
                d = dt.datetime.strptime(r['Date'], '%m/%d/%Y').date()
                destino[d] = r
    def col(dic, nome):
        return [(d, float(r[nome])) for d, r in dic.items() if r.get(nome) not in (None, '', 'N/A')]
    if nom:
        s['us_10y'] = serie('Treasury 10 anos', '% a.a.', 'Tesouro dos EUA', pagina, 'diaria', col(nom, '10 Yr'))
        s['us_2y'] = serie('Treasury 2 anos', '% a.a.', 'Tesouro dos EUA', pagina, 'diaria', col(nom, '2 Yr'))
        s['us_3m'] = serie('T-bill 3 meses', '% a.a.', 'Tesouro dos EUA', pagina, 'diaria', col(nom, '3 Mo'))
        ult = max(nom)
        prazos = [('1 Mo', 1 / 12), ('3 Mo', 0.25), ('6 Mo', 0.5), ('1 Yr', 1), ('2 Yr', 2), ('3 Yr', 3), ('5 Yr', 5),
                  ('7 Yr', 7), ('10 Yr', 10), ('20 Yr', 20), ('30 Yr', 30)]
        ref = max((d for d in nom if d <= ult - dt.timedelta(days=90)), default=None)
        curva = {'data': ult.isoformat(), 'fonte': 'Tesouro dos EUA', 'url': pagina, 'vertices': [
            {'codigo': p, 'anos': a, 'taxa': float(nom[ult][p]),
             'anterior': float(nom[ref][p]) if ref and nom[ref].get(p) else None}
            for p, a in prazos if nom[ult].get(p)], 'referencia': ref.isoformat() if ref else None}
    if real:
        s['us_real10'] = serie('Juro real 10 anos (TIPS)', '% a.a.', 'Tesouro dos EUA', pagina, 'diaria', col(real, '10 YR'))
    return curva


def coletar_divida_eua(s):
    url = ('https://api.fiscaldata.treasury.gov/services/api/fiscal_service/v2/accounting/od/debt_to_penny'
           f'?fields=record_date,tot_pub_debt_out_amt&filter=record_date:gte:{INICIO.isoformat()}&sort=-record_date&page%5Bsize%5D=3000')
    try:
        dados = json.loads(baixar(url))['data']
        pts = [(dt.date.fromisoformat(x['record_date']), float(x['tot_pub_debt_out_amt']) / 1e12) for x in dados]
        s['us_divida'] = serie('Dívida federal dos EUA', 'US$ tri', 'Tesouro dos EUA (Debt to the Penny)',
                               'https://fiscaldata.treasury.gov/datasets/debt-to-the-penny/', 'diaria', pts, 3)
    except Exception as e:  # noqa: BLE001
        print('falhou divida eua', e, file=sys.stderr)


def coletar_m2_eua(s):
    url = ('https://www.federalreserve.gov/datadownload/Output.aspx?rel=H6&series=798e2796917702a5f8423426ba7e6b42'
           '&lastobs=72&from=&to=&filetype=csv&label=include&layout=seriescolumn')
    try:
        linhas = list(csv.reader(io.StringIO(baixar(url).decode('utf-8-sig'))))
        cab = next(i for i, r in enumerate(linhas) if r and r[0] == 'Time Period')
        col = linhas[cab].index('M2_N.M')
        pts = [(dt.date.fromisoformat(r[0] + '-01'), float(r[col])) for r in linhas[cab + 1:] if r and r[col] not in ('', 'ND')]
        s['us_m2'] = serie('M2 dos EUA', 'US$ bi', 'Federal Reserve (H.6)', 'https://www.federalreserve.gov/releases/h6/', 'mensal', pts, 1)
    except Exception as e:  # noqa: BLE001
        print('falhou m2 eua', e, file=sys.stderr)


def coletar_yahoo(s):
    for chave, simb, nome in (('us_dxy', 'DX-Y.NYB', 'Índice do dólar (DXY)'), ('us_vix', '^VIX', 'VIX (volatilidade do S&P 500)'),
                              ('us_vix3m', '^VIX3M', 'VIX de 3 meses')):
        url = f'https://query1.finance.yahoo.com/v8/finance/chart/{urllib.request.quote(simb)}?range=5y&interval=1d'
        try:
            r = json.loads(baixar(url))['chart']['result'][0]
            fech = r['indicators']['quote'][0]['close']
            pts = [(dt.datetime.fromtimestamp(t, dt.timezone.utc).date(), c) for t, c in zip(r['timestamp'], fech) if c is not None]
            s[chave] = serie(nome, 'pontos', 'Yahoo Finance', f'https://finance.yahoo.com/quote/{simb}', 'diaria', pts)
        except Exception as e:  # noqa: BLE001
            print('falhou yahoo', simb, e, file=sys.stderr)


def coletar_stablecoins(s):
    try:
        dados = json.loads(baixar('https://stablecoins.llama.fi/stablecoincharts/all'))
        pts = [(dt.datetime.fromtimestamp(int(x['date']), dt.timezone.utc).date(), sum((x.get('totalCirculatingUSD') or {}).values()) / 1e9) for x in dados]
        s['cr_stable'] = serie('Stablecoins em circulação', 'US$ bi', 'DefiLlama', 'https://defillama.com/stablecoins', 'diaria', pts, 1)
    except Exception as e:  # noqa: BLE001
        print('falhou stablecoins', e, file=sys.stderr)


def main():
    anterior = {}
    if os.path.exists(SAIDA):
        try:
            with open(SAIDA, encoding='utf-8') as f:
                anterior = json.load(f)
        except ValueError:
            anterior = {}
    s = {}
    coletar_bcb(s)
    coletar_tesouro(s)
    curva_di = coletar_curva_di()
    curva_us = coletar_treasury(s)
    coletar_divida_eua(s)
    coletar_m2_eua(s)
    coletar_yahoo(s)
    coletar_stablecoins(s)
    # O que falhou hoje fica com a última coleta boa. Uma série que voltou mais curta que a anterior
    # (falha parcial na fonte, como um ano do Treasury) também não substitui a anterior.
    fim = lambda x: (x.get('pontos') or [['']])[-1][0]
    for k, v in (anterior.get('series') or {}).items():
        if k not in s or fim(s[k]) < fim(v):
            if k in s:
                print('mantida a série anterior (mais recente):', k, file=sys.stderr)
            s[k] = v
    if curva_us and (anterior.get('curvaEUA') or {}).get('data', '') > curva_us['data']:
        curva_us = None
    # A B3 só mostra a curva do dia: guardamos um retrato por semana para comparar com o passado.
    hist = list(anterior.get('historicoDI') or [])
    if curva_di:
        ret = {'data': HOJE.isoformat(), **{f'a{a}': taxa_no_prazo(curva_di['vertices'], a) for a in (1, 2, 5, 10)}}
        if hist and dt.date.fromisoformat(hist[-1]['data']).isocalendar()[:2] == HOJE.isocalendar()[:2]:
            hist[-1] = ret
        else:
            hist.append(ret)
    hist = hist[-160:]
    saida = {
        'atualizado': dt.datetime.now(dt.timezone.utc).isoformat(timespec='minutes'),
        'series': s,
        'curvaDI': curva_di or anterior.get('curvaDI'),
        'curvaEUA': curva_us or anterior.get('curvaEUA'),
        'historicoDI': hist,
    }
    os.makedirs(os.path.dirname(SAIDA), exist_ok=True)
    with open(SAIDA, 'w', encoding='utf-8') as f:
        json.dump(saida, f, ensure_ascii=False, separators=(',', ':'))
    print('séries:', len(s), '| bytes:', os.path.getsize(SAIDA))


if __name__ == '__main__':
    main()
