// Worker da plataforma de análise de ativos (Cloudflare Workers, plano gratuito).
// Busca dados em fontes públicas, guarda as chaves de API e devolve JSON com CORS liberado
// para o site. Respostas ficam em cache por alguns minutos para poupar as fontes.
//
// Rotas:
//   /precos?simbolo=PETR4.SA&intervalo=1d       candles do Yahoo Finance (resposta repassada sem processar)
//        intervalo: 1d (desde a listagem, ou &anos=N), 60m (2 anos), 15m (60 dias)
//   /cripto/candles?par=BTCUSDT&intervalo=1d    até 1.000 candles (Binance; reserva: Gate.io)
//        intervalo: 15m, 1h, 4h, 1d, 1w
//   /cripto/busca?q=xyz          descobre o id do token na CoinGecko
//   /cripto/info?id=bitcoin      market cap, FDV, oferta, volume e exchanges (CoinGecko)
//   /noticias?q=PETR4&lang=pt    notícias dos últimos 30 dias (Google Notícias)
//   /cripto/derivativos?par=BTCUSDT  futuros perpétuos (Gate.io): funding, open interest, long/short, liquidações
//   /cripto/livro?par=BTCUSDT        livro de ofertas à vista (Gate.io): spread e profundidade
//   /cripto/mercado                  Fear & Greed (alternative.me) e dominância do BTC (CoinGecko)
//   /ranking?lista=largest_market_cap&qtd=100   maiores empresas dos EUA por valor de mercado (Yahoo)
//        listas: largest_market_cap, ms_technology, growth_technology_stocks
//   /sec/tickers                 mapa ticker → CIK das empresas americanas (SEC)
//   /sec/fatos?cik=1045810       todos os números dos balanços entregues à SEC (XBRL)
//   /sec/envios?cik=1045810      lista de documentos entregues (10-K, 10-Q, 8-K de resultado)
//        As rotas /sec repassam a resposta da SEC sem processar, para caber no limite de CPU
//        do plano gratuito; o navegador faz as contas.
//
// Variáveis opcionais (Settings > Variables do Worker):
//   ORIGEM          endereço do site, ex.: https://seuusuario.github.io  (recomendada: impede outros sites de usar o Worker)
//   COINGECKO_KEY   chave gratuita "Demo" da CoinGecko (recomendada)
//   SEC_CONTATO     seu e-mail: a SEC exige um contato em cada consulta (obrigatória para ações dos EUA)

const UA = 'Mozilla/5.0 (compatible; PlataformaAnalise/1.0)';
const CACHE_MIN = { precos: 15, candles: 15, busca: 1440, info: 30, noticias: 30, ranking: 60, derivativos: 5, livro: 1, mercado: 30 };

