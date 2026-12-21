#!/usr/bin/env python3
"""Coleta os balanços das companhias abertas (CVM) e grava dados/cvm/*.json.

Roda no GitHub Actions (ver .github/workflows/cvm.yml), só com a biblioteca padrão do Python.
Baixa do Portal de Dados Abertos da CVM:
  DFP (balanço anual) dos últimos 6 anos, ITR (trimestral) dos últimos 3 anos e FCA (cadastro,
  com os códigos de negociação). Para cada empresa com ação na B3 grava um arquivo pequeno com
  as contas usadas pelo site, já com os nomes de conceito que o fundamentos.js entende
  (os mesmos da SEC). Valores em reais.
"""
import csv, datetime as dt, io, json, os, re, sys, time, urllib.error, urllib.request, zipfile

RAIZ = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
SAIDA = os.path.join(RAIZ, 'dados', 'cvm')
BASE = 'https://dados.cvm.gov.br/dados/CIA_ABERTA/DOC'
ANO = dt.date.today().year
csv.field_size_limit(10 ** 7)

# Conta da CVM → conceito usado pelo fundamentos.js. A numeração muda entre empresas e bancos,
# por isso cada regra confere também a descrição da conta.
# (código exato ou None, nível = quantidade de pontos, descrição, conceito)
DRE = [
    ('3.01', None, r'', 'Revenues'),
    ('3.03', None, r'', 'GrossProfit'),
    (None, 1, r'^Resultado Antes do Resultado Financeiro', 'OperatingIncomeLoss'),
    (None, 1, r'^Resultado Antes dos Tributos', 'IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest'),
    (None, 1, r'^Imposto de Renda e Contribui', 'IncomeTaxExpenseBenefit'),
    (None, 2, r'^Despesas Financeiras', 'InterestExpense'),
    (None, 1, r'^Lucro(\s*/\s*|\s+ou\s+|.{0,3})Preju[ií]zo.*Per[ií]odo', 'ProfitLoss'),
    (None, 2, r'^Atribu[ií]do a S[oó]cios da Empresa Controladora', 'NetIncomeLoss'),
]
SINAL_INVERTIDO = {'IncomeTaxExpenseBenefit', 'InterestExpense'}  # despesas vêm negativas na CVM
BPA = [('1', None, r'', 'Assets'), ('1.01', None, r'^Ativo Circulante', 'AssetsCurrent'),
       ('1.01.01', None, r'^Caixa', 'CashAndCashEquivalentsAtCarryingValue'), ('1.01.02', None, r'^Aplica', 'ShortTermInvestments')]
BPP = [('2.01', None, r'^Passivo Circulante', 'LiabilitiesCurrent'), ('2.01.04', None, r'^Empr[eé]stimos', 'LongTermDebtCurrent'),
       ('2.02', None, r'^Passivo N[aã]o Circulante', 'LiabilitiesNoncurrentCVM'), ('2.02.01', None, r'^Empr[eé]stimos', 'LongTermDebtNoncurrent'),
       (None, 1, r'^Patrim[oô]nio L[ií]quido', 'StockholdersEquity')]


def conceito(regras, conta, ds):
    for cod, nivel, rx, c in regras:
        if (cod is None or conta == cod) and (nivel is None or conta.count('.') == nivel) and re.search(rx, ds or '', re.I):
            return c
    return None
FINANCEIRO = re.compile(r'banc|intermedia|segur|previd|capitaliza|arrendamento|cr[eé]dito|financ', re.I)
DA = re.compile(r'deprecia|amortiza|exaust', re.I)
CAPEX = re.compile(r'imobilizad|intang[ií]ve|ativo fixo|capex|investimentos? em ativo', re.I)
NAO_CAPEX = re.compile(r'venda|aliena|receb|baixa|resgate', re.I)


class ArquivoAusente(Exception):
    """A CVM ainda não publicou o arquivo (comum no começo do ano)."""


def baixar(url, tentativas=3):
    for i in range(tentativas):
        try:
            req = urllib.request.Request(url, headers={'User-Agent': 'analise-ativos (coleta CVM)'})
            with urllib.request.urlopen(req, timeout=180) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            if e.code == 404:
                raise ArquivoAusente(url) from None
            erro = e
            time.sleep(5 * (i + 1))
        except Exception as e:  # noqa: BLE001
            erro = e
            time.sleep(5 * (i + 1))
    raise RuntimeError(f'{url}: {erro}')


def linhas(z, nome):
    """Lê um CSV de dentro do zip (latin-1, separado por ;)."""
    if nome not in z.namelist():
        return
    with z.open(nome) as f:
        yield from csv.DictReader(io.TextIOWrapper(f, encoding='latin-1'), delimiter=';')


