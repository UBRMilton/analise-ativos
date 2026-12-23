"""Histórico de mercado para a calibração da nota (backtest e auditoria).

Guarda, a cada execução, o que não existe em histórico gratuito e por isso não pode ser baixado depois:
derivativos de cripto (open interest, contas compradas/vendidas, maiores traders, fluxo agressor,
liquidações, funding), livro de ofertas, dominância do bitcoin, as 250 maiores criptos de cada dia
(evita o viés de sobrevivência), consenso dos analistas e datas de resultado das ações americanas,
e as manchetes usadas no tom das notícias.

Grava arquivos mensais pequenos em dados/historico/ (CSV e JSONL), sem duplicar linhas já gravadas.
Uma fonte que falha não interrompe as outras: o erro vai para dados/historico/erros.csv.
"""
import csv, datetime as dt, gzip, io, json, os, re, sys, time, urllib.parse, urllib.request
import xml.etree.ElementTree as ET
from email.utils import parsedate_to_datetime

WORKER = os.environ.get('WORKER_URL', 'https://analise-ativos.ubrmilton.workers.dev').rstrip('/')
BASE = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'dados', 'historico')
AGORA = dt.datetime.now(dt.timezone.utc)
MES = AGORA.strftime('%Y-%m')
HOJE = AGORA.strftime('%Y-%m-%d')
UA = 'Mozilla/5.0 (analise-ativos; coleta de historico)'

CRIPTOS = ['BTC', 'ETH', 'SOL', 'XRP', 'BNB', 'DOGE', 'ADA', 'AVAX', 'LINK', 'DOT', 'BCH', 'SUI',
           'NEAR', 'APT', 'ARB', 'OP', 'LTC', 'TRX', 'PEPE', 'ATOM', 'HYPE']
LISTAS_ACOES = ['largest_market_cap', 'ms_technology', 'growth_technology_stocks']
NOTICIAS = [('NVDA stock', 'en'), ('AMD stock', 'en'), ('MU stock', 'en'), ('AVGO stock', 'en'),
            ('MSFT stock', 'en'), ('AAPL stock', 'en'), ('ANT stock', 'en'), ('MGLU3', 'pt'),
            ('Bitcoin crypto', 'en'), ('Ethereum crypto', 'en'), ('Solana crypto', 'en')]

erros = []


def pegar(url, tentativas=3, espera=40):
    ultimo = None
    for i in range(tentativas):
        try:
            req = urllib.request.Request(url, headers={'User-Agent': UA, 'Accept-Encoding': 'gzip'})
            with urllib.request.urlopen(req, timeout=espera) as r:
                dados = r.read()
                if r.headers.get('Content-Encoding') == 'gzip':
                    dados = gzip.decompress(dados)
                return json.loads(dados)
        except Exception as e:  # noqa: BLE001
            ultimo = e
            time.sleep(4 * (i + 1))
    raise RuntimeError(f'{url.split("?")[0]}: {ultimo}')


def worker(rota, **k):
    return pegar(WORKER + rota, **k)


def acrescentar_csv(nome, campos, linhas, chave):
    """Acrescenta linhas a um CSV mensal, pulando as que já existem (mesma chave)."""
    if not linhas:
        return 0
    caminho = os.path.join(BASE, nome)
    os.makedirs(os.path.dirname(caminho), exist_ok=True)
    vistas = set()
    if os.path.exists(caminho):
        with open(caminho, newline='', encoding='utf-8') as f:
            for r in csv.DictReader(f):
                vistas.add(tuple(r[k] for k in chave))
    novas = [l for l in linhas if tuple(str(l[k]) for k in chave) not in vistas]
    novo_arquivo = not os.path.exists(caminho)
    with open(caminho, 'a', newline='', encoding='utf-8') as f:
        w = csv.DictWriter(f, fieldnames=campos, extrasaction='ignore')
        if novo_arquivo:
            w.writeheader()
        w.writerows(novas)
    return len(novas)


def acrescentar_jsonl(nome, itens, chave):
    if not itens:
        return 0
    caminho = os.path.join(BASE, nome)
    os.makedirs(os.path.dirname(caminho), exist_ok=True)
    vistas = set()
    if os.path.exists(caminho):
        with open(caminho, encoding='utf-8') as f:
            for l in f:
                try:
                    vistas.add(chave(json.loads(l)))
                except Exception:  # noqa: BLE001
                    pass
    novos = [i for i in itens if chave(i) not in vistas]
    with open(caminho, 'a', encoding='utf-8') as f:
        for i in novos:
            f.write(json.dumps(i, ensure_ascii=False, separators=(',', ':')) + '\n')
    return len(novos)


def coletado_hoje(nome):
    caminho = os.path.join(BASE, nome)
    if not os.path.exists(caminho):
        return False
    with open(caminho, encoding='utf-8') as f:
        # A data da coleta é a primeira coluna; outras datas da linha (próximo resultado) não contam
        return any(l.startswith(HOJE + ',') for l in f)


def r6(x):
    return None if x is None else float(f'{x:.6g}')