export default {
  async fetch(req, env, ctx) {
    const cors = {
      'Access-Control-Allow-Origin': env.ORIGEM || '*',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Vary': 'Origin',
    };
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
    // Com ORIGEM configurada, outros sites não usam o Worker pelo navegador (scripts fora do navegador
    // ainda conseguem: o limite diário gratuito da Cloudflare é a proteção final)
    const origem = req.headers.get('Origin');
    if (env.ORIGEM && origem && origem !== env.ORIGEM) return json({ erro: 'Origem não autorizada' }, 403, cors);
    if (req.method !== 'GET') return json({ erro: 'Use GET' }, 405, cors);

    const url = new URL(req.url);
    const rota = url.pathname.replace(/\/+$/, '') || '/';
    if (rota.startsWith('/sec/')) return sec(rota, url.searchParams, env, cors);
    if (rota === '/precos') return precos(url.searchParams, cors).catch(e => json({ erro: String(e.message || e) }, 502, cors));
    const rotas = {
      '/cripto/candles': [criptoCandles, CACHE_MIN.candles],
      '/cripto/busca': [criptoBusca, CACHE_MIN.busca],
      '/cripto/info': [criptoInfo, CACHE_MIN.info],
      '/noticias': [noticias, CACHE_MIN.noticias],
      '/ranking': [ranking, CACHE_MIN.ranking],
      '/cripto/derivativos': [criptoDerivativos, CACHE_MIN.derivativos],
      '/cripto/livro': [criptoLivro, CACHE_MIN.livro],
      '/cripto/mercado': [criptoMercado, CACHE_MIN.mercado],
    };
    if (!rotas[rota]) return json({ erro: 'Rota desconhecida', rotas: Object.keys(rotas) }, 404, cors);

    // Cache da Cloudflare: mesma pergunta, mesma resposta por alguns minutos.
    // (No endereço gratuito *.workers.dev o cache não guarda nada; passa a valer com domínio próprio.)
    const cache = caches.default;
    const chave = new Request(url.toString(), { method: 'GET' });
    const guardada = await cache.match(chave);
    if (guardada) return comCors(guardada, cors);

    try {
      const [fn, minutos] = rotas[rota];
      const dados = await fn(url.searchParams, env);
      // Resposta parcial (uma das fontes fora do ar) não vai para o cache
      const resp = json(dados, 200, { ...cors, 'Cache-Control': dados.parcial ? 'no-store' : `public, max-age=${minutos * 60}` });
      if (!dados.parcial) ctx.waitUntil(cache.put(chave, resp.clone()));
      return resp;
    } catch (e) {
      return json({ erro: String(e.message || e) }, 502, cors);
    }
  },
};

function json(obj, status, headers) {
  return new Response(JSON.stringify(obj), {
    status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers },
  });
}
function comCors(resp, cors) {
  const r = new Response(resp.body, resp);
  for (const [k, v] of Object.entries(cors)) r.headers.set(k, v);
  return r;
}
function exigir(params, nome) {
  const v = (params.get(nome) || '').trim();
  if (!v) throw new Error(`Informe o parâmetro "${nome}"`);
  if (!/^[A-Za-z0-9.\-_^= ]{1,40}$/.test(v) || v.includes('..')) throw new Error(`Valor inválido em "${nome}"`);
  return v;
}
async function buscar(u, opcoes = {}) {
  const r = await fetch(u, { headers: { 'User-Agent': UA, ...(opcoes.headers || {}) } });
  if (!r.ok) throw new Error(`Fonte respondeu ${r.status}: ${new URL(u).host}`);
  return opcoes.texto ? r.text() : r.json();
}