def valor(r):
    v = float(r['VL_CONTA'])
    return v * 1000 if r.get('ESCALA_MOEDA', '').upper() == 'MIL' else v


class Empresa:
    def __init__(self):
        self.fatos = {}       # (con|ind) → conceito → {(início, fim): (valor, versão)}
        self.acoes = {}       # fim → (qtd, versão)
        self.docs = []        # (data de recebimento, tipo, referência, link)

    def por(self, tipo, conceito, ini, fim, v, versao):
        d = self.fatos.setdefault(tipo, {}).setdefault(conceito, {})
        k = (ini or '', fim)
        if k not in d or versao >= d[k][1]:
            d[k] = (v, versao)


def processar_zip(z, prefixo, ano, emp, alvo):
    ver = lambda r: (r['DT_REFER'], int(r.get('VERSAO') or 0))
    for tipo in ('con', 'ind'):
        # Resultado. O lucro dos controladores só vale como filho da linha de lucro do período: a mesma
        # descrição aparece sob operações descontinuadas, quase sempre com zero.
        linha_lucro = {}
        for r in linhas(z, f'{prefixo}_DRE_{tipo}_{ano}.csv'):
            cd = r['CD_CVM'].lstrip('0')
            if cd not in alvo:
                continue
            c = conceito(DRE, r['CD_CONTA'], r['DS_CONTA'])
            chave = (cd, r['DT_INI_EXERC'], r['DT_FIM_EXERC'], r.get('VERSAO'))
            if c == 'ProfitLoss':
                linha_lucro[chave] = r['CD_CONTA']
            elif c == 'NetIncomeLoss' and not (chave in linha_lucro and r['CD_CONTA'].startswith(linha_lucro[chave] + '.')):
                continue
            if c:
                v = valor(r)
                emp[cd].por(tipo, c, r['DT_INI_EXERC'], r['DT_FIM_EXERC'], -v if c in SINAL_INVERTIDO else v, ver(r))
        # Balanço: ativo e passivo
        for arq, mapa in (('BPA', BPA), ('BPP', BPP)):
            for r in linhas(z, f'{prefixo}_{arq}_{tipo}_{ano}.csv'):
                cd = r['CD_CVM'].lstrip('0')
                if cd not in alvo:
                    continue
                c = conceito(mapa, r['CD_CONTA'], r['DS_CONTA'])
                if c:
                    emp[cd].por(tipo, c, None, r['DT_FIM_EXERC'], valor(r), ver(r))
        # Fluxo de caixa (método indireto ou direto): caixa operacional, D&A e investimento em imobilizado
        soma = {}
        for metodo in ('MI', 'MD'):
            for r in linhas(z, f'{prefixo}_DFC_{metodo}_{tipo}_{ano}.csv'):
                cd = r['CD_CVM'].lstrip('0')
                if cd not in alvo:
                    continue
                conta, ds, k = r['CD_CONTA'], r['DS_CONTA'], (cd, r['DT_INI_EXERC'], r['DT_FIM_EXERC'], ver(r))
                if conta == '6.01':
                    emp[cd].por(tipo, 'NetCashProvidedByUsedInOperatingActivities', k[1], k[2], valor(r), k[3])
                elif conta.startswith('6.01.01.') and conta.count('.') == 3 and DA.search(ds):
                    soma.setdefault(('da',) + k, 0)
                    soma[('da',) + k] += valor(r)
                elif conta.startswith('6.02.') and conta.count('.') == 2 and CAPEX.search(ds) and not NAO_CAPEX.search(ds):
                    soma.setdefault(('capex',) + k, 0)
                    soma[('capex',) + k] += -valor(r)
        for (qual, cd, ini, fim, versao), v in soma.items():
            emp[cd].por(tipo, 'DepreciationDepletionAndAmortization' if qual == 'da' else 'PaymentsToAcquirePropertyPlantAndEquipment', ini, fim, v, versao)
    # Ações em circulação (total menos tesouraria)
    for r in linhas(z, f'{prefixo}_composicao_capital_{ano}.csv'):
        cd = (r.get('CD_CVM') or '').lstrip('0')
        if not cd:
            continue
        if cd in alvo:
            try:
                qtd = float(r['QT_ACAO_TOTAL_CAP_INTEGR']) - float(r['QT_ACAO_TOTAL_TESOURO'] or 0)
            except ValueError:
                continue
            fim, versao = r['DT_REFER'], int(r.get('VERSAO') or 0)
            if qtd > 0 and (fim not in emp[cd].acoes or versao >= emp[cd].acoes[fim][1]):
                emp[cd].acoes[fim] = (qtd, versao)
    # Documentos entregues
    for r in linhas(z, f'{prefixo}_{ano}.csv'):
        cd = r['CD_CVM'].lstrip('0')
        if cd in alvo:
            emp[cd].docs.append((r['DT_RECEB'], r['CATEG_DOC'], r['DT_REFER'], r['LINK_DOC'].replace('http://', 'https://')))