def cripto():
    horas, funding, fotos = [], [], []
    for c in CRIPTOS:
        par = c + 'USDT'
        try:
            dv = worker('/cripto/derivativos?par=' + par)
            for h in dv.get('horas') or []:
                horas.append({'moeda': c, 't': h['t'], 'oi': r6(h.get('oi')), 'preco': r6(h.get('preco')), 'lsr': r6(h.get('lsr')),
                              'lsrTop': r6(h.get('lsrTop')), 'compra': r6(h.get('compra')), 'venda': r6(h.get('venda')),
                              'liqLong': r6(h.get('liqLong')), 'liqShort': r6(h.get('liqShort'))})
            for t, taxa in dv.get('fundingHist') or []:
                funding.append({'moeda': c, 't': t, 'taxa': taxa, 'intervaloH': dv.get('intervaloH')})
            foto = {'moeda': c, 't': int(AGORA.timestamp()), 'funding': dv.get('funding'), 'marca': dv.get('marca'), 'indice': dv.get('indice')}
        except Exception as e:  # noqa: BLE001
            erros.append(('derivativos', c, str(e)))
            foto = {'moeda': c, 't': int(AGORA.timestamp())}
        try:
            lv = worker('/cripto/livro?par=' + par)
            foto.update({k: r6(lv.get(k)) for k in ('meio', 'spread', 'compra05', 'venda05', 'compra1', 'venda1', 'compra2', 'venda2', 'alcance')})
        except Exception as e:  # noqa: BLE001
            erros.append(('livro', c, str(e)))
        fotos.append(foto)
    n1 = acrescentar_csv(f'cripto/derivativos-horas-{MES}.csv',
                         ['moeda', 't', 'oi', 'preco', 'lsr', 'lsrTop', 'compra', 'venda', 'liqLong', 'liqShort'], horas, ('moeda', 't'))
    n2 = acrescentar_csv(f'cripto/funding-{MES}.csv', ['moeda', 't', 'taxa', 'intervaloH'], funding, ('moeda', 't'))
    n3 = acrescentar_csv(f'cripto/livro-e-funding-atual-{MES}.csv',
                         ['moeda', 't', 'funding', 'marca', 'indice', 'meio', 'spread', 'compra05', 'venda05', 'compra1', 'venda1', 'compra2', 'venda2', 'alcance'],
                         fotos, ('moeda', 't'))
    print(f'cripto: {n1} horas de derivativos, {n2} fundings, {n3} fotos do livro')


def mercado_cripto():
    # Direto da CoinGecko: ela recusa parte das consultas vindas da Cloudflare (Worker)
    try:
        g = pegar('https://api.coingecko.com/api/v3/global')['data']
        acrescentar_csv(f'cripto/mercado-{MES}.csv', ['t', 'capTotal', 'volTotal', 'domBtc', 'domEth', 'capVar24h'], [{
            't': int(AGORA.timestamp()), 'capTotal': r6(g['total_market_cap'].get('usd')), 'volTotal': r6(g['total_volume'].get('usd')),
            'domBtc': r6(g['market_cap_percentage'].get('btc')), 'domEth': r6(g['market_cap_percentage'].get('eth')),
            'capVar24h': r6(g.get('market_cap_change_percentage_24h_usd'))}], ('t',))
    except Exception as e:  # noqa: BLE001
        erros.append(('coingecko global', '', str(e)))
    try:
        fg = pegar('https://api.alternative.me/fng/?limit=0')['data']
        acrescentar_csv('cripto/fear-greed.csv', ['t', 'valor', 'classe'],
                        [{'t': x['timestamp'], 'valor': x['value'], 'classe': x['value_classification']} for x in fg], ('t',))
    except Exception as e:  # noqa: BLE001
        erros.append(('fear greed', '', str(e)))
    # As 250 maiores de cada dia: o universo do backtest de cripto sem viés de sobrevivência
    linhas = []
    for pagina in (1, 2):
        try:
            for x in pegar(f'https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=125&page={pagina}'):
                linhas.append({'data': HOJE, 'id': x['id'], 'simbolo': (x.get('symbol') or '').upper(), 'rank': x.get('market_cap_rank'),
                               'preco': r6(x.get('current_price')), 'cap': r6(x.get('market_cap')), 'fdv': r6(x.get('fully_diluted_valuation')),
                               'volume24h': r6(x.get('total_volume')), 'circulante': r6(x.get('circulating_supply')),
                               'total': r6(x.get('total_supply')), 'maxima': r6(x.get('max_supply'))})
            time.sleep(3)
        except Exception as e:  # noqa: BLE001
            erros.append(('coingecko markets', str(pagina), str(e)))
    n = acrescentar_csv(f'cripto/maiores-{MES}.csv', ['data', 'id', 'simbolo', 'rank', 'preco', 'cap', 'fdv', 'volume24h', 'circulante', 'total', 'maxima'],
                        linhas, ('data', 'id'))
    print(f'mercado cripto: {n} linhas das maiores criptos')