// ---------- Ações (B3 e EUA) ----------
// Repassa a resposta do Yahoo sem processar: o histórico diário completo de um índice passa de 2 MB e
// estouraria o limite de CPU do plano gratuito. O navegador converte (deYahoo, em app.js).
async function precos(p, cors) {
  let simbolo;
  try { simbolo = exigir(p, 'simbolo').toUpperCase(); } catch (e) { return json({ erro: e.message }, 400, cors); }
  if (!/^[A-Z0-9^][A-Z0-9.\-=^]{0,19}$/.test(simbolo) || simbolo.includes('..')) return json({ erro: 'Símbolo inválido' }, 400, cors);
  const faixas = { '1d': '10y', '60m': '730d', '15m': '60d' };
  const intervalo = p.get('intervalo') || '1d';
  if (!faixas[intervalo]) return json({ erro: 'Intervalo inválido: use 1d, 60m ou 15m' }, 400, cors);
  // Diário: histórico completo desde a listagem (period1=0 mantém candles diários; range=max viraria mensal),
  // ou só os últimos N anos quando o site pede (índices usados como comparação)
  const anos = Math.min(60, Math.max(0, parseInt(p.get('anos') || '0', 10) || 0));
  const agora = Math.floor(Date.now() / 1000);
  const periodo = intervalo === '1d' ? `period1=${anos ? agora - anos * 31557600 : 0}&period2=${agora}` : `range=${faixas[intervalo]}`;
  const u = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(simbolo)}?${periodo}&interval=${intervalo}&events=div`;
  const r = await fetch(u, { headers: { 'User-Agent': UA } });
  if (!r.ok) return json({ erro: r.status === 404 ? 'Ativo não encontrado no Yahoo Finance' : `Yahoo respondeu ${r.status}` }, r.status === 404 ? 404 : 502, cors);
  return new Response(r.body, {
    status: 200,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': `public, max-age=${CACHE_MIN.precos * 60}`, ...cors },
  });
}

// ---------- Cripto ----------
async function criptoCandles(p) {
  const par = exigir(p, 'par').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const intervalo = p.get('intervalo') || '1d';
  const gateIv = { '15m': '15m', '1h': '1h', '4h': '4h', '1d': '1d', '1w': '7d' }[intervalo];
  if (!gateIv) throw new Error('Intervalo inválido: use 15m, 1h, 4h, 1d ou 1w');
  // Páginas de 1.000 candles, buscadas do mais recente para o mais antigo
  const paginas = { '1d': 4, '1w': 1, '4h': 3, '1h': 3, '15m': 3 }[intervalo];
  try {
    let fim = Date.now(), linhas = [];
    for (let i = 0; i < paginas; i++) {
      const k = await buscar(`https://api.binance.com/api/v3/klines?symbol=${par}&interval=${intervalo}&limit=1000&endTime=${fim}`);
      if (!Array.isArray(k) || !k.length) break;
      linhas = k.concat(linhas); fim = k[0][0] - 1;
      if (k.length < 1000) break;
    }
    if (!linhas.length) throw new Error('vazio');
    return montarCandles('Binance', linhas.map(x => [x[0] / 1000, +x[1], +x[2], +x[3], +x[4], +x[7]]));
  } catch (e) {
    // Reserva: Gate.io (par no formato BTC_USDT)
    const gatePar = par.replace(/(USDT|USDC|BTC|ETH)$/, '_$1');
    const seg = { '15m': 900, '1h': 3600, '4h': 14400, '1d': 86400, '7d': 604800 }[gateIv];
    let ate = Math.floor(Date.now() / 1000), linhas = [];
    for (let i = 0; i < paginas; i++) {
      const g = await buscar(`https://api.gateio.ws/api/v4/spot/candlesticks?currency_pair=${gatePar}&interval=${gateIv}&from=${ate - seg * 999}&to=${ate}`);
      if (!Array.isArray(g) || !g.length) break;
      linhas = g.concat(linhas); ate = +g[0][0] - seg;
      if (g.length < 1000) break;
    }
    if (!linhas.length) throw new Error('Par não encontrado na Binance nem na Gate.io');
    // Gate: [tempo, volume em moeda de cotação, fechamento, máxima, mínima, abertura, ...]
    return montarCandles('Gate.io', linhas.map(x => [+x[0], +x[5], +x[3], +x[4], +x[2], +x[1]]));
  }
}
// Par BTCUSDT → contrato BTC_USDT da Gate.io
const contratoGate = par => par.replace(/[^A-Z0-9]/g, '').replace(/(USDT|USDC)$/, '_$1');
async function criptoDerivativos(p) {
  const c = contratoGate(exigir(p, 'par').toUpperCase());
  const base = 'https://api.gateio.ws/api/v4/futures/usdt';
  const [ct, fr, st] = await Promise.all([
    buscar(`${base}/contracts/${c}`),
    buscar(`${base}/funding_rate?contract=${c}&limit=200`).catch(() => []), // a Gate.io guarda 30 dias
    buscar(`${base}/contract_stats?contract=${c}&interval=1h&limit=48`).catch(() => []),
  ]);
  return {
    fonte: 'Gate.io (futuros perpétuos USDT)', contrato: c,
    funding: +ct.funding_rate, fundingProximo: +(ct.funding_rate_indicative || ct.funding_rate), intervaloH: (ct.funding_interval || 28800) / 3600,
    juroBase8h: ct.interest_rate != null ? +ct.interest_rate / 3 : null, // juro diário do contrato, em 8 horas
    oiLado: ct.position_size != null ? +ct.position_size * +ct.quanto_multiplier * +ct.mark_price : null, // contratos em aberto, contados uma vez
    marca: +ct.mark_price, indice: +ct.index_price,
    fundingHist: (fr || []).map(x => [x.t, +x.r]).reverse(),
    horas: (st || []).map(x => ({ t: x.time, oi: x.open_interest_usd, preco: x.mark_price, lsr: x.lsr_account, lsrTop: x.top_lsr_size,
      compra: x.long_taker_size, venda: x.short_taker_size, liqLong: x.long_liq_usd, liqShort: x.short_liq_usd })),
  };
}
async function criptoLivro(p) {
  const c = contratoGate(exigir(p, 'par').toUpperCase());
  // 1.000 níveis por lado: no BTC alcança perto de 2% do preço; com 200, só 0,4%
  const j = await buscar(`https://api.gateio.ws/api/v4/spot/order_book?currency_pair=${c}&limit=1000`);
  const bids = (j.bids || []).map(x => [+x[0], +x[1]]), asks = (j.asks || []).map(x => [+x[0], +x[1]]);
  if (!bids.length || !asks.length) throw new Error('Livro vazio');
  const meio = (bids[0][0] + asks[0][0]) / 2;
  // Profundidade até pct do preço; nula quando o livro recebido não chega tão longe (o total seria subestimado)
  const prof = (lado, pct, compra) => {
    const ultimo = lado[lado.length - 1][0], alcanca = compra ? ultimo <= meio * (1 - pct) : ultimo >= meio * (1 + pct);
    return alcanca || lado.length < 1000 ? lado.filter(([pr]) => compra ? pr >= meio * (1 - pct) : pr <= meio * (1 + pct)).reduce((a, [pr, q]) => a + pr * q, 0) : null;
  };
  return {
    fonte: 'Gate.io (livro à vista)', meio, spread: (asks[0][0] - bids[0][0]) / meio,
    compra05: prof(bids, 0.005, true), venda05: prof(asks, 0.005, false),
    compra1: prof(bids, 0.01, true), venda1: prof(asks, 0.01, false),
    compra2: prof(bids, 0.02, true), venda2: prof(asks, 0.02, false),
    alcance: Math.min(meio - bids[bids.length - 1][0], asks[asks.length - 1][0] - meio) / meio,
  };
}
async function criptoMercado(_, env) {
  const [fg, gl] = await Promise.all([
    buscar('https://api.alternative.me/fng/?limit=30').catch(() => null),
    buscar('https://api.coingecko.com/api/v3/global', cgHeaders(env)).catch(() => null),
  ]);
  const g = gl && gl.data;
  if (!g && !(fg && fg.data)) throw new Error('alternative.me e CoinGecko fora do ar');
  return {
    fonte: 'alternative.me e CoinGecko', parcial: !g || !(fg && fg.data),
    medo: fg && fg.data ? fg.data.map(x => [+x.timestamp, +x.value, x.value_classification]).reverse() : [],
    dominanciaBtc: g ? g.market_cap_percentage.btc : null, dominanciaEth: g ? g.market_cap_percentage.eth : null,
    capTotal: g ? g.total_market_cap.usd : null, capVar24h: g ? g.market_cap_change_percentage_24h_usd : null,
  };
}