def main():
    os.makedirs(SAIDA, exist_ok=True)
    # 1. Cadastro: códigos de negociação e setor
    # No começo de janeiro o cadastro do ano ainda não existe: usa o do ano anterior
    try:
        ano_fca = ANO
        fca = zipfile.ZipFile(io.BytesIO(baixar(f'{BASE}/FCA/DADOS/fca_cia_aberta_{ANO}.zip')))
    except ArquivoAusente:
        ano_fca = ANO - 1
        fca = zipfile.ZipFile(io.BytesIO(baixar(f'{BASE}/FCA/DADOS/fca_cia_aberta_{ano_fca}.zip')))
    cnpj_cd, info = {}, {}
    for r in linhas(fca, f'fca_cia_aberta_geral_{ano_fca}.csv'):
        cd = r['Codigo_CVM'].lstrip('0')
        cnpj_cd[r['CNPJ_Companhia']] = cd
        info[cd] = {'nome': r['Nome_Empresarial'], 'setor': r['Setor_Atividade'], 'cnpj': r['CNPJ_Companhia']}
    tickers, units = {}, {}
    for r in linhas(fca, f'fca_cia_aberta_valor_mobiliario_{ano_fca}.csv'):
        tk = (r['Codigo_Negociacao'] or '').strip().upper()
        cd = cnpj_cd.get(r['CNPJ_Companhia'])
        tipo = r['Valor_Mobiliario'] or ''
        if not (cd and re.fullmatch(r'[A-Z]{4}\d{1,2}', tk) and not r['Data_Fim_Negociacao'] and r['Mercado'] == 'Bolsa'):
            continue
        if tipo.startswith('Ações') :
            tickers[tk] = cd
        elif tipo.startswith('Unit'):
            # "1 ON e 2 PN", "1 KLBN3 + 4 KLBN4": soma as ações que compõem a unit
            n = sum(int(x) for x in re.findall(r'(\d+)\s*(?:\(\w+\)\s*)?(?=a[cç][oõã]|ON\b|PN\b|[A-Z]{4}\d)', r['Composicao_BDR_Unit'] or '', re.I))
            if n:
                tickers[tk], units[tk] = cd, n
    alvo = set(tickers.values())
    print('empresas com ação na B3:', len(alvo), '| tickers:', len(tickers))
    emp = {cd: Empresa() for cd in alvo}

    # 2. Balanços: DFP (6 anos) e ITR (3 anos)
    for categoria, anos in (('DFP', range(ANO - 6, ANO + 1)), ('ITR', range(ANO - 2, ANO + 1))):
        for ano in anos:
            p = categoria.lower() + '_cia_aberta'
            # Arquivo ainda não publicado (ano corrente ou anterior, no começo do ano): segue sem ele.
            # Qualquer outra falha interrompe a coleta sem gravar nada, para não trocar dados bons por incompletos.
            try:
                z = zipfile.ZipFile(io.BytesIO(baixar(f'{BASE}/{categoria}/DADOS/{p}_{ano}.zip')))
            except ArquivoAusente:
                if ano >= ANO - 1:
                    print('ainda não publicado:', categoria, ano)
                    continue
                sys.exit(f'Falta o arquivo {categoria} {ano} na CVM; nada foi gravado.')
            except Exception as e:  # noqa: BLE001
                sys.exit(f'Falha ao baixar {categoria} {ano}: {e}; nada foi gravado.')
            # composição do capital vem identificada por CNPJ: troca pelo código CVM antes de processar
            processar_zip(ZipComCodigo(z, cnpj_cd), p, ano, emp, alvo)
            print(categoria, ano, 'ok')

    # 3. Um arquivo por empresa
    corte = (dt.date.today() - dt.timedelta(days=8 * 365)).isoformat()
    gravados = 0
    for cd in alvo:
        e = emp[cd]
        tipo = 'con' if e.fatos.get('con', {}).get('Assets') else 'ind'
        fatos = e.fatos.get(tipo, {})
        if not fatos.get('Assets'):
            continue
        conceitos = {}
        for c, d in fatos.items():
            lst = [[ini, fim, round(v, 2), ''] for (ini, fim), (v, _) in d.items() if fim >= corte]
            if lst:
                conceitos[c] = sorted(lst, key=lambda x: (x[1], x[0]))
        # Muitas empresas deixam "Atribuído a Sócios da Controladora" em zero quando não há minoritários
        # relevantes: nesses períodos vale o lucro do período inteiro
        if 'NetIncomeLoss' in conceitos and 'ProfitLoss' in conceitos:
            lucro = {(x[0], x[1]): x[2] for x in conceitos['ProfitLoss']}
            for x in conceitos['NetIncomeLoss']:
                if x[2] == 0 and lucro.get((x[0], x[1])):
                    x[2] = lucro[(x[0], x[1])]
        # Passivo total (sem o patrimônio líquido)
        if 'LiabilitiesCurrent' in conceitos and 'LiabilitiesNoncurrentCVM' in conceitos:
            nc = {x[1]: x[2] for x in conceitos['LiabilitiesNoncurrentCVM']}
            conceitos['Liabilities'] = [['', x[1], x[2] + nc[x[1]], ''] for x in conceitos['LiabilitiesCurrent'] if x[1] in nc]
        conceitos.pop('LiabilitiesNoncurrentCVM', None)
        acoes = None
        # Algumas empresas informam a quantidade de ações em milhares: valor patrimonial por ação
        # acima de R$ 2.000 denuncia a escala e corrige.
        pl = conceitos.get('StockholdersEquity')
        if e.acoes and pl:
            fim = max(e.acoes)
            if pl[-1][2] / e.acoes[fim][0] > 2000:
                e.acoes = {f: (q * 1000, v) for f, (q, v) in e.acoes.items()}
        if e.acoes:
            fim = max(e.acoes)
            acoes = {'data': fim, 'qtd': e.acoes[fim][0]}
            conceitos['SharesOutstandingCVM'] = [['', f, q, ''] for f, (q, _) in sorted(e.acoes.items()) if f >= corte]
        docs = sorted(set(e.docs), reverse=True)
        ultimo = docs[0] if docs else None
        i = info.get(cd, {})
        saida = {
            'cik': cd, 'nome': i.get('nome'), 'setor': i.get('setor'), 'financeira': bool(FINANCEIRO.search(i.get('setor') or '')),
            'demonstracao': 'consolidada' if tipo == 'con' else 'individual',
            'conceitos': conceitos, 'acoes': acoes,
            'documento': {'tipo': ultimo[1], 'referencia': ultimo[2], 'entregue': ultimo[0], 'link': ultimo[3]} if ultimo else None,
        }
        # Nunca troca um arquivo por outro com dados mais antigos (falha parcial na fonte)
        destino = os.path.join(SAIDA, f'{cd}.json')
        if os.path.exists(destino) and ultimo_fim(conceitos) < ultimo_fim(ler(destino).get('conceitos', {})):
            print('mantido o arquivo anterior (mais recente):', cd, file=sys.stderr)
            gravados += 1
            continue
        with open(destino, 'w', encoding='utf-8') as f:
            json.dump(saida, f, ensure_ascii=False, separators=(',', ':'))
        gravados += 1
    mapa = {tk: cd for tk, cd in sorted(tickers.items()) if os.path.exists(os.path.join(SAIDA, f'{cd}.json'))}
    with open(os.path.join(SAIDA, 'tickers.json'), 'w', encoding='utf-8') as f:
        json.dump({'atualizado': dt.datetime.now(dt.timezone.utc).isoformat(timespec='minutes'), 'tickers': mapa,
                   'units': {tk: n for tk, n in units.items() if tk in mapa}}, f, ensure_ascii=False, separators=(',', ':'))
    print('empresas gravadas:', gravados, '| tickers no mapa:', len(mapa))