def acoes():
    linhas = []
    for lista in LISTAS_ACOES:
        try:
            j = worker(f'/ranking?lista={lista}&qtd=250')
            for x in j.get('itens') or []:
                linhas.append({'data': HOJE, 'lista': lista, 'simbolo': x.get('simbolo'), 'valorMercado': r6(x.get('valorMercado')),
                               'preco': x.get('preco'), 'pl': r6(x.get('pl')), 'plProjetado': r6(x.get('plProjetado')),
                               'lpaProjetado': r6(x.get('lpaProjetado')), 'proximoResultado': x.get('proximoResultado'),
                               'resultadoEstimado': x.get('resultadoEstimado'), 'bolsa': x.get('bolsa')})
        except Exception as e:  # noqa: BLE001
            erros.append(('ranking', lista, str(e)))
    n = acrescentar_csv(f'acoes/consenso-{MES}.csv',
                        ['data', 'lista', 'simbolo', 'valorMercado', 'preco', 'pl', 'plProjetado', 'lpaProjetado', 'proximoResultado', 'resultadoEstimado', 'bolsa'],
                        linhas, ('data', 'lista', 'simbolo'))
    print(f'ações: {n} linhas de consenso e datas de resultado')


def google_direto(q, lang):
    """Google Notícias sem passar pelo Worker: às vezes ele recusa a Cloudflare e aceita o GitHub, ou o contrário."""
    loc = 'hl=pt-BR&gl=BR&ceid=BR:pt-419' if lang == 'pt' else 'hl=en-US&gl=US&ceid=US:en'
    url = f'https://news.google.com/rss/search?q={urllib.parse.quote(q + " when:30d")}&{loc}'
    with urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': UA}), timeout=12) as r:
        raiz = ET.fromstring(r.read())
    itens = []
    for it in raiz.iter('item'):
        titulo, fonte = (it.findtext('title') or '').strip(), (it.findtext('source') or '').strip()
        if fonte and titulo.endswith(' - ' + fonte):
            titulo = titulo[:-(len(fonte) + 3)]
        try:
            data = int(parsedate_to_datetime(it.findtext('pubDate')).timestamp())
        except Exception:  # noqa: BLE001
            data = None
        if titulo and not re.fullmatch(r'[A-Z0-9_]+', titulo):
            itens.append({'titulo': titulo, 'fonte': fonte, 'data': data})
    return sorted(itens, key=lambda x: -(x['data'] or 0))[:30]


def buscas_de_hoje():
    """Buscas que já trouxeram manchetes hoje: só as que faltam são refeitas na execução seguinte."""
    caminho = os.path.join(BASE, f'noticias/manchetes-{MES}.jsonl')
    feitas = set()
    if os.path.exists(caminho):
        with open(caminho, encoding='utf-8') as f:
            for l in f:
                try:
                    i = json.loads(l)
                    if i.get('coletado') == HOJE:
                        feitas.add(i['busca'])
                except ValueError:
                    pass
    return feitas


def noticias():
    itens, feitas = [], set() if os.environ.get('TUDO') else buscas_de_hoje()
    for q, lang in NOTICIAS:
        if q in feitas:
            continue
        try:
            try:
                lista = worker(f'/noticias?q={urllib.parse.quote(q)}&lang={lang}', tentativas=1, espera=12).get('itens') or []
            except Exception:  # noqa: BLE001
                lista = google_direto(q, lang)
            for n in lista:
                itens.append({'busca': q, 'coletado': HOJE, 'data': n.get('data'), 'titulo': n.get('titulo'), 'fonte': n.get('fonte')})
            time.sleep(2)
        except Exception as e:  # noqa: BLE001
            erros.append(('noticias', q, str(e)))
    n = acrescentar_jsonl(f'noticias/manchetes-{MES}.jsonl', itens, lambda i: (i['busca'], i['titulo']))
    print(f'notícias: {n} manchetes novas')


def main():
    os.makedirs(BASE, exist_ok=True)
    cripto()
    mercado_cripto()
    # Ações e notícias: uma vez por dia. O GitHub atrasa os horários agendados em várias horas, então a regra
    # é "ainda não coletado hoje", e não uma hora fixa (que podia nunca ser atingida)
    if os.environ.get('TUDO') or not coletado_hoje(f'acoes/consenso-{MES}.csv'):
        acoes()
    noticias()  # cada execução tenta só as buscas que ainda faltam no dia
    acrescentar_csv('erros.csv', ['quando', 'fonte', 'item', 'erro'],
                    [{'quando': AGORA.strftime('%Y-%m-%dT%H:%M'), 'fonte': f, 'item': i, 'erro': e[:300]} for f, i, e in erros],
                    ('quando', 'fonte', 'item'))
    print(f'{len(erros)} falhas registradas')
    # Só falha o robô se nada funcionou
    if len(erros) >= len(CRIPTOS) * 2:
        sys.exit('Quase todas as fontes falharam; veja dados/historico/erros.csv')


if __name__ == '__main__':
    main()