function montarCandles(fonte, linhas) {
  const out = { t: [], o: [], h: [], l: [], c: [], v: [] };
  for (const [t, o, h, l, c, v] of linhas) {
    out.t.push(t); out.o.push(o); out.h.push(h); out.l.push(l); out.c.push(c); out.v.push(v);
  }
  return { fonte, candles: out, volumeEm: 'moeda de cotação (ex.: USDT)' };
}
function cgHeaders(env) {
  return env.COINGECKO_KEY ? { headers: { 'x-cg-demo-api-key': env.COINGECKO_KEY } } : {};
}
async function criptoBusca(p, env) {
  const q = exigir(p, 'q');
  const j = await buscar(`https://api.coingecko.com/api/v3/search?query=${encodeURIComponent(q)}`, cgHeaders(env));
  return {
    fonte: 'CoinGecko',
    moedas: (j.coins || []).slice(0, 8).map(c => ({ id: c.id, nome: c.name, simbolo: c.symbol, rank: c.market_cap_rank })),
  };
}
async function criptoInfo(p, env) {
  const id = exigir(p, 'id').toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(id)) throw new Error('Id inválido');
  const u = `https://api.coingecko.com/api/v3/coins/${encodeURIComponent(id)}?localization=false&tickers=true&community_data=false&developer_data=false`;
  let j;
  try {
    j = await buscar(u, cgHeaders(env));
  } catch (e) {
    // Sem chave, a CoinGecko costuma recusar (429) a consulta completa vinda dos IPs compartilhados da Cloudflare.
    // Plano B: o resumo de mercado, mais leve (sem a lista de exchanges)
    const m = await buscar(`https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&ids=${encodeURIComponent(id)}`, cgHeaders(env));
    const x = Array.isArray(m) && m[0];
    if (!x) throw e;
    return {
      fonte: 'CoinGecko (resumo)', parcial: true,
      id: x.id, nome: x.name, simbolo: (x.symbol || '').toUpperCase(), categorias: [], lancamento: null,
      precoUsd: x.current_price, variacao24h: x.price_change_percentage_24h, marketCap: x.market_cap,
      fdv: x.fully_diluted_valuation, volume24h: x.total_volume,
      ofertaCirculante: x.circulating_supply, ofertaTotal: x.total_supply, ofertaMaxima: x.max_supply,
      exchanges: null, maiorExchangePct: null, paresBinance: [],
    };
  }
  const md = j.market_data || {};
  const exchanges = new Set((j.tickers || []).filter(t => !t.is_stale).map(t => t.market && t.market.identifier));
  const volPorExchange = {};
  for (const t of j.tickers || []) {
    const ex = t.market && t.market.identifier;
    if (ex && t.converted_volume && t.converted_volume.usd) volPorExchange[ex] = (volPorExchange[ex] || 0) + t.converted_volume.usd;
  }
  const vols = Object.values(volPorExchange);
  const somaVol = vols.reduce((a, b) => a + b, 0);
  return {
    fonte: 'CoinGecko',
    id: j.id, nome: j.name, simbolo: (j.symbol || '').toUpperCase(), categorias: j.categories || [],
    lancamento: j.genesis_date || null,
    precoUsd: md.current_price && md.current_price.usd,
    variacao24h: md.price_change_percentage_24h,
    marketCap: md.market_cap && md.market_cap.usd,
    fdv: md.fully_diluted_valuation && md.fully_diluted_valuation.usd,
    volume24h: md.total_volume && md.total_volume.usd,
    ofertaCirculante: md.circulating_supply, ofertaTotal: md.total_supply, ofertaMaxima: md.max_supply,
    exchanges: exchanges.size,
    maiorExchangePct: somaVol ? Math.max(...vols) / somaVol : null,
    paresBinance: (j.tickers || []).filter(t => t.market && t.market.identifier === 'binance').map(t => t.base + t.target),
  };
}