def ler(caminho):
    try:
        with open(caminho, encoding='utf-8') as f:
            return json.load(f)
    except Exception:  # noqa: BLE001
        return {}


def ultimo_fim(conceitos):
    """Data-fim mais recente de receita ou lucro (o que define o último resultado lido)."""
    datas = [x[1] for c in ('Revenues', 'ProfitLoss', 'NetIncomeLoss') for x in conceitos.get(c, []) if x[0]]
    return max(datas, default='')


class ZipComCodigo:
    """Embrulha o zip: no CSV de composição do capital acrescenta a coluna CD_CVM a partir do CNPJ."""
    def __init__(self, z, cnpj_cd):
        self.z, self.cnpj_cd = z, cnpj_cd

    def namelist(self):
        return self.z.namelist()

    def open(self, nome):
        if 'composicao_capital' not in nome:
            return self.z.open(nome)
        txt = self.z.read(nome).decode('latin-1')
        leitor = csv.DictReader(io.StringIO(txt), delimiter=';')
        saida = io.StringIO()
        campos = leitor.fieldnames + ['CD_CVM']
        w = csv.DictWriter(saida, fieldnames=campos, delimiter=';')
        w.writeheader()
        for r in leitor:
            r['CD_CVM'] = self.cnpj_cd.get(r['CNPJ_CIA'], '')
            w.writerow(r)
        return io.BytesIO(saida.getvalue().encode('latin-1', 'replace'))


if __name__ == '__main__':
    main()
