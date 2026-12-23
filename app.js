// Interface: busca dados no Worker, calcula nota e leituras, desenha o gráfico e os cartões de análise.
(function () {
  'use strict';
  const M = window.Motor, G = window.Grafico, T = window.Tecnico, P = window.Painel, MA = window.Macro, F = window.Fundamentos, C = window.Carteira, R = window.Resultados, TEC = window.Tecnologia, V = window.Valuation, TOK = window.Tokenomics, CR = window.Cripto;
  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const fmt = (x, c = 2) => x == null || isNaN(x) ? '—' : x.toLocaleString('pt-BR', { minimumFractionDigits: c, maximumFractionDigits: c });
  const ler = (k, padrao) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : padrao; } catch (e) { return padrao; } };
  const gravar = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* sem armazenamento */ } };

  const LISTA_PADRAO = { acao: ['NVDA', 'AMD', 'MU', 'AVGO', 'MSFT', 'AAPL', 'MGLU3'], cripto: ['BTC', 'ETH', 'SOL'] };
  const NOMES_TF = { '15m': '15 min', '1h': '1 h', '4h': '4 h', '1D': 'diário', '1S': 'semanal', '1M': 'mensal' };
  const estado = {
    mercado: 'acao', ultimos: ler('ultimos', { acao: 'NVDA', cripto: 'BTC' }), tfs: ler('tfs', { acao: '1D', cripto: '4h' }), perfis: ler('perfis', { acao: 'hold', cripto: 'swing' }), tf: ler('tf', '1D'), tema: ler('tema', 'claro'),
    opcoes: ler('opcoes3', { mm9: false, mm21: true, mm50: true, mm200: true, bb: false, volume: true, ifr: false, macd: false, sinais: true }),
    macro: null, avaliacoes: {}, indices: {}, paresCache: {}, dcf: {}, rankings: {},
    lista: window.SNAPSHOT ? { acao: ['NVDA', 'MU', 'PETR4'], cripto: ['BTC', 'SOL'] } : ler('lista', LISTA_PADRAO), notas: ler('notas', {}), dados: null,
  };

  // Perfis por mercado: ações em swing longo ou buy and hold; cripto em swing curto ou day trade
  const PERFIS = { acao: [['swing', 'Swing longo'], ['hold', 'Buy and hold']], cripto: [['swing', 'Swing curto'], ['day', 'Day trade']] };
  const tipoAtual = () => estado.dados ? estado.dados.tipo : estado.mercado;
  Object.defineProperty(estado, 'perfil', {
    get() { const t = tipoAtual(), p = estado.perfis[t]; return PERFIS[t].some(x => x[0] === p) ? p : PERFIS[t][0][0]; },
    set(v) { estado.perfis[tipoAtual()] = v; },
  });
  const nomePerfil = (tipo, p) => (PERFIS[tipo].find(x => x[0] === p) || [, p === 'hold' ? 'Buy and hold' : p])[1];
  function botoesPerfil() {
    const t = tipoAtual();
    document.querySelectorAll('[data-perfil]').forEach((b, i) => { b.dataset.perfil = PERFIS[t][i][0]; b.textContent = PERFIS[t][i][1]; });
    marcar('[data-perfil]', b => b.dataset.perfil === estado.perfil);
  }

  // ---------- Dados ----------
  async function api(rota) {
    if (window.SNAPSHOT) {
      const r = window.SNAPSHOT[rota.replace(/&anos=\d+/, '')];
      if (!r) throw new Error('na prévia só há dados de PETR4, NVDA, AMD e BTC');
      return JSON.parse(JSON.stringify(r));
    }
    const base = (window.CONFIG && window.CONFIG.WORKER_URL || '').replace(/\/$/, '');
    const r = await fetch(base + rota);
    const j = await r.json().catch(() => ({ erro: 'resposta inválida do Worker' }));
    if (!r.ok || j.erro) throw new Error(j.erro || 'falha ao buscar ' + rota);
    return j.chart ? deYahoo(j) : j;
  }
  // O Worker repassa o Yahoo sem processar (limite de CPU): a conversão para candles é feita aqui
  function deYahoo(j) {
    const res = j.chart && j.chart.result && j.chart.result[0];
    if (!res || !res.timestamp) throw new Error((j.chart && j.chart.error && j.chart.error.description) || 'Ativo não encontrado no Yahoo Finance');
    const q = res.indicators.quote[0], out = { t: [], o: [], h: [], l: [], c: [], v: [] };
    res.timestamp.forEach((t, i) => {
      const c = q.close[i], ant = out.c[out.c.length - 1];
      if (!(c > 0)) return; // pula dias sem negociação
      if (!(q.open[i] > 0 && q.high[i] > 0 && q.low[i] > 0)) {
        // Depois do pregão, o Yahoo às vezes entrega o dia só com o fechamento: a vela vai do fechamento anterior ao atual
        if (i !== res.timestamp.length - 1 || !ant) return;
        out.t.push(t); out.o.push(ant); out.h.push(Math.max(ant, c)); out.l.push(Math.min(ant, c)); out.c.push(c); out.v.push(q.volume[i] || 0);
        return;
      }
      out.t.push(t); out.o.push(q.open[i]); out.h.push(q.high[i]); out.l.push(q.low[i]); out.c.push(c); out.v.push(q.volume[i] || 0);
    });
    const dividendos = res.events && res.events.dividends ? Object.values(res.events.dividends).map(d => ({ t: d.date, valor: d.amount })) : [];
    const m = res.meta;
    return {
      fonte: 'Yahoo Finance',
      meta: { simbolo: m.symbol, nome: m.longName || m.shortName || m.symbol, moeda: m.currency, bolsa: m.exchangeName, bolsaNome: m.fullExchangeName,
        preco: m.regularMarketPrice, fechamentoAnterior: m.chartPreviousClose, atualizadoEm: m.regularMarketTime },
      candles: out, dividendos,
    };
  }
  // Dados macro: arquivo gerado todo dia pelo GitHub Actions (macro/coletar.py), servido pelo próprio site.
  let macroPromessa = null;
  function carregarMacro() {
    if (!macroPromessa) {
      macroPromessa = (window.SNAPSHOT ? Promise.resolve(window.SNAPSHOT['/macro'] || null)
        : fetch('dados/macro.json', { cache: 'no-cache' }).then(r => r.ok ? r.json() : null))
        .then(j => { estado.macro = j; return j; }).catch(() => null);
    }
    return macroPromessa;
  }
  function pilarMacro(d, mercado) {
    d.macroRes = estado.macro ? MA.avaliar(estado.macro, mercado) : null;
    return d.macroRes ? { criterios: d.macroRes.criterios } : { pendente: 'Dados macro indisponíveis agora' };
  }

  // ---------- Balanços da SEC (empresas americanas) ----------
  function guardar(chave, valor) { try { localStorage.setItem(chave, JSON.stringify(valor)); } catch (e) { /* sem espaço: segue sem cache */ } }
  async function cikDe(ticker) {
    let c = ler('secTickers', null);
    if (!c || Date.now() - c.t > 7 * 864e5 || window.SNAPSHOT) {
      const j = await api('/sec/tickers'), mapa = {};
      for (const k in j) mapa[j[k].ticker.toUpperCase()] = j[k].cik_str;
      c = { t: Date.now(), mapa };
      if (!window.SNAPSHOT) guardar('secTickers', c);
    }
    return c.mapa[ticker.toUpperCase().replace('.', '-')] || null;
  }
  async function fundamentosEUA(d, p) {
    const cik = await cikDe(d.ticker);
    if (!cik) return { erro: 'Ticker não encontrado na base da SEC (ETFs e alguns estrangeiros não têm balanço lá).' };
    const chave = 'sec:' + cik;
    let c = ler(chave, null);
    if (!c || Date.now() - c.t > 12 * 3600e3 || window.SNAPSHOT) {
      const [fatos, envios] = await Promise.all([api('/sec/fatos?cik=' + cik), api('/sec/envios?cik=' + cik).catch(() => null)]);
      c = { t: Date.now(), slim: F.extrair(fatos), docs: F.documentos(envios) };
      if (!window.SNAPSHOT) guardar(chave, c);
    }
    const umAno = Date.now() / 1000 - 365 * 86400;
    const div12m = (p.dividendos || []).filter(x => x.t >= umAno).reduce((a, x) => a + x.valor, 0);
    const r = F.calcular(c.slim, p.meta.moeda === 'USD' ? p.meta.preco : null, div12m, c.docs && c.docs.sic);
    r.docs = c.docs; r.cik = cik; r.slim = c.slim;
    return r;
  }

  // ---------- Balanços da CVM (ações da B3) ----------
  // Arquivos gerados pelo robô do GitHub (macro/coletar_cvm.py) e servidos pelo próprio site.
  const dadosSite = rota => window.SNAPSHOT ? api(rota) : fetch('dados' + rota + '.json', { cache: 'no-cache' }).then(r => { if (!r.ok) throw new Error('arquivo ' + rota + ' ausente'); return r.json(); });
  let mapaCvm = null;
  function proximoPrazoCvm(ref) {
    // ITR: até 45 dias após o fim do trimestre; DFP (fim do ano): até 31 de março
    const d = new Date(ref + 'T12:00:00Z'), m = d.getUTCMonth() + 1, a = d.getUTCFullYear();
    if (m === 9) return `${a + 1}-03-31`;
    const fim = m === 12 ? new Date(Date.UTC(a + 1, 2, 31)) : new Date(Date.UTC(a, m + 3, 0));
    return new Date(fim.getTime() + 45 * 864e5).toISOString().slice(0, 10);
  }
  async function fundamentosB3(d, p) {
    mapaCvm = mapaCvm || await dadosSite('/cvm/tickers');
    const cd = mapaCvm.tickers[d.ticker];
    if (!cd) return { erro: 'Ticker sem balanço na CVM (ETFs, BDRs e fundos não entram).' };
    const slim = await dadosSite('/cvm/' + cd);
    const n = (mapaCvm.units || {})[d.ticker] || 1;
    const umAno = Date.now() / 1000 - 365 * 86400;
    const div12m = (p.dividendos || []).filter(x => x.t >= umAno).reduce((a, x) => a + x.valor, 0) / n;
    const r = F.calcular(slim, p.meta.moeda === 'BRL' ? p.meta.preco / n : null, div12m, slim.financeira ? 6000 : null);
    const doc = slim.documento;
    r.docs = doc ? { balanco: { form: doc.tipo, data: doc.entregue, periodo: doc.referencia, link: doc.link }, proximoEstimado: proximoPrazoCvm(doc.referencia) } : null;
    r.fonte = 'CVM'; r.moeda = 'R$'; r.slim = slim;
    r.nota = [slim.demonstracao === 'individual' ? 'demonstração individual' : '', n > 1 ? `unit = ${n} ações` : '', `valor de mercado estimado com o preço de ${d.ticker} para todas as classes de ação`].filter(Boolean).join(' · ');
    return r;
  }

  // Índice de referência para medir a reação ao resultado
  async function indice(sym) {
    if (!estado.indices[sym]) estado.indices[sym] = api(`/precos?simbolo=${encodeURIComponent(sym)}&intervalo=1d&anos=6`).then(j => j.candles).catch(() => null);
    return estado.indices[sym];
  }

  const BASE_TF = { acao: { '15m': '15m', '1h': '60m', '4h': '60m', '1D': '1d', '1S': '1d', '1M': '1d' }, cripto: { '15m': '15m', '1h': '1h', '4h': '1h', '1D': '1d', '1S': '1d', '1M': '1d' } };
  async function serieBase(d, iv) {
    if (d.series[iv]) return d.series[iv];
    const r = d.tipo === 'acao'
      ? await api(`/precos?simbolo=${encodeURIComponent(d.simbolo)}&intervalo=${iv}`)
      : await api(`/cripto/candles?par=${d.par}&intervalo=${iv}`);
    d.series[iv] = r.candles;
    return r.candles;
  }
  async function serieDoPeriodo(d, tf) {
    const bruto = await serieBase(d, BASE_TF[d.tipo][tf]);
    if (tf === '4h') return G.agrupar(bruto, d.tipo === 'cripto' ? G.quatroHorasCripto : d.mercado === 'b3' ? G.quatroHorasAcao : G.quatroHorasEUA);
    if (tf === '1S') return G.agrupar(bruto, G.semana);
    if (tf === '1M') return G.agrupar(bruto, G.mes);
    return bruto;
  }

  async function analisarAcao(ticker, opcoes = {}) {
    ticker = ticker.toUpperCase().replace(/\.SA$/, '').trim();
    const b3 = /^[A-Z]{4}\d{1,2}F?$/.test(ticker);
    const d = { tipo: 'acao', mercado: b3 ? 'b3' : 'eua', ticker, simbolo: b3 ? ticker + '.SA' : ticker, series: {} };
    const p = await api(`/precos?simbolo=${encodeURIComponent(d.simbolo)}&intervalo=1d`);
    d.series['1d'] = p.candles;
    const bolsaTv = { NMS: 'NASDAQ', NGM: 'NASDAQ', NCM: 'NASDAQ', NYQ: 'NYSE', ASE: 'AMEX', PCX: 'AMEX' }[p.meta.bolsa] || 'NASDAQ';
    Object.assign(d, {
      nome: p.meta.nome, moeda: b3 ? 'R$' : 'US$', preco: p.meta.preco, fonte: p.fonte, atualizado: p.meta.atualizadoEm,
      variacao: p.meta.preco / p.candles.c[p.candles.c.length - 2] - 1,
      subtitulo: b3 ? 'B3' : (p.meta.bolsaNome || 'EUA'), tv: (b3 ? 'BMFBOVESPA:' : bolsaTv + ':') + ticker,
    });
    [d.noticias] = await Promise.all([opcoes.leve ? null : api(`/noticias?q=${encodeURIComponent(b3 ? ticker : ticker + ' stock')}&lang=${b3 ? 'pt' : 'en'}`).catch(() => null), carregarMacro()]);
    const cd = d.series['1d'];
    d.fund = await (b3 ? fundamentosB3(d, p) : fundamentosEUA(d, p)).catch(e => ({ erro: `Balanços da ${b3 ? 'CVM' : 'SEC'} indisponíveis agora (${e.message}).` }));
    const fp = k => d.fund && d.fund.pilares ? d.fund.pilares[k] : { pendente: (d.fund && d.fund.erro) || 'Balanços indisponíveis' };
    const docs = (d.fund && d.fund.docs) || {};
    d.release = b3 ? (docs.balanco ? { data: docs.balanco.data, link: docs.balanco.link, folga: 1 } : null)
      : (docs.resultado ? { data: docs.resultado.data, link: docs.resultado.link } : null);
    const idx = await indice(b3 ? '^BVSP' : '^GSPC');
    d.resultadosRes = R.criteriosAcao(d.fund && d.fund.slim, cd, idx, d.release, d.noticias);
    d.pilares = {
      tendencia: { criterios: M.tendencia(cd, 'acao') },
      valor: fp('valor'),
      qualidade: fp('qualidade'),
      saude: fp('saude'),
      resultados: { criterios: d.resultadosRes.criterios },
      macro: pilarMacro(d, d.mercado),
    };
    await valuationEUA(d);
    await ferramentasSetor(d, cd);
    return d;
  }
  // Ranking por valor de mercado (Yahoo): lista e, de quebra, data do próximo resultado e P/L projetado do consenso
  async function rankingDados(lista, qtd) {
    const k = lista + ':' + qtd;
    if (!estado.rankings[k]) {
      const c = ler('ranking:' + k, null);
      estado.rankings[k] = c && Date.now() - c.t < 6 * 3600e3 && !window.SNAPSHOT ? Promise.resolve(c.dados)
        : api(`/ranking?lista=${lista}&qtd=${qtd}`).then(j => { if (!window.SNAPSHOT) guardar('ranking:' + k, { t: Date.now(), dados: j }); return j; });
      estado.rankings[k].catch(() => { delete estado.rankings[k]; });
    }
    return estado.rankings[k];
  }
  // Valuation intrínseco (DCF) e consenso de mercado para ações americanas
  async function valuationEUA(d) {
    if (d.mercado !== 'eua' || !d.fund || !d.fund.metricas) return;
    const rk = await rankingDados('largest_market_cap', 250).catch(() => null);
    const item = rk && rk.itens.find(x => x.simbolo === d.ticker);
    if (item) {
      d.consenso = item;
      if (item.proximoResultado && d.fund.docs) { d.fund.docs.proximoEstimado = item.proximoResultado; d.fund.docs.proximoConfirmado = !item.resultadoEstimado; }
      if (item.plProjetado && d.pilares.valor && d.pilares.valor.criterios) {
        const pts = F.escala(item.plProjetado, [[10, 85], [15, 70], [20, 60], [30, 45], [45, 30], [70, 15]]);
        d.pilares.valor.criterios = d.pilares.valor.criterios.concat([{ nome: 'P/L projetado (consenso dos analistas)', valor: item.plProjetado.toFixed(1).replace('.', ',') + '×', pontos: Math.round(pts), peso: 0.75,
          leitura: pts >= 65 ? 'Favorável' : pts >= 40 ? 'Neutro' : 'Desfavorável', nota: 'Preço sobre o lucro esperado para os próximos 12 meses pela média dos analistas (Yahoo Finance)' }]);
      }
    }
    const dez = estado.macro && estado.macro.series && estado.macro.series.us_10y;
    d.dezAnos = dez && dez.pontos.length ? dez.pontos[dez.pontos.length - 1][1] : null;
    const setor = TEC.setorDe(d.fund.docs && d.fund.docs.sic, d.ticker);
    d.dcfCtx = { slim: d.fund.slim, semis: setor === 'semis' };
    d.val = V.calcular(d.fund.metricas, d.dezAnos, {}, d.dcfCtx);
    const c = V.criterio(d.val);
    if (c && d.pilares.valor && d.pilares.valor.criterios) d.pilares.valor.criterios = d.pilares.valor.criterios.concat([c]);
  }

  // Empresas de tecnologia dos EUA: métricas do setor somadas aos pilares, ciclo e valuation histórico
  async function ferramentasSetor(d, cd) {
    if (d.mercado !== 'eua' || !d.fund || !d.fund.metricas) return;
    const setor = TEC.setorDe(d.fund.docs && d.fund.docs.sic, d.ticker); if (!setor) return;
    const S = TEC.SETORES[setor];
    const idx = await indice(S.indice);
    const slim = d.fund.slim, tec = TEC.metricas(slim, d.fund.metricas);
    const hist = TEC.historicoValuation(slim, cd, d.preco, d.fund.metricas), cic = TEC.ciclo(idx, cd);
    const extra = TEC.criterios(tec, hist, cic, setor), lista = [];
    for (const k of ['valor', 'qualidade', 'saude', 'tendencia']) {
      const pil = d.pilares[k]; if (!pil || !pil.criterios) continue;
      extra[k].forEach(c => { c.pilar = M.NOMES[k]; lista.push(c); });
      pil.criterios = pil.criterios.concat(extra[k]);
    }
    d.tech = { setor, tec, hist, ciclo: cic, indice: idx, criteriosLista: lista, pares: ler('pares:' + setor, S.pares) };
  }
  // CoinGecko direto do navegador: a consulta sai do IP de quem usa o site, que a CoinGecko aceita, enquanto os IPs
  // compartilhados da Cloudflare costumam levar 429. Mesmo formato das rotas /cripto/busca e /cripto/info do Worker.
  const CG = 'https://api.coingecko.com/api/v3';
  async function cgDireto(caminho) {
    const r = await fetch(CG + caminho);
    if (!r.ok) throw new Error('CoinGecko respondeu ' + r.status);
    return r.json();
  }
  async function buscaCripto(q) {
    try { return await api('/cripto/busca?q=' + encodeURIComponent(q)); } catch (e) {
      const j = await cgDireto('/search?query=' + encodeURIComponent(q));
      return { fonte: 'CoinGecko', moedas: (j.coins || []).slice(0, 8).map(c => ({ id: c.id, nome: c.name, simbolo: c.symbol, rank: c.market_cap_rank })) };
    }
  }
  async function infoCripto(id) {
    try { return await api('/cripto/info?id=' + encodeURIComponent(id)); } catch (e) {
      const j = await cgDireto(`/coins/${encodeURIComponent(id)}?localization=false&tickers=true&community_data=false&developer_data=false`);
      const md = j.market_data || {}, tk = j.tickers || [];
      const exchanges = new Set(tk.filter(t => !t.is_stale).map(t => t.market && t.market.identifier));
      const vol = {};
      for (const t of tk) { const ex = t.market && t.market.identifier; if (ex && t.converted_volume && t.converted_volume.usd) vol[ex] = (vol[ex] || 0) + t.converted_volume.usd; }
      const vs = Object.values(vol), soma = vs.reduce((a, b) => a + b, 0);
      const usd = o => o && o.usd;
      return {
        fonte: 'CoinGecko', id: j.id, nome: j.name, simbolo: String(j.symbol || '').toUpperCase(), categorias: j.categories || [], lancamento: j.genesis_date || null,
        precoUsd: usd(md.current_price), variacao24h: md.price_change_percentage_24h, marketCap: usd(md.market_cap), fdv: usd(md.fully_diluted_valuation),
        volume24h: usd(md.total_volume), ofertaCirculante: md.circulating_supply, ofertaTotal: md.total_supply, ofertaMaxima: md.max_supply,
        exchanges: exchanges.size, maiorExchangePct: soma ? Math.max(...vs) / soma : null,
        paresBinance: tk.filter(t => t.market && t.market.identifier === 'binance').map(t => t.base + t.target),
      };
    }
  }
  async function analisarCripto(termo) {
    const q = termo.toLowerCase().trim();
    // Sem busca nenhuma, o próprio termo vira o símbolo (BTC, SOL…)
    const busca = await buscaCripto(q).catch(() => ({ moedas: /^[a-z0-9]{2,15}$/.test(q) ? [{ id: q, nome: q.toUpperCase(), simbolo: q }] : [] }));
    if (!busca.moedas.length) throw new Error('token não encontrado na CoinGecko');
    // Sem a CoinGecko (ela recusa parte das consultas vindas da Cloudflare sem chave), a análise segue com os
    // dados da Gate.io: preço e volume saem dos candles; valor de mercado e oferta ficam sem dado
    const m0 = busca.moedas[0];
    const info = await infoCripto(m0.id).catch(e => ({
      semCoinGecko: String(e.message || e), id: m0.id, nome: m0.nome, simbolo: String(m0.simbolo || '').toUpperCase(), categorias: [],
      precoUsd: null, variacao24h: null, marketCap: null, fdv: null, volume24h: null, ofertaCirculante: null, ofertaTotal: null, ofertaMaxima: null,
      exchanges: null, maiorExchangePct: null, paresBinance: [],
    }));
    const par = info.paresBinance.find(x => x === info.simbolo + 'USDT') || info.simbolo + 'USDT';
    if (!/^[A-Z0-9]{2,20}$/.test(par)) throw new Error('símbolo do token fora do padrão');
    const d = { tipo: 'cripto', ticker: info.simbolo, nome: info.nome, info, par, series: {}, moeda: 'US$', preco: info.precoUsd, variacao: info.variacao24h != null ? info.variacao24h / 100 : null };
    const [velas, h1] = await Promise.all([api(`/cripto/candles?par=${par}&intervalo=1d`), api(`/cripto/candles?par=${par}&intervalo=1h`).catch(() => null)]);
    if (h1) d.series['1h'] = h1.candles;
    d.series['1d'] = velas.candles; d.fonte = velas.fonte;
    if (info.semCoinGecko) {
      const c1 = h1 && h1.candles, cdd = velas.candles, n1 = c1 ? c1.c.length : 0;
      d.preco = (c1 && c1.c[n1 - 1]) || cdd.c[cdd.c.length - 1];
      // Volume só da Gate.io: fica no cabeçalho, mas não entra na nota (subestimaria a liquidez do mercado inteiro)
      if (n1 > 24) { d.variacao = c1.c[n1 - 1] / c1.c[n1 - 25] - 1; info.volumeGate = c1.v.slice(-24).reduce((a, v) => a + v, 0); }
      info.precoUsd = d.preco;
    }
    d.desbloqueios = await TOK.carregar(info.simbolo, () => dadosSite('/desbloqueios'));
    d.subtitulo = 'Cripto · ' + velas.fonte;
    d.tv = (velas.fonte === 'Binance' ? 'BINANCE:' : 'GATEIO:') + par;
    const ehBtc = par === 'BTCUSDT';
    [d.noticias, , d.dv, d.lv, d.mc, d.btc] = await Promise.all([
      api('/noticias?q=' + encodeURIComponent(info.nome + ' crypto') + '&lang=en').catch(() => null), carregarMacro(),
      api(`/cripto/derivativos?par=${par}`).catch(() => null), api(`/cripto/livro?par=${par}`).catch(() => null),
      api('/cripto/mercado').catch(() => null), ehBtc ? null : api('/cripto/candles?par=BTCUSDT&intervalo=1d').then(j => j.candles).catch(() => null),
    ]);
    const cd = d.series['1d'];
    // Análises próprias do mercado cripto
    d.cri = { simbolo: info.simbolo, dv: d.dv, lv: d.lv, mc: d.mc, critDv: CR.derivativos(d.dv), critLv: CR.livro(d.lv), critSent: CR.sentimento(d.mc) };
    d.cri.rel = ehBtc ? null : CR.comBtc(cd, d.btc);
    d.cri.critBtc = CR.criteriosBtc(d.cri.rel);
    d.cri.nv = CR.niveis(d.series['1h'], cd);
    const vwap = CR.criterioVwap(d.cri.nv);
    d.pilares = {
      intradia: { criterios: M.intradia(d.series['1h']).concat(vwap ? [vwap] : []) },
      tendencia: { criterios: M.tendencia(cd, 'cripto').concat(d.cri.critBtc) },
      derivativos: d.dv ? { criterios: d.cri.critDv } : { pendente: 'Sem contrato perpétuo deste token na Gate.io' },
      liquidez: { criterios: M.liquidezCripto(info).concat(d.cri.critLv) },
      oferta: { criterios: M.ofertaCripto(info).filter(c => c.nome !== 'Próximos desbloqueios').concat([TOK.criterio(info, d.desbloqueios)]) },
      protocolo: { pendente: 'Próxima etapa: receita e TVL (DefiLlama)' },
      atencao: { criterios: d.cri.critSent.concat(R.criteriosCripto(d.noticias)) },
      macro: pilarMacro(d, 'cripto'),
    };
    return d;
  }

  // ---------- Nota ----------
  const corBarra = n => n == null ? 'var(--suave)' : n >= 65 ? 'var(--alta)' : n >= 40 ? 'var(--ambar)' : 'var(--baixa)';
  // A nota pode vir do localStorage: só números passam (proteção contra código gravado por outro site do mesmo domínio)
  // Dias úteis (seg. a sex.) de hoje até a data ISO; negativo se já passou
  function diasUteisAte(iso) {
    const alvo = new Date(iso + 'T12:00:00'), d = new Date(); d.setHours(12, 0, 0, 0);
    if (isNaN(alvo)) return null;
    if (alvo < d) return -1;
    let n = 0; while (d < alvo) { d.setDate(d.getDate() + 1); if (d.getDay() % 6) n++; }
    return n;
  }
  function seloNota(n) { n = n == null || !Number.isFinite(+n) ? null : Math.round(+n); return `<span class="selo" style="color:${corBarra(n)}">${n == null ? '—' : n}</span>`; }
  const CURTO = { tendencia: 'Tend.', valor: 'Valor', qualidade: 'Qual.', saude: 'Saúde', resultados: 'Result.', liquidez: 'Liq.', oferta: 'Oferta', protocolo: 'Prot.', atencao: 'Sent.', macro: 'Macro', intradia: '1h', derivativos: 'Deriv.' };

  function renderNota() {
    const d = estado.dados; if (!d) return;
    const cd = d.series['1d'];
    const travasDe = perfil => d.tipo === 'acao' ? M.travasAcao(cd, d.mercado, perfil).concat((d.fund && d.fund.travas) || []) : M.travasCripto(cd, d.info).concat(TOK.trava(d.info, d.desbloqueios || []));
    const travas = travasDe(estado.perfil);
    const r = M.nota(d.tipo, d.pilares, estado.perfil, travas);
    d.resultado = r; d.travas = travas;
    estado.notas[d.tipo + ':' + d.ticker] = Object.fromEntries(PERFIS[d.tipo].map(([p]) => [p, M.nota(d.tipo, d.pilares, p, travasDe(p)).nota]));
    gravar('notas', estado.notas);
    $('notaTit').textContent = 'Nota ' + nomePerfil(d.tipo, estado.perfil).toLowerCase().replace('buy and hold', 'B&H');
    $('notaCob').textContent = ''; $('faixa').title = r.parcial ? `Os dados disponíveis cobrem ${r.pesoCoberto}% do peso deste perfil` : '';
    $('nota').textContent = r.nota == null ? '—' : r.nota;
    $('nota').style.color = corBarra(r.nota);
    $('faixa').textContent = r.nota == null ? 'Sem nota' : r.faixa + (r.parcial ? ' · parcial' : '') + (r.limitada ? ` · trava (${r.bruta})` : '');
    $('faixa').className = 'tag ' + (r.nota == null ? 't-neutro' : r.nota >= 65 ? 't-alta' : r.nota >= 40 ? 't-neutro' : 't-baixa');
    if (r.nota != null && r.nota >= 40 && r.nota < 65) $('faixa').style.color = 'var(--ambar)'; else $('faixa').style.color = '';
    const acion = travas.filter(t => t.acionada).length;
    // Aviso (não trava): resultado trimestral nos próximos 5 dias úteis
    const prox = d.tipo === 'acao' && d.fund && d.fund.docs && d.fund.docs.proximoEstimado, du = prox ? diasUteisAte(prox) : null;
    const aviso = du != null && du >= 0 && du <= 5 ? ` · <span style="color:var(--ambar);font-weight:500" title="Resultado trimestral ${d.fund.docs.proximoConfirmado ? 'confirmado' : 'estimado'} para ${new Date(prox + 'T12:00:00').toLocaleDateString('pt-BR')}: o preço pode oscilar forte">resultado ${du === 0 ? 'hoje' : du === 1 ? 'no próximo dia útil' : `em ${du} dias úteis`}${d.fund.docs.proximoConfirmado ? '' : ' (estimado)'}</span>` : '';
    $('travasResumo').innerHTML = `<span class="${acion ? 'c-baixa' : 'c-alta'}" style="font-weight:500" title="${esc(travas.map(t => t.nome + ': ' + (t.acionada ? 'acionada' : 'ok')).join(' · '))}">${acion ? `${acion} de ${travas.length} travas acionadas` : `Travas OK (${travas.length})`}</span>${aviso}`;

    // detalhes (diálogo)
    const corPts = n => n == null ? '' : n >= 65 ? 'c-alta' : n >= 40 ? '' : 'c-baixa';
    $('pilares').innerHTML = r.pilares.map(p => {
      const pil = d.pilares[p.chave];
      if (pil.pendente) return `<p class="ct" style="margin:6px 0 2px">${esc(p.nome)} · peso ${p.peso}%</p><p class="mut" style="margin:0 0 8px">${esc(pil.pendente)}</p>`;
      return `<p class="ct" style="margin:6px 0 2px">${esc(p.nome)} · peso ${p.peso}% · ${p.pontos == null ? '—' : p.pontos + ' pontos'}</p>
        <table class="t"><thead><tr><th>Critério</th><th>Valor</th><th>Leitura</th><th class="dir-t">Pontos</th></tr></thead><tbody>
        ${pil.criterios.map(c => `<tr><td>${esc(c.nome)}${c.peso !== 1 ? ' <span class="mut">(peso ' + String(c.peso).replace('.', ',') + ')</span>' : ''}</td><td class="num">${esc(c.valor)}</td><td>${esc(c.leitura)}</td><td class="dir-t num ${corPts(c.pontos)}">${c.pontos == null ? '—' : c.pontos}</td></tr>`).join('')}
        </tbody></table>`;
    }).join('');
    $('travas').innerHTML = travas.map(t => `<tr><td>${esc(t.nome)}</td><td class="mut">${esc(t.situacao)}</td><td class="dir-t ${t.acionada ? 'c-baixa' : 'c-alta'}" style="font-weight:500">${t.acionada ? 'Acionada' : 'OK'}</td></tr>`).join('');
    renderLista();
    renderMacro();
    renderFund();
    renderTec();
    renderCri();
    renderTok();
    const av = avaliacaoDe(d); estado.avaliacoes[C.chave(d.tipo, d.ticker)] = av;
    if (!window.SNAPSHOT) C.anotarNota(d.tipo, d.ticker, av.hold, av.swing);
    renderPosicao();
  }

  function renderCri() {
    const d = estado.dados, sec = $('criSec');
    sec.hidden = !(d && d.tipo === 'cripto' && d.cri);
    if (!sec.hidden) CR.render($('cri'), $('criCab'), d.cri);
  }
  function renderTok() {
    const d = estado.dados, sec = $('tokSec');
    sec.hidden = !(d && d.tipo === 'cripto');
    if (sec.hidden) return;
    $('tokCab').innerHTML = `<span class="ct">Tokenomics · ${esc(d.ticker)}</span><span class="mut">valor de mercado, diluição e desbloqueios (CoinGecko e calendário)</span>`;
    $('tok').innerHTML = TOK.cartao(d.info, d.desbloqueios || [], d.ticker);
  }
  async function recarregarDesbloqueios() {
    const d = estado.dados;
    d.desbloqueios = await TOK.carregar(d.info.simbolo, () => dadosSite('/desbloqueios'));
    d.pilares.oferta = { criterios: M.ofertaCripto(d.info).filter(c => c.nome !== 'Próximos desbloqueios').concat([TOK.criterio(d.info, d.desbloqueios)]) };
    renderNota();
  }
  async function abrirRanking() {
    $('dlgRanking').showModal();
    await carregarRanking();
  }
  async function carregarRanking() {
    const lista = $('rkLista').value, alvo = $('rkTabela');
    alvo.innerHTML = '<p class="mut">Carregando…</p>';
    try {
      const j = await rankingDados(lista, lista === 'largest_market_cap' ? 250 : 100);
      const fx = x => x == null ? '—' : (x >= 0 ? '+' : '−') + fmt(Math.abs(x), 1) + '%';
      const mc = x => x >= 1e12 ? fmt(x / 1e12, 2) + ' tri' : fmt(x / 1e9, 1) + ' bi';
      $('rkInfo').textContent = `${j.itens.length} de ${j.total} · fonte: ${j.fonte} (lista "${j.lista}"), atualizada a cada hora`;
      alvo.innerHTML = `<table class="t rk"><thead><tr><th class="dir-t">#</th><th>Ativo</th><th>Empresa</th><th class="dir-t">Valor de mercado</th><th class="dir-t">Preço</th><th class="dir-t">Dia</th><th class="dir-t">12 meses</th><th class="dir-t">P/L</th><th class="dir-t">P/L projetado</th><th class="dir-t">Próximo resultado</th></tr></thead><tbody>
        ${j.itens.map((x, i) => `<tr><td class="dir-t num mut">${i + 1}</td><td><button type="button" class="lnk" data-rk="${esc(x.simbolo)}">${esc(x.simbolo)}</button></td><td class="rk-nome">${esc(x.nome)}</td>
          <td class="dir-t num">US$ ${mc(x.valorMercado)}</td><td class="dir-t num">${fmt(x.preco)}</td><td class="dir-t num ${x.dia >= 0 ? 'c-alta' : 'c-baixa'}">${fx(x.dia)}</td>
          <td class="dir-t num ${x.ano == null ? '' : x.ano >= 0 ? 'c-alta' : 'c-baixa'}">${fx(x.ano)}</td><td class="dir-t num">${x.pl ? fmt(x.pl, 1) + '×' : '—'}</td><td class="dir-t num">${x.plProjetado ? fmt(x.plProjetado, 1) + '×' : '—'}</td>
          <td class="dir-t num">${x.proximoResultado ? new Date(x.proximoResultado + 'T12:00:00').toLocaleDateString('pt-BR') + (x.resultadoEstimado ? '*' : '') : '—'}</td></tr>`).join('')}
        </tbody></table><p class="mut" style="font-size:11px">* data estimada pela fonte. Valores de mercado em dólar; inclui empresas estrangeiras negociadas nos EUA.</p>`;
    } catch (e) { alvo.innerHTML = `<p class="c-baixa">Ranking indisponível agora (${esc(e.message)}).</p>`; }
  }

  function renderTec() {
    const d = estado.dados, sec = $('tecSec');
    sec.hidden = !(d && d.tech);
    if (sec.hidden) return;
    TEC.render($('tec'), $('tecCab'), d.tech, d.moeda);
    const pronto = estado.paresCache[d.tech.setor];
    if (pronto) $('paresTabela').innerHTML = TEC.tabelaPares(pronto, d.ticker);
  }
  async function compararPares() {
    const d = estado.dados; if (!d || !d.tech) return;
    const lista = [...new Set($('paresLista').value.toUpperCase().split(/[\s,;]+/).filter(x => /^[A-Z.\-]{1,6}$/.test(x)))].slice(0, 12);
    if (!lista.includes(d.ticker)) lista.unshift(d.ticker);
    d.tech.pares = lista; gravar('pares:' + d.tech.setor, lista);
    const linhas = [], alvo = $('paresTabela'), botao = $('paresCarregar');
    botao.disabled = true;
    for (const t of lista) {
      alvo.innerHTML = TEC.tabelaPares(linhas, d.ticker) + `<p class="mut" style="font-size:11.5px;margin:4px 0">Carregando ${t}…</p>`;
      try { linhas.push(t === d.ticker ? linhaPar(d) : linhaPar(await analisarAcao(t, { leve: true }))); }
      catch (e) { linhas.push({ ticker: t, erro: 'não foi possível carregar (' + e.message + ')' }); }
    }
    estado.paresCache[d.tech.setor] = linhas;
    alvo.innerHTML = TEC.tabelaPares(linhas, d.ticker);
    botao.disabled = false;
  }
  function linhaPar(p) {
    if (!p.fund || !p.fund.metricas) return { ticker: p.ticker, erro: (p.fund && p.fund.erro) || 'sem balanço' };
    const m = p.fund.metricas, tec = p.tech ? p.tech.tec : TEC.metricas(p.fund.slim, m), hist = p.tech ? p.tech.hist : null;
    const tr = M.travasAcao(p.series['1d'], p.mercado, 'hold').concat(p.fund.travas || []);
    return { ticker: p.ticker, crescRec: m.crescReceita, margemBruta: m.margemBruta, margemOp: m.ebit != null && m.receita > 0 ? m.ebit / m.receita : null,
      regra40: tec && tec.regra40, pl: m.pl, evRec: m.ev && m.receita > 0 ? m.ev / m.receita : null, psPct: hist ? hist.psPct : null,
      pdIntens: tec && tec.pdIntens, diluicao: tec && tec.diluicao, nota: M.nota('acao', p.pilares, 'hold', tr).nota };
  }

  function renderFund() {
    const d = estado.dados, sec = $('fundSec');
    sec.hidden = !(d && d.tipo === 'acao');
    if (sec.hidden) return;
    F.render($('fund'), $('fundCab'), d.fund, d.resultado ? d.resultado.pilares : []);
    const pr = d.resultado && d.resultado.pilares.find(x => x.chave === 'resultados');
    if (d.fund && !d.fund.erro) $('fund').insertAdjacentHTML('beforeend', R.cartao(d.resultadosRes, d.moeda, d.release, pr) + V.cartao(estado.dcf[d.ticker] || d.val, d.moeda));
  }

  function renderMacro() {
    const d = estado.dados, res = d && d.macroRes;
    if (!res) { $('macroTit').textContent = 'Ambiente macro'; $('macroNota').innerHTML = ''; $('macroInfo').textContent = 'dados indisponíveis agora'; $('macroResumo').textContent = ''; $('macro').innerHTML = ''; return; }
    const p = d.resultado && d.resultado.pilares.find(x => x.chave === 'macro');
    $('macroTit').textContent = res.titulo;
    $('macroNota').innerHTML = p && p.pontos != null ? `${seloNota(p.pontos)} <span class="mut">pontos · peso ${p.peso}% na nota ${nomePerfil(d.tipo, estado.perfil).toLowerCase().replace('buy and hold', 'B&H')}</span>` : '';
    $('macroInfo').textContent = res.atualizado ? '· coletado em ' + new Date(res.atualizado).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';
    $('macroResumo').textContent = res.resumo || '';
    MA.render($('macro'), res);
  }

  function renderCabecalho() {
    const d = estado.dados, cd = d.series['1d'], n = cd.c.length;
    $('cabTicker').textContent = d.ticker;
    $('cabNome').textContent = d.nome + ' · ' + d.subtitulo;
    const casas = d.preco < 1 ? 4 : 2;
    $('cabPreco').textContent = d.moeda + ' ' + fmt(d.preco, casas);
    $('cabVar').innerHTML = d.variacao == null ? '' : `<span class="${d.variacao >= 0 ? 'c-alta' : 'c-baixa'}">${d.variacao >= 0 ? '+' : ''}${fmt(d.variacao * 100)}%</span> <span class="mut" style="font-family:Inter">${d.tipo === 'cripto' ? '24h' : 'dia'}</span>`;
    const ult = Math.min(d.tipo === 'cripto' ? 365 : 252, n);
    const max52 = Math.max(...cd.h.slice(-ult)), min52 = Math.min(...cd.l.slice(-ult));
    const giro = d.tipo === 'acao' ? cd.c.slice(-20).reduce((a, c, i) => a + c * cd.v.slice(-20)[i], 0) / 20 : d.info.volume24h ?? d.info.volumeGate;
    const rotGiro = d.tipo === 'acao' ? 'giro 20d' : d.info.volume24h == null && d.info.volumeGate != null ? 'vol. 24h na Gate.io' : 'vol. 24h';
    $('cabStat').innerHTML = `52 sem. <span class="num">${fmt(min52, casas)} – ${fmt(max52, casas)}</span> · ${rotGiro} <span class="num">${giro == null ? '—' : d.moeda + ' ' + M.abreviar(giro)}</span>` + (d.tipo === 'cripto' ? (d.info.marketCap ? ` · cap. <span class="num">US$ ${M.abreviar(d.info.marketCap)}</span>` : ' · <span class="mut" title="A CoinGecko não respondeu: valor de mercado, oferta e tokenomics ficam sem dado nesta consulta">sem dados da CoinGecko</span>') : '');
    $('cabStat').title = 'Fonte: ' + d.fonte + (d.atualizado ? ' · ' + new Date(d.atualizado * 1000).toLocaleString('pt-BR') : '');
    $('linkTv').href = 'https://www.tradingview.com/chart/?symbol=' + encodeURIComponent(d.tv);
    document.title = d.ticker + ' · Análise de ativos';
  }

  function renderNoticias() {
    const n = estado.dados.noticias;
    $('noticiasResumo').textContent = n ? `${n.total30d} em 30 dias · ${n.ultimos7d} em 7` : 'indisponíveis';
    $('noticias').innerHTML = n ? n.itens.slice(0, 12).map(x => {
      const dt = new Date(x.data * 1000).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
      const tit = /^https:\/\//.test(x.link || '') ? `<a href="${esc(x.link)}" target="_blank" rel="noopener" title="${esc(x.titulo)}">${esc(x.titulo)}</a>` : esc(x.titulo);
      return `<li><span class="mut num">${dt}</span> ${tit} <span class="mut">· ${esc(x.fonte)}</span></li>`;
    }).join('') : '';
  }

  function renderResumo(l, periodo) {
    const r = l.resumo, c = l.consenso;
    $('resTit').textContent = 'Veredito técnico · ' + periodo;
    $('resCont').textContent = `${c.comp} compra · ${c.neu} neutro · ${c.vend} venda`;
    $('resTag').textContent = r.tag; $('resTag').className = 'tag ' + (r.sinal > 0 ? 't-alta' : r.sinal < 0 ? 't-baixa' : 't-neutro');
    $('resFrase').textContent = r.frase;
    const li = a => a.length ? a.map(x => `<li>${esc(x)}</li>`).join('') : '<li class="mut">nenhum sinal relevante</li>';
    $('resPro').innerHTML = li(r.pro); $('resContra').innerHTML = li(r.contra);
  }

  function renderLista() {
    const atual = estado.dados && (estado.dados.tipo + ':' + estado.dados.ticker);
    $('lista').innerHTML = ['acao', 'cripto'].flatMap(tipo => estado.lista[tipo].map(t => {
      const k = tipo + ':' + t, n = estado.notas[k];
      return `<button type="button" class="item" data-ir="${esc(tipo)}|${esc(t)}" aria-current="${k === atual}"><b>${esc(t)}</b>${n ? seloNota(n[estado.perfis[tipo]] ?? n[PERFIS[tipo][0][0]]) : ''}</button><button type="button" class="rem" data-rem="${esc(tipo)}|${esc(t)}" aria-label="Remover ${esc(t)} da lista">×</button>`;
    })).join('');
  }

  // ---------- Gráfico e análises do período ----------
  let grafico = null;
  function garantirGrafico() {
    if (grafico) return;
    grafico = G.criar({ principal: $('g-principal'), ifr: $('g-ifr'), macd: $('g-macd'), legenda: $('leg'), legIfr: $('legIfr'), legMacd: $('legMacd'), caixaIfr: $('caixaIfr'), caixaMacd: $('caixaMacd'), aoMedir: r => {
      $('regua').setAttribute('aria-pressed', String(r.ligada));
      const dica = ['', 'Régua: marque o início do movimento', 'Agora marque o fim', ''][r.passo];
      $('dicaRegua').textContent = r.passo === 3 ? '' : dica; $('dicaRegua').hidden = !dica;
      if (r.passo === 3) $('dicaRegua').setAttribute('aria-label', 'Variação medida: ' + r.texto.join(', '));
    } });
    grafico.aoMudarFaixa(r => P.faixa(r));
    grafico.aoMoverCursor(i => P.cursor(i));
    grafico.tema(estado.tema);
    grafico.opcoes(estado.opcoes);
  }
  let pedidoPeriodo = 0;
  async function desenharPeriodo() {
    const d = estado.dados; if (!d) return;
    garantirGrafico();
    const meu = ++pedidoPeriodo, tf = estado.tf;
    try {
      const cd = await serieDoPeriodo(d, tf);
      // Outro período ou outro ativo foi pedido enquanto este carregava: descarta
      if (meu !== pedidoPeriodo || estado.dados !== d) return;
      const ind = T.calcular(cd);
      const casas = d.preco < 1 ? 5 : 2, periodo = NOMES_TF[estado.tf];
      const intradiario = ['15m', '1h', '4h'].includes(estado.tf);
      const leituras = T.leituras(cd, ind, d.series['1d'], { moeda: d.moeda, casas, periodo, intradiario });
      P.reiniciarFaixa();
      P.atualizar({ ...cd, ind, leituras, diario: d.series['1d'], casas, periodo });
      renderResumo(leituras, periodo);
      d.leituras = leituras;
      grafico.carregar(cd, { intradiario, casas, rotulo: `${d.ticker} · ${periodo}` }, ind);
      $('resumoTexto').value = resumo();
      $('erro').textContent = '';
    } catch (e) { $('erro').textContent = 'Período indisponível: ' + e.message; }
  }

  // ---------- Resumo para o Claude ----------
  const res = m => m.titulo + ':\n' + m.cartoes.map(c => `- ${c.titulo}: ${c.valor} — ${c.leitura}${c.informativo ? ' (aviso de risco; não entra na nota)' : c.pontos == null ? ' (fora da nota)' : ' (' + c.pontos + ' pts)'}`).join('\n');
  function resumo() {
    const d = estado.dados, r = d.resultado; if (!r) return '';
    const L = d.leituras || {};
    const nomes = { ifr: 'IFR', macd: 'MACD', medias: 'Médias', bb: 'Bollinger', esto: 'Estocástico', adx: 'ADX', volume: 'Volume/OBV', retornos: 'Retornos', niveis: 'Níveis' };
    return [
      `Ativo: ${d.ticker} (${d.nome}) — ${d.moeda} ${fmt(d.preco)}`,
      `Perfil: ${nomePerfil(d.tipo, estado.perfil).toLowerCase()} · Nota: ${r.nota == null ? 'sem nota' : r.nota + ' (' + r.faixa + ')'}${r.parcial ? ' — parcial, ' + r.pesoCoberto + '% do peso' : ''}`,
      ...r.pilares.map(p => `- ${p.nome}: ${p.pontos == null ? 'sem nota' : p.pontos} (peso ${p.peso}%)` + (['valor', 'qualidade', 'saude', 'resultados', 'atencao'].includes(p.chave) && p.criterios.length ? '\n' + p.criterios.map(c => `    · ${c.nome}: ${c.valor}${c.pontos == null ? '' : ' (' + c.pontos + ' pts)'}`).join('\n') : '')),
      d.fund && d.fund.metricas ? `Balanço (${d.fund.fonte || 'SEC'}) até ${d.fund.metricas.fim}: receita 12m ${d.moeda} ${F.bi(d.fund.metricas.receita)}, lucro 12m ${d.moeda} ${F.bi(d.fund.metricas.lucro)}, valor de mercado ${d.moeda} ${F.bi(d.fund.metricas.valorMercado)}` : '',
      d.fund && d.fund.docs && d.fund.docs.resultado ? `Último resultado (8-K): ${d.fund.docs.resultado.data} — ${d.fund.docs.resultado.link}` : '',
      d.fund && d.fund.docs && d.fund.docs.balanco ? `Último balanço (${d.fund.docs.balanco.form}, entregue em ${d.fund.docs.balanco.data}): ${d.fund.docs.balanco.link}` : '',
      carteiraLinha(d),
      'Travas: ' + d.travas.map(t => `${t.nome}: ${t.acionada ? 'ACIONADA' : 'ok'} (${t.situacao})`).join('; '),
      `Leituras técnicas (${NOMES_TF[estado.tf]}):`,
      ...Object.keys(nomes).filter(k => L[k]).map(k => `- ${nomes[k]} [${L[k].tag}]: ${L[k].texto}`),
      L.consenso ? `- Consenso: ${L.consenso.comp} compra, ${L.consenso.neu} neutro, ${L.consenso.vend} venda` : '',
      L.resumo ? `- Resumo técnico: ${L.resumo.tag}. ${L.resumo.frase}` : '',
      d.tech ? `Setor: ${TEC.SETORES[d.tech.setor].nome}. ` + (d.tech.ciclo ? `${TEC.SETORES[d.tech.setor].nomeIndice} ${d.tech.ciclo.acima ? 'acima' : 'abaixo'} da MM200, ${(d.tech.ciclo.r6 * 100).toFixed(0)}% em 6 meses. ` : '') + 'Métricas do setor:\n' + d.tech.criteriosLista.map(c => `- ${c.nome}: ${c.valor}${c.pontos == null ? '' : ' (' + c.pontos + ' pts)'}`).join('\n') : '',
      d.tech && estado.paresCache[d.tech.setor] ? 'Pares (crescimento da receita 12m, margem op., P/L, nota B&H): ' + estado.paresCache[d.tech.setor].filter(l => !l.erro).map(l => `${l.ticker} ${l.crescRec == null ? '—' : (l.crescRec * 100).toFixed(0) + '%'}, ${l.margemOp == null ? '—' : (l.margemOp * 100).toFixed(0) + '%'}, ${l.pl ? l.pl.toFixed(1) + '×' : '—'}, ${l.nota ?? '—'}`).join('; ') : '',
      d.macroRes ? res(d.macroRes) + (d.macroRes.resumo ? '\nLeitura macro: ' + d.macroRes.resumo : '') : '',
      d.noticias ? 'Notícias recentes:\n' + d.noticias.itens.slice(0, 8).map(x => `- ${x.titulo} (${x.fonte})`).join('\n') : '',
      '', 'Pedido: analise este ativo em quatro etapas, sem refazer as contas acima.',
      '1. Tese otimista: os melhores argumentos para comprar, com base nos dados, no último resultado e nas notícias.',
      '2. Tese pessimista: os melhores argumentos contra, com o mesmo rigor.',
      '3. Revisão de riscos: o que a nota e os indicadores não captam (concorrência, regulação, concentração de clientes, avaliação, ambiente macro).',
      '4. Conclusão: qual tese os dados sustentam melhor e o que acompanhar até o próximo resultado.',
    ].filter(Boolean).join('\n');
  }

  // ---------- Carteira ----------
  const EXEMPLO = window.SNAPSHOT ? { limitePeso: 25, exemplo: true, posicoes: [
    { id: 'acao:NVDA:hold', tipo: 'acao', ticker: 'NVDA', perfil: 'hold', ops: [{ data: '2025-03-10', qtd: 40, preco: 118 }] },
    { id: 'acao:AMD:hold', tipo: 'acao', ticker: 'AMD', perfil: 'hold', ops: [{ data: '2026-06-02', qtd: 4, preco: 455 }] },
    { id: 'acao:PETR4:swing', tipo: 'acao', ticker: 'PETR4', perfil: 'swing', ops: [{ data: '2026-12-15', qtd: 200, preco: 39.2 }], stop: 37.5, alvo: 44 },
    { id: 'cripto:BTC:swing', tipo: 'cripto', ticker: 'BTC', perfil: 'swing', ops: [{ data: '2026-12-10', qtd: 0.02, preco: 47800 }], stop: 43500, alvo: 54000 },
  ] } : null;
  const carteira = () => C.carregar(EXEMPLO);
  // Resumo de um ativo já analisado: o que os sinais da carteira precisam
  function avaliacaoDe(d) {
    const cd = d.series['1d'];
    const tr = perfil => d.tipo === 'acao' ? M.travasAcao(cd, d.mercado, perfil).concat((d.fund && d.fund.travas) || []) : M.travasCripto(cd, d.info).concat(TOK.trava(d.info, d.desbloqueios || []));
    const tH = tr('hold'), tS = tr('swing');
    const leitura = (c, intra) => { try { return T.leituras(c, T.calcular(c), cd, { moeda: d.moeda, casas: 2, periodo: intra ? '1 hora' : 'diário', intradiario: intra }).resumo.tag; } catch (e) { return ''; } };
    const notas = Object.fromEntries(PERFIS[d.tipo].map(([p]) => [p, M.nota(d.tipo, d.pilares, p, tr(p)).nota]));
    const nh = d.tipo === 'acao' ? M.nota(d.tipo, d.pilares, 'hold', tH) : null;
    return {
      tipo: d.tipo, ticker: d.ticker, preco: d.preco, moeda: d.moeda, notas,
      hold: notas.hold ?? null, swing: notas.swing ?? null, day: notas.day ?? null, cobertura: nh ? nh.pesoCoberto : null,
      travasHold: tH, travasSwing: tS, tecnico: leitura(cd, false), tecnicoIntra: d.series['1h'] ? leitura(d.series['1h'], true) : '',
      max3m: Math.max(...cd.h.slice(-63)), quando: Date.now(),
    };
  }
  async function avaliar(tipo, ticker) {
    const d = tipo === 'acao' ? await analisarAcao(ticker) : await analisarCripto(ticker);
    const av = avaliacaoDe(d); estado.avaliacoes[C.chave(tipo, ticker)] = av;
    if (!window.SNAPSHOT) C.anotarNota(tipo, ticker, av.hold, av.swing);
    return av;
  }
  function cambio() { const s = estado.macro && estado.macro.series && estado.macro.series.br_usd; return s && s.pontos.length ? s.pontos[s.pontos.length - 1][1] : null; }
  // Linhas da carteira com valor em reais, peso e sinal
  function linhasCarteira() {
    const c = carteira(), usd = cambio();
    const ls = c.posicoes.map(pos => {
      const r = C.resumo(pos), av = estado.avaliacoes[C.chave(pos.tipo, pos.ticker)];
      const moeda = av ? av.moeda : (pos.tipo === 'cripto' || !/^[A-Z]{4}\d{1,2}F?$/.test(pos.ticker) ? 'US$' : 'R$');
      const preco = av ? av.preco : null, fator = moeda === 'R$' ? 1 : usd;
      const valor = preco != null && fator ? r.qtd * preco * fator : (fator ? r.custo * fator : null);
      return { pos, r, av, moeda, preco, valor, resultado: preco != null && r.pm ? preco / r.pm - 1 : null };
    });
    // Sem o câmbio, posições em dólar ficam sem valor: os pesos sairiam errados, então não são calculados
    const semValor = ls.some(l => l.valor == null);
    const total = ls.reduce((a, l) => a + (l.valor || 0), 0);
    for (const l of ls) { l.peso = semValor ? null : total && l.valor ? l.valor / total : 0; l.s = C.sinal(l.pos, l.av, { peso: l.peso, limite: c.limitePeso }); }
    return { c, ls, total, usd };
  }
  function carteiraLinha(d) {
    const l = linhasCarteira().ls.filter(x => x.pos.tipo === d.tipo && x.pos.ticker === d.ticker);
    return l.map(x => `Minha posição (${nomePerfil(x.pos.tipo, x.pos.perfil).toLowerCase()}): ${fmtQtd(x.r.qtd)} a preço médio ${x.moeda} ${fmt(x.r.pm)}; sinal: ${x.s.sinal} — ${x.s.motivo}`).join('\n');
  }
  const fmtQtd = q => q.toLocaleString('pt-BR', { maximumFractionDigits: q < 1 ? 6 : 2 });
  function renderPosicao() {
    const d = estado.dados, el = $('resPos'); if (!d) { el.innerHTML = ''; return; }
    const ls = linhasCarteira().ls.filter(x => x.pos.tipo === d.tipo && x.pos.ticker === d.ticker);
    el.innerHTML = ls.map(x => `<span class="ct">Sua posição${ls.length > 1 ? ' (' + nomePerfil(x.pos.tipo, x.pos.perfil) + ')' : ''}</span>
      <span class="num">${fmtQtd(x.r.qtd)} · PM ${x.moeda} ${fmt(x.r.pm)}</span>
      <span class="num ${x.resultado >= 0 ? 'c-alta' : 'c-baixa'}">${x.resultado == null ? '' : (x.resultado >= 0 ? '+' : '') + fmt(x.resultado * 100, 1) + '%'}</span>
      <span class="tag ${x.s.classe}">${esc(x.s.sinal)}</span><span class="mot">${esc(x.s.motivo)}</span>`).join('')
      + `<button type="button" class="lnk" id="regAtual">${ls.length ? 'Registrar operação' : '+ Registrar compra deste ativo'}</button>`;
    $('regAtual').addEventListener('click', () => abrirCarteira(true));
  }
  function renderCarteira() {
    const { c, ls, total, usd } = linhasCarteira();
    $('cartLimite').value = c.limitePeso;
    $('cartTotal').textContent = ls.length ? `· R$ ${fmt(total, 0)}${usd ? ` (dólar a R$ ${fmt(usd, 2)})` : ''}` : '';
    $('cartStatus').textContent = c.exemplo ? 'Carteira de exemplo, só nesta prévia.' : ls.length ? '' : 'Nenhuma posição registrada ainda.';
    $('cartLinhas').innerHTML = ls.map(x => `<tr>
      <td><button type="button" class="lnk" data-ir-cart="${esc(x.pos.tipo)}|${esc(x.pos.ticker)}">${esc(x.pos.ticker)}</button></td>
      <td>${esc(nomePerfil(x.pos.tipo, x.pos.perfil).replace('Buy and hold', 'B&H'))}</td>
      <td class="dir-t num">${fmtQtd(x.r.qtd)}</td>
      <td class="dir-t num">${x.moeda} ${fmt(x.r.pm)}</td>
      <td class="dir-t num">${x.preco == null ? '—' : x.moeda + ' ' + fmt(x.preco)}</td>
      <td class="dir-t num ${x.resultado == null ? '' : x.resultado >= 0 ? 'c-alta' : 'c-baixa'}">${x.resultado == null ? '—' : (x.resultado >= 0 ? '+' : '') + fmt(x.resultado * 100, 1) + '%'}</td>
      <td class="dir-t num">${x.peso ? fmt(x.peso * 100, 0) + '%' : '—'}</td>
      <td class="dir-t num">${esc(String(x.av ? (x.av.notas || {})[x.pos.perfil] ?? '—' : '—'))}</td>
      <td><span class="tag ${x.s.classe}" style="margin-left:0">${esc(x.s.sinal)}</span><span class="mot">${esc(x.s.motivo)}</span></td>
      <td><button type="button" class="lnk-rm" data-rm="${esc(x.pos.id)}">remover</button></td></tr>`).join('');
  }
  function abrirCarteira(doAtivo) {
    const fm = $('cartForm'), d = estado.dados;
    if (doAtivo && d) {
      fm.tipo.value = d.tipo; perfisDoForm(); fm.ticker.value = d.ticker; fm.perfil.value = estado.perfil; fm.preco.value = +d.preco.toFixed(d.preco < 1 ? 6 : 2);
    }
    if (!fm.data.value) fm.data.value = new Date().toISOString().slice(0, 10);
    fm.classList.toggle('swing', fm.perfil.value !== 'hold');
    renderCarteira(); $('dlgCarteira').showModal();
    if (doAtivo) fm.qtd.focus();
    if (carteira().posicoes.some(p => !estado.avaliacoes[C.chave(p.tipo, p.ticker)])) atualizarSinais();
  }
  async function atualizarSinais() {
    const c = carteira(), vistos = new Set();
    await carregarMacro();
    for (const pos of c.posicoes) {
      const k = C.chave(pos.tipo, pos.ticker); if (vistos.has(k)) continue; vistos.add(k);
      $('cartStatus').textContent = `Avaliando ${pos.ticker}…`;
      try { await avaliar(pos.tipo, pos.ticker); } catch (e) { $('cartStatus').textContent = `${pos.ticker}: ${e.message}`; await new Promise(r => setTimeout(r, 800)); }
      renderCarteira();
    }
    $('cartStatus').textContent = c.exemplo ? 'Carteira de exemplo, só nesta prévia.' : 'Sinais atualizados agora.';
    renderPosicao();
  }

  // ---------- Fluxo principal ----------
  let pedidoAtivo = 0;
  async function carregar(mercado, termo) {
    if (mercado) definirMercado(mercado);
    const meu = ++pedidoAtivo;
    termo = (termo || $('ativo').value).trim();
    if (!termo) { $('erro').textContent = 'Digite um ativo.'; return; }
    $('ativo').value = termo.toUpperCase();
    $('erro').textContent = ''; $('status').textContent = 'Buscando ' + termo.toUpperCase() + '…';
    try {
      const dados = estado.mercado === 'acao' ? await analisarAcao(termo) : await analisarCripto(termo);
      // Clique em outro ativo enquanto este carregava: a resposta antiga é descartada
      if (meu !== pedidoAtivo) return;
      estado.dados = dados;
      estado.ultimos[estado.dados.tipo] = estado.dados.ticker; gravar('ultimos', estado.ultimos);
      const tfm = estado.tfs[estado.dados.tipo] || (estado.dados.tipo === 'cripto' ? '4h' : '1D');
      if (estado.tf !== tfm) { estado.tf = tfm; marcar('[data-tf]', x => x.dataset.tf === estado.tf); }
      $('status').textContent = '';
      botoesPerfil(); renderCabecalho(); renderNota(); renderNoticias();
      await desenharPeriodo();
    } catch (e) {
      if (meu !== pedidoAtivo) return;
      $('status').textContent = ''; $('erro').textContent = 'Não foi possível analisar: ' + e.message;
    }
  }
  function marcar(sel, ativo) { document.querySelectorAll(sel).forEach(b => b.setAttribute('aria-pressed', String(ativo(b)))); }
  function definirMercado(m) {
    estado.mercado = m; marcar('[data-mercado]', b => b.dataset.mercado === m);
    $('ativo').placeholder = m === 'acao' ? 'NVDA, MU, AMD…' : 'BTC, ETH, SOL…';
    if (!estado.dados || estado.dados.tipo === m) botoesPerfil();
  }
  function aplicarTema() {
    document.documentElement.dataset.tema = estado.tema;
    $('tema').textContent = estado.tema === 'escuro' ? 'Tema claro' : 'Tema escuro';
    if (grafico) grafico.tema(estado.tema);
  }

  // Trocar de mercado abre o último ativo analisado naquele mercado
  document.querySelectorAll('[data-mercado]').forEach(b => b.addEventListener('click', () => {
    const m = b.dataset.mercado; definirMercado(m);
    if (!estado.dados || estado.dados.tipo !== m) carregar(m, estado.ultimos[m] || (m === 'acao' ? 'NVDA' : 'BTC'));
  }));
  document.querySelectorAll('[data-perfil]').forEach(b => b.addEventListener('click', () => {
    estado.perfil = b.dataset.perfil; gravar('perfis', estado.perfis);
    marcar('[data-perfil]', x => x.dataset.perfil === estado.perfil);
    if (estado.perfil === 'day' && !['15m', '1h'].includes(estado.tf)) { estado.tf = '1h'; gravar('tf', estado.tf); estado.tfs.cripto = '1h'; gravar('tfs', estado.tfs); marcar('[data-tf]', x => x.dataset.tf === estado.tf); desenharPeriodo(); } renderNota(); $('resumoTexto').value = estado.dados ? resumo() : '';
  }));
  document.querySelectorAll('[data-tf]').forEach(b => b.addEventListener('click', () => {
    estado.tf = b.dataset.tf; gravar('tf', estado.tf);
    if (estado.dados) { estado.tfs[estado.dados.tipo] = estado.tf; gravar('tfs', estado.tfs); }
    marcar('[data-tf]', x => x.dataset.tf === estado.tf); desenharPeriodo();
  }));
  document.querySelectorAll('[data-op]').forEach(b => b.addEventListener('click', () => {
    estado.opcoes[b.dataset.op] = !estado.opcoes[b.dataset.op]; gravar('opcoes3', estado.opcoes);
    marcar('[data-op]', x => !!estado.opcoes[x.dataset.op]); if (grafico) grafico.opcoes(estado.opcoes);
  }));
  $('tema').addEventListener('click', () => { estado.tema = estado.tema === 'escuro' ? 'claro' : 'escuro'; gravar('tema', estado.tema); aplicarTema(); });
  $('ajustar').addEventListener('click', () => grafico && grafico.ajustar());
  $('regua').addEventListener('click', () => grafico && grafico.regua.ligar(!grafico.regua.ligada()));
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && grafico && grafico.regua.ligada() && !document.querySelector('dialog[open]')) grafico.regua.ligar(false); });
  $('form').addEventListener('submit', e => { e.preventDefault(); carregar(); });
  $('lista').addEventListener('click', e => {
    const ir = e.target.closest('[data-ir]'), rem = e.target.closest('[data-rem]');
    if (ir) { const [tipo, t] = ir.dataset.ir.split('|'); carregar(tipo, t); }
    if (rem) { const [tipo, t] = rem.dataset.rem.split('|'); estado.lista[tipo] = estado.lista[tipo].filter(x => x !== t); gravar('lista', estado.lista); renderLista(); }
  });
  $('adicionar').addEventListener('click', () => {
    const d = estado.dados; if (!d) return;
    if (!estado.lista[d.tipo].includes(d.ticker)) { estado.lista[d.tipo].push(d.ticker); gravar('lista', estado.lista); renderLista(); }
  });
  const abas = aba => {
    document.querySelectorAll('[data-aba]').forEach(x => x.setAttribute('aria-selected', String(x.dataset.aba === aba)));
    document.querySelectorAll('[data-painel]').forEach(p => { p.hidden = p.dataset.painel !== aba; });
  };
  document.querySelectorAll('[data-aba]').forEach(b => b.addEventListener('click', () => abas(b.dataset.aba)));
  document.querySelectorAll('[data-abrir]').forEach(b => b.addEventListener('click', () => { if (!estado.dados) return; abas(b.dataset.abrir); $('detalhes').showModal(); }));
  $('fechar').addEventListener('click', () => $('detalhes').close());
  $('copiar').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText($('resumoTexto').value); $('copiar').textContent = 'Resumo copiado'; }
    catch (e) { $('resumoTexto').select(); $('copiar').textContent = 'Selecionado: use Ctrl+C'; }
    setTimeout(() => { $('copiar').textContent = 'Copiar resumo'; }, 2500);
  });

  $('abrirCarteira').addEventListener('click', () => abrirCarteira(false));
  $('cartFechar').addEventListener('click', () => $('dlgCarteira').close());
  $('cartAtualizar').addEventListener('click', atualizarSinais);
  $('cartLimite').addEventListener('change', e => { const c = carteira(); c.limitePeso = Math.max(5, Math.min(100, +e.target.value || 25)); C.salvar(c); renderCarteira(); renderPosicao(); });
  $('cartForm').perfil.addEventListener('change', e => $('cartForm').classList.toggle('swing', e.target.value !== 'hold'));
  // Perfis do formulário conforme o mercado: ações em swing longo ou buy and hold; cripto em swing curto ou day trade
  function perfisDoForm() {
    const fm = $('cartForm'), t = fm.tipo.value, atual = fm.perfil.value;
    fm.perfil.innerHTML = PERFIS[t].map(([v, n]) => `<option value="${v}">${n}</option>`).join('');
    fm.perfil.value = PERFIS[t].some(x => x[0] === atual) ? atual : PERFIS[t][0][0];
    fm.classList.toggle('swing', fm.perfil.value !== 'hold');
  }
  $('cartForm').tipo.addEventListener('change', perfisDoForm);
  perfisDoForm();
  $('cartForm').addEventListener('submit', e => {
    e.preventDefault();
    const fm = e.target, n = x => x === '' ? null : +x;
    const qtd = n(fm.qtd.value), preco = n(fm.preco.value);
    if (!(qtd > 0) || !(preco > 0)) { $('cartStatus').textContent = 'Informe quantidade e preço maiores que zero.'; return; }
    C.registrar(carteira(), { tipo: fm.tipo.value, ticker: fm.ticker.value.trim().toUpperCase().replace(/\.SA$/, ''), perfil: fm.perfil.value, data: fm.data.value,
      qtd: fm.op.value === 'venda' ? -qtd : qtd, preco, stop: n(fm.stop.value), alvo: n(fm.alvo.value) });
    fm.qtd.value = ''; fm.stop.value = ''; fm.alvo.value = '';
    $('cartStatus').textContent = 'Operação registrada.';
    renderCarteira(); renderPosicao();
  });
  $('cartLinhas').addEventListener('click', e => {
    const rm = e.target.closest('[data-rm]'), ir = e.target.closest('[data-ir-cart]');
    if (rm) {
      if (!rm.classList.contains('conf')) { rm.classList.add('conf'); rm.textContent = 'confirmar?'; setTimeout(() => { rm.classList.remove('conf'); rm.textContent = 'remover'; }, 3000); return; }
      C.remover(carteira(), rm.dataset.rm); renderCarteira(); renderPosicao();
    }
    if (ir) { const [tipo, t] = ir.dataset.irCart.split('|'); $('dlgCarteira').close(); carregar(tipo, t); }
  });

  $('tec').addEventListener('click', e => {
    if (e.target.closest('#paresCarregar')) compararPares();
    const par = e.target.closest('[data-par]');
    if (par && par.dataset.par !== (estado.dados && estado.dados.ticker)) carregar('acao', par.dataset.par);
  });

  $('fund').addEventListener('change', e => {
    const inp = e.target.closest('[data-dcf]'); const d = estado.dados; if (!inp || !d || !d.val) return;
    const aj = {}; document.querySelectorAll('[data-dcf]').forEach(x => { const v = parseFloat(String(x.value).replace(',', '.')); if (isFinite(v)) aj[x.dataset.dcf] = v / 100; });
    if (aj.r != null && aj.gT != null && aj.r <= aj.gT + 0.005) aj.r = aj.gT + 0.01;
    estado.dcf[d.ticker] = V.calcular(d.fund.metricas, d.dezAnos, aj, d.dcfCtx);
    const velho = $('cartaoDcf'); if (velho) velho.outerHTML = V.cartao(estado.dcf[d.ticker], d.moeda);
  });
  $('tok').addEventListener('submit', e => {
    if (e.target.id !== 'desbForm') return;
    e.preventDefault();
    const fm = e.target, d = estado.dados, n = x => x === '' ? null : +x;
    if (!fm.data.value || (n(fm.pct.value) == null && n(fm.qtd.value) == null)) return;
    TOK.adicionar(d.info.simbolo, { data: fm.data.value, pct: n(fm.pct.value), qtd: n(fm.qtd.value), descricao: fm.descricao.value.trim() });
    recarregarDesbloqueios();
  });
  $('tok').addEventListener('click', e => {
    const rm = e.target.closest('[data-desb-rm]'); if (!rm) return;
    TOK.remover(estado.dados.info.simbolo, +rm.dataset.desbRm); recarregarDesbloqueios();
  });
  $('abrirRanking').addEventListener('click', abrirRanking);
  $('rkFechar').addEventListener('click', () => $('dlgRanking').close());
  $('rkLista').addEventListener('change', carregarRanking);
  $('rkTabela').addEventListener('click', e => { const b = e.target.closest('[data-rk]'); if (!b) return; $('dlgRanking').close(); carregar('acao', b.dataset.rk); });

  P.montar($('analises'));
  marcar('[data-perfil]', b => b.dataset.perfil === estado.perfil);
  marcar('[data-tf]', b => b.dataset.tf === estado.tf);
  marcar('[data-op]', b => !!estado.opcoes[b.dataset.op]);
  definirMercado('acao');
  aplicarTema();
  renderLista();
  window.App = { carregar, estado };
  if (!window.SNAPSHOT) carregar('acao', 'PETR4');
})();