// ---------- Ranking por valor de mercado (listas prontas do Yahoo Finance) ----------
async function ranking(p) {
  const lista = p.get('lista') || 'largest_market_cap';
  if (!['largest_market_cap', 'ms_technology', 'growth_technology_stocks'].includes(lista)) throw new Error('Lista inválida');
  const qtd = Math.min(250, Math.max(10, parseInt(p.get('qtd') || '100', 10) || 100));
  const j = await buscar(`https://query1.finance.yahoo.com/v1/finance/screener/predefined/saved?scrIds=${lista}&count=${qtd}`);
  const r = j.finance && j.finance.result && j.finance.result[0];
  if (!r) throw new Error('Lista indisponível no Yahoo');
  const seg = t => t ? new Date(t * 1000).toISOString().slice(0, 10) : null;
  return {
    fonte: 'Yahoo Finance', lista: r.title, total: r.total, atualizado: Date.now(),
    itens: (r.quotes || []).filter(q => q.marketCap).map(q => ({
      simbolo: q.symbol, nome: q.longName || q.shortName || q.symbol, valorMercado: q.marketCap, moeda: q.currency,
      preco: q.regularMarketPrice, dia: q.regularMarketChangePercent, ano: q.fiftyTwoWeekChangePercent,
      pl: q.trailingPE || null, plProjetado: q.forwardPE || null, lpaProjetado: q.epsForward || null,
      proximoResultado: seg(q.earningsTimestampStart || q.earningsTimestamp), resultadoEstimado: !!q.isEarningsDateEstimate,
      bolsa: q.fullExchangeName || q.exchange, tipo: q.typeDisp || q.quoteType,
    })).sort((a, b) => b.valorMercado - a.valorMercado),
  };
}

// ---------- SEC (balanços das empresas americanas) ----------
async function sec(rota, p, env, cors) {
  let alvo, horas;
  if (rota === '/sec/tickers') { alvo = 'https://www.sec.gov/files/company_tickers.json'; horas = 24; }
  else if (rota === '/sec/fatos' || rota === '/sec/envios') {
    const cik = (p.get('cik') || '').replace(/\D/g, '');
    if (!cik || cik.length > 10) return json({ erro: 'Informe o CIK (só números)' }, 400, cors);
    const dez = cik.padStart(10, '0');
    alvo = rota === '/sec/fatos' ? `https://data.sec.gov/api/xbrl/companyfacts/CIK${dez}.json` : `https://data.sec.gov/submissions/CIK${dez}.json`;
    horas = 6;
  } else return json({ erro: 'Rota desconhecida' }, 404, cors);
  // A SEC recusa consultas sem um e-mail de contato no User-Agent
  const contato = (env.SEC_CONTATO || '').trim();
  if (!/^[^\s@<>"]+@[^\s@<>"]+\.[a-z]{2,}$/i.test(contato)) return json({ erro: 'Configure a variável SEC_CONTATO do Worker com o seu e-mail (a SEC exige um contato)' }, 500, cors);
  const r = await fetch(alvo, { headers: { 'User-Agent': `analise-ativos ${contato}`, 'Accept-Encoding': 'gzip' } });
  if (!r.ok) return json({ erro: `SEC respondeu ${r.status}` }, r.status === 404 ? 404 : 502, cors);
  return new Response(r.body, {
    status: 200,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': `public, max-age=${horas * 3600}`, ...cors },
  });
}

// ---------- Notícias ----------
async function noticias(p) {
  const q = exigir(p, 'q');
  const pt = (p.get('lang') || 'pt') === 'pt';
  const loc = pt ? 'hl=pt-BR&gl=BR&ceid=BR:pt-419' : 'hl=en-US&gl=US&ceid=US:en';
  const xml = await buscar(`https://news.google.com/rss/search?q=${encodeURIComponent(q + ' when:30d')}&${loc}`, { texto: true });
  const itens = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(m => m[1]);
  const tag = (s, n) => {
    const r = s.match(new RegExp(`<${n}[^>]*>([\\s\\S]*?)</${n}>`));
    return r ? r[1].replace(/<!\[CDATA\[|\]\]>/g, '').trim() : '';
  };
  const limpar = s => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');
  const lista = itens.map(s => {
    const fonte = limpar(tag(s, 'source'));
    let titulo = limpar(tag(s, 'title'));
    if (fonte && titulo.endsWith(' - ' + fonte)) titulo = titulo.slice(0, -(fonte.length + 3));
    return { titulo, fonte, link: tag(s, 'link'), data: new Date(tag(s, 'pubDate')).getTime() / 1000 };
  }).filter(n => n.titulo && !/^[A-Z0-9_]+$/.test(n.titulo)).sort((a, b) => b.data - a.data);
  const agora = Date.now() / 1000;
  return {
    fonte: 'Google Notícias',
    total30d: lista.length,
    ultimos7d: lista.filter(n => agora - n.data < 7 * 86400).length,
    itens: lista.slice(0, 30), // 30 manchetes para medir o tom; a tela mostra 12
  };
}
