// Motor de análise: indicadores, pontuação por critério (0 a 100), pilares, travas e nota.
// Funções puras: recebem números e devolvem números. Nada aqui acessa a internet.
// A metodologia está descrita na página "Como a nota é calculada".

(function (global) {
  'use strict';

  // ---------- Indicadores ----------
  const ultimo = a => a[a.length - 1];
  const limitar = (x, a = 0, b = 100) => Math.max(a, Math.min(b, x));

  function sma(serie, n) {
    const out = new Array(serie.length).fill(null);
    let soma = 0;
    for (let i = 0; i < serie.length; i++) {
      soma += serie[i];
      if (i >= n) soma -= serie[i - n];
      if (i >= n - 1) out[i] = soma / n;
    }
    return out;
  }
  function ema(serie, n) {
    const out = new Array(serie.length).fill(null);
    const k = 2 / (n + 1);
    let e = null;
    for (let i = 0; i < serie.length; i++) {
      if (i < n - 1) continue;
      if (e === null) { e = serie.slice(0, n).reduce((a, b) => a + b, 0) / n; }
      else e = serie[i] * k + e * (1 - k);
      out[i] = e;
    }
    return out;
  }
  // IFR de Wilder (14)
  function ifr(c, n = 14) {
    const out = new Array(c.length).fill(null);
    let g = 0, p = 0;
    for (let i = 1; i < c.length; i++) {
      const d = c[i] - c[i - 1];
      const ga = Math.max(d, 0), pe = Math.max(-d, 0);
      if (i <= n) { g += ga; p += pe; if (i === n) { g /= n; p /= n; out[i] = 100 - 100 / (1 + g / (p || 1e-12)); } }
      else { g = (g * (n - 1) + ga) / n; p = (p * (n - 1) + pe) / n; out[i] = 100 - 100 / (1 + g / (p || 1e-12)); }
    }
    return out;
  }
  function macd(c, r = 12, l = 26, s = 9) {
    const er = ema(c, r), el = ema(c, l);
    const linha = c.map((_, i) => (er[i] != null && el[i] != null ? er[i] - el[i] : null));
    const ini = linha.findIndex(x => x != null);
    if (ini < 0) { const vazio = c.map(() => null); return { linha, sinal: vazio, hist: vazio.slice() }; }
    const sinalParcial = ema(linha.slice(ini), s);
    const sinal = new Array(ini).fill(null).concat(sinalParcial);
    const hist = linha.map((x, i) => (x != null && sinal[i] != null ? x - sinal[i] : null));
    return { linha, sinal, hist };
  }
  function bollinger(c, n = 20, k = 2) {
    const m = sma(c, n);
    const i = c.length - 1;
    const janela = c.slice(-n);
    const dp = Math.sqrt(janela.reduce((a, x) => a + (x - m[i]) ** 2, 0) / n);
    return { media: m[i], sup: m[i] + k * dp, inf: m[i] - k * dp };
  }
  // Bandas de Bollinger como séries (para o gráfico)
  function bollingerSerie(c, n = 20, k = 2) {
    const m = sma(c, n);
    const sup = new Array(c.length).fill(null), inf = new Array(c.length).fill(null);
    for (let i = n - 1; i < c.length; i++) {
      let q = 0;
      for (let j = i - n + 1; j <= i; j++) q += (c[j] - m[i]) ** 2;
      const dp = Math.sqrt(q / n);
      sup[i] = m[i] + k * dp; inf[i] = m[i] - k * dp;
    }
    return { media: m, sup, inf };
  }
  function atr(h, l, c, n = 14) {
    let a = null;
    for (let i = 1; i < c.length; i++) {
      const tr = Math.max(h[i] - l[i], Math.abs(h[i] - c[i - 1]), Math.abs(l[i] - c[i - 1]));
      if (i <= n) a = (a || 0) + tr / n; else a = (a * (n - 1) + tr) / n;
    }
    return a;
  }
  const media = a => a.reduce((x, y) => x + y, 0) / a.length;

  // Média simples que ignora o início vazio da série (para séries derivadas de outros indicadores)
  function smaDe(serie, n) {
    const ini = serie.findIndex(x => x != null);
    if (ini < 0) return serie.map(() => null);
    return new Array(ini).fill(null).concat(sma(serie.slice(ini), n));
  }
  // Estocástico lento (14, 3, 3)
  function estocastico(h, l, c, n = 14, k = 3, d = 3) {
    const bruto = c.map((x, i) => {
      if (i < n - 1) return null;
      let hh = -Infinity, ll = Infinity;
      for (let j = i - n + 1; j <= i; j++) { if (h[j] > hh) hh = h[j]; if (l[j] < ll) ll = l[j]; }
      return hh === ll ? 50 : 100 * (x - ll) / (hh - ll);
    });
    const K = smaDe(bruto, k);
    return { k: K, d: smaDe(K, d) };
  }
  // ATR de Wilder como série
  function atrSerie(h, l, c, n = 14) {
    const out = new Array(c.length).fill(null);
    let a = 0;
    for (let i = 1; i < c.length; i++) {
      const tr = Math.max(h[i] - l[i], Math.abs(h[i] - c[i - 1]), Math.abs(l[i] - c[i - 1]));
      if (i < n) a += tr;
      else if (i === n) { a = (a + tr) / n; out[i] = a; }
      else { a = (a * (n - 1) + tr) / n; out[i] = a; }
    }
    return out;
  }
  // ADX e linhas direcionais (+DI, −DI) de Wilder
  function adx(h, l, c, n = 14) {
    const len = c.length, pdi = new Array(len).fill(null), mdi = new Array(len).fill(null), adxS = new Array(len).fill(null);
    let tr = 0, pdm = 0, mdm = 0, somaDx = 0, contDx = 0, a = null;
    for (let i = 1; i < len; i++) {
      const up = h[i] - h[i - 1], dn = l[i - 1] - l[i];
      const p = up > dn && up > 0 ? up : 0, m = dn > up && dn > 0 ? dn : 0;
      const t = Math.max(h[i] - l[i], Math.abs(h[i] - c[i - 1]), Math.abs(l[i] - c[i - 1]));
      if (i <= n) { tr += t; pdm += p; mdm += m; if (i < n) continue; }
      else { tr = tr - tr / n + t; pdm = pdm - pdm / n + p; mdm = mdm - mdm / n + m; }
      const P = tr ? 100 * pdm / tr : 0, Mn = tr ? 100 * mdm / tr : 0;
      pdi[i] = P; mdi[i] = Mn;
      const dx = P + Mn ? 100 * Math.abs(P - Mn) / (P + Mn) : 0;
      if (a === null) { somaDx += dx; contDx++; if (contDx === n) { a = somaDx / n; adxS[i] = a; } }
      else { a = (a * (n - 1) + dx) / n; adxS[i] = a; }
    }
    return { adx: adxS, pdi, mdi };
  }
  // On-Balance Volume
  function obv(c, v) {
    const out = [0];
    for (let i = 1; i < c.length; i++) out.push(out[i - 1] + (c[i] > c[i - 1] ? v[i] : c[i] < c[i - 1] ? -v[i] : 0));
    return out;
  }

  // ---------- Pontuação dos critérios ----------
  // Cada critério devolve { nome, valor (texto), leitura, pontos (0-100) ou null, peso }.
  function criterio(nome, valor, leitura, pontos, peso = 1) {
    return { nome, valor, leitura, pontos: pontos == null ? null : Math.round(limitar(pontos)), peso };
  }
  const pct = (x, casas = 1) => (x >= 0 ? '+' : '−') + Math.abs(x * 100).toFixed(casas).replace('.', ',') + '%';
  const num = (x, casas = 1) => x.toFixed(casas).replace('.', ',');

  // Tendência e momento. tipo = 'acao' ou 'cripto'.
  function tendencia(cd, tipo) {
    const c = cd.c, n = c.length;
    const crit = [];
    const preco = ultimo(c);
    const mm200 = n >= 200 ? ultimo(sma(c, 200)) : null;
    const mm50 = n >= 50 ? ultimo(sma(c, 50)) : null;

    if (mm200) {
      const d = preco / mm200 - 1;
      crit.push(criterio('Preço × MM200', pct(d), d > 0 ? 'Acima da média de 200 dias' : 'Abaixo da média de 200 dias', 50 + d * 300, 2));
    } else crit.push(criterio('Preço × MM200', '—', 'Histórico curto (menos de 200 dias)', null, 2));

    if (tipo === 'acao') {
      if (n >= 253) {
        const r = c[n - 22] / c[n - 253] - 1; // 12 meses, sem o último mês
        crit.push(criterio('Momento 12 meses (sem o último)', pct(r, 0), r > 0 ? 'Subiu no período' : 'Caiu no período', 50 + r * 150, 2));
      } else crit.push(criterio('Momento 12 meses (sem o último)', '—', 'Histórico curto', null, 2));
    } else {
      if (n >= 31) { const r = preco / c[n - 31] - 1; crit.push(criterio('Retorno 30 dias', pct(r, 0), r > 0 ? 'Alta no mês' : 'Queda no mês', 50 + r * 150)); }
      if (n >= 91) { const r = preco / c[n - 91] - 1; crit.push(criterio('Retorno 90 dias', pct(r, 0), r > 0 ? 'Alta no trimestre' : 'Queda no trimestre', 50 + r * 100)); }
    }

    if (mm50 && mm200) {
      const d = mm50 / mm200 - 1;
      crit.push(criterio('MM50 × MM200', d > 0 ? 'MM50 acima' : 'MM50 abaixo', d > 0 ? 'Tendência de alta confirmada' : 'Tendência de baixa', 50 + d * 500));
    }

    const m = macd(c);
    const h0 = ultimo(m.hist), h1 = m.hist[n - 2];
    if (h0 != null && h1 != null) {
      let pts, leitura;
      if (h0 > 0 && h0 >= h1) { pts = 75; leitura = 'Positivo e ganhando força'; }
      else if (h0 > 0) { pts = 60; leitura = 'Positivo, perdendo força'; }
      else if (h0 >= h1) { pts = 40; leitura = 'Negativo, perdendo força'; }
      else { pts = 25; leitura = 'Negativo e se aprofundando'; }
      crit.push(criterio('MACD (12, 26, 9)', h0 > 0 ? 'Acima do sinal' : 'Abaixo do sinal', leitura, pts));
    }

    const r14 = ultimo(ifr(c));
    if (r14 != null) {
      let pts, leitura;
      if (r14 > 70) { pts = 35; leitura = 'Sobrecompra'; }
      else if (r14 > 60) { pts = 55; leitura = 'Perto de sobrecompra'; }
      else if (r14 >= 45) { pts = 65; leitura = 'Neutro com viés de alta'; }
      else if (r14 >= 30) { pts = 50; leitura = 'Neutro com viés de baixa'; }
      else { pts = 45; leitura = 'Sobrevenda'; }
      crit.push(criterio('IFR (14)', num(r14, 0), leitura, pts));
    }

    if (n >= 20) {
      const b = bollinger(c);
      const pb = (preco - b.inf) / (b.sup - b.inf);
      let pts, leitura;
      if (pb > 1) { pts = 30; leitura = 'Acima da banda superior'; }
      else if (pb > 0.8) { pts = 40; leitura = 'Perto da banda superior'; }
      else if (pb >= 0.5) { pts = 60; leitura = 'Metade de cima'; }
      else if (pb >= 0.2) { pts = 55; leitura = 'Metade de baixo'; }
      else if (pb >= 0) { pts = 45; leitura = 'Perto da banda inferior'; }
      else { pts = 35; leitura = 'Abaixo da banda inferior'; }
      crit.push(criterio('Bollinger (20, 2)', num(pb * 100, 0) + '% da faixa', leitura, pts));
    }

    if (n >= 25) {
      // Candle do dia ainda aberto (cripto sempre; ação durante o pregão) tem volume parcial: fica de fora
      const aberto = cd.t && Date.now() / 1000 < cd.t[n - 1] + 86400 ? 1 : 0, fimV = n - aberto;
      const v5 = media(cd.v.slice(fimV - 5, fimV)), v20 = media(cd.v.slice(fimV - 20, fimV));
      const razao = v20 ? v5 / v20 : 1;
      const sobe = preco > c[n - 6];
      let pts, leitura;
      if (sobe && razao > 1.1) { pts = 80; leitura = 'Alta com volume'; }
      else if (sobe && razao < 0.9) { pts = 40; leitura = 'Alta sem força de volume'; }
      else if (!sobe && razao > 1.1) { pts = 25; leitura = 'Queda com volume'; }
      else if (!sobe && razao < 0.9) { pts = 55; leitura = 'Queda sem volume'; }
      else { pts = 50; leitura = 'Volume normal'; }
      crit.push(criterio('Volume 5d × média 20d', pct(razao - 1, 0), leitura, pts));
    }
    // Menos de 6 meses de histórico (126 pregões em ações, 180 dias em cripto): os critérios aparecem,
    // mas a tendência fica sem nota, porque médias e retornos curtos demais enganam
    const minimo = tipo === 'cripto' ? 180 : 126;
    if (n < minimo) return crit.map(x => ({ ...x, pontos: null, leitura: `${x.leitura} (fora da nota: menos de 6 meses de histórico)` }));
    return crit;
  }

  // Liquidez de cripto (dados da CoinGecko)
  // Leitura do gráfico de 1 hora (cripto): base do day trade e reforço do swing curto
  function intradia(c1) {
    if (!c1 || c1.c.length < 60) return [criterio('Gráfico de 1 hora', '—', 'Sem candles de 1 hora', null)];
    const c = c1.c, n = c.length, p = c[n - 1];
    const m20 = ultimo(sma(c, 20)), m50 = ultimo(sma(c, 50)), r24 = p / c[Math.max(0, n - 25)] - 1, r = ultimo(ifr(c, 14));
    const amp = atr(c1.h, c1.l, c, 14) / p;
    const ab = c1.t && Date.now() / 1000 < c1.t[n - 1] + 3600 ? 1 : 0; // hora em andamento: volume parcial
    const vRec = media(c1.v.slice(n - ab - 6, n - ab)), vBase = media(c1.v.slice(n - ab - 54, n - ab - 6)) || vRec, sobeVol = vRec > vBase * 1.2;
    const out = [
      criterio('Preço contra a MM50 (1h)', pct(p / m50 - 1), p > m50 ? 'Acima: tendência curta de alta' : 'Abaixo: tendência curta de baixa', 50 + limitar((p / m50 - 1) * 800, -25, 25), 1.5),
      criterio('MM20 contra MM50 (1h)', m20 > m50 ? 'MM20 acima' : 'MM20 abaixo', m20 > m50 ? 'Médias alinhadas para alta' : 'Médias alinhadas para baixa', m20 > m50 ? 65 : 35, 1),
      criterio('Retorno em 24 horas', pct(r24), r24 > 0.02 ? 'Momento forte' : r24 < -0.02 ? 'Momento fraco' : 'De lado', 50 + limitar(r24 * 400, -25, 25), 1),
      criterio('IFR (14) no 1h', num(r, 0), r < 30 ? 'Sobrevenda: chance de repique' : r > 70 ? 'Sobrecompra: risco de correção' : 'Faixa neutra', r < 30 ? 60 : r > 70 ? 40 : 50, 0.75),
      criterio('Volume das últimas 6 horas', num(vRec / vBase, 2) + '× a média', !sobeVol ? 'Volume normal' : r24 >= 0 ? 'Volume confirma a alta' : 'Volume confirma a queda', !sobeVol ? 50 : r24 >= 0 ? 65 : 35, 0.75),
      criterio('Amplitude por hora (ATR 1h)', pct(amp, 2).replace('+', ''), amp < 0.002 ? 'Oscila pouco: pouco espaço para operar' : amp > 0.05 ? 'Oscilação extrema: risco alto' : 'Oscilação adequada para operar',
        amp < 0.002 ? 35 : amp > 0.05 ? 30 : amp > 0.03 ? 50 : 65, 0.75),
    ];
    return out;
  }

  function liquidezCripto(info) {
    const crit = [];
    const v = info.volume24h, mc = info.marketCap;
    if (v != null) crit.push(criterio('Volume em 24h', 'US$ ' + abreviar(v), v < 1e6 ? 'Muito baixo' : v < 1e7 ? 'Baixo' : v < 1e8 ? 'Médio' : 'Alto', 20 + (Math.log10(Math.max(v, 1)) - 6) * 25));
    if (v != null && mc) {
      const r = v / mc;
      crit.push(criterio('Volume / market cap', pct(r, 1).replace('+', ''), r > 0.3 ? 'Giro atípico, possível volume artificial' : r > 0.03 ? 'Giro saudável' : 'Giro baixo', r > 0.3 ? 50 : 20 + r * 1000));
    }
    if (info.exchanges != null) crit.push(criterio('Exchanges que listam', String(info.exchanges) + (info.exchanges >= 30 ? '+' : ''), info.exchanges < 3 ? 'Poucas' : info.exchanges < 10 ? 'Razoável' : 'Muitas', 15 + info.exchanges * 4));
    // Os dois números vêm dos 100 maiores mercados do token na CoinGecko (amostra): valem como aproximação
    if (info.maiorExchangePct != null) crit.push(criterio('Volume na maior exchange', pct(info.maiorExchangePct, 0).replace('+', ''), info.maiorExchangePct > 0.6 ? 'Muito concentrado' : 'Distribuído', 100 - info.maiorExchangePct * 100));
    return crit;
  }
  // Oferta e tokenomics (sem calendário de desbloqueios nesta versão)
  function ofertaCripto(info) {
    const crit = [];
    const total = info.ofertaMaxima || info.ofertaTotal; // oferta máxima mostra a diluição futura
    if (info.ofertaCirculante && total) {
      const r = info.ofertaCirculante / total;
      crit.push(criterio('Oferta circulante / total', pct(r, 0).replace('+', ''), r > 0.85 ? 'Quase toda em circulação' : r > 0.5 ? 'Parte relevante ainda por entrar' : 'Muita oferta ainda por entrar', r * 100));
    }
    if (info.fdv && info.marketCap) {
      const r = info.fdv / info.marketCap;
      crit.push(criterio('FDV / market cap', num(r, 1) + '×', r > 5 ? 'Diluição futura muito alta' : r > 2 ? 'Diluição futura relevante' : 'Diluição baixa', 100 - (r - 1) * 30));
    }
    crit.push(criterio('Próximos desbloqueios', '—', 'Fonte gratuita ainda a definir', null));
    return crit;
  }

  // ---------- Pilares, travas e nota ----------
  function notaPilar(crit) {
    const validos = crit.filter(c => c.pontos != null);
    if (!validos.length) return null;
    const pesoTotal = validos.reduce((a, c) => a + c.peso, 0);
    return Math.round(validos.reduce((a, c) => a + c.pontos * c.peso, 0) / pesoTotal);
  }

  // O pilar "Ambiente macro" (macro.js) entra nos dois tipos de ativo.
  // Pesos por perfil. Resultados e macro pesam mais que o noticiário: o tom das notícias é só um
  // critério de meio peso dentro do pilar "Resultados e notícias", com teto de ±15 pontos.
  const PESOS = {
    acao: {
      tendencia: { swing: 45, hold: 10 }, valor: { swing: 10, hold: 20 }, qualidade: { swing: 10, hold: 25 },
      saude: { swing: 5, hold: 15 }, resultados: { swing: 15, hold: 15 }, macro: { swing: 15, hold: 15 },
    },
    // Cripto: swing curto (dias a semanas) e day trade. No day trade quase tudo é o gráfico de 1 hora e a liquidez.
    cripto: {
      intradia: { swing: 10, day: 40 }, tendencia: { swing: 30, day: 5 }, derivativos: { swing: 10, day: 20 }, liquidez: { swing: 10, day: 20 },
      oferta: { swing: 10, day: 0 }, protocolo: { swing: 5, day: 0 }, atencao: { swing: 10, day: 5 }, macro: { swing: 15, day: 10 },
    },
  };
  const NOMES = {
    tendencia: 'Tendência e momento', valor: 'Valor', qualidade: 'Qualidade', saude: 'Saúde financeira',
    resultados: 'Resultados e notícias', liquidez: 'Liquidez', oferta: 'Oferta e tokenomics',
    protocolo: 'Fundamentos do protocolo', atencao: 'Sentimento e atenção', macro: 'Ambiente macro', intradia: 'Gráfico de 1 hora', derivativos: 'Derivativos e alavancagem',
  };

  // pilares: { chave: { criterios: [...] } } ; perfil: 'swing' | 'hold'
  function nota(tipo, pilares, perfil, travas) {
    const pesos = PESOS[tipo];
    const lista = Object.keys(pesos).map(k => {
      const crit = (pilares[k] && pilares[k].criterios) || [];
      return { chave: k, nome: NOMES[k], pontos: notaPilar(crit), peso: pesos[k][perfil], criterios: crit };
    });
    const disp = lista.filter(p => p.pontos != null);
    const pesoDisp = disp.reduce((a, p) => a + p.peso, 0);
    let bruta = pesoDisp ? Math.round(disp.reduce((a, p) => a + p.pontos * p.peso, 0) / pesoDisp) : null;
    // Sem pelo menos metade do peso coberto por dados, não há veredito: só os pilares aparecem.
    if (pesoDisp < 50) bruta = null;
    const acionadas = travas.filter(t => t.acionada);
    const final = bruta != null && acionadas.length ? Math.min(bruta, 64) : bruta;
    return {
      pilares: lista, bruta, nota: final, limitada: final !== bruta, parcial: pesoDisp < 100,
      faixa: final == null ? 'Sem nota' : final >= 65 ? 'Favorável' : final >= 40 ? 'Neutro' : 'Desfavorável',
      pesoCoberto: pesoDisp, pilaresComNota: disp.length, pilaresTotal: lista.length,
    };
  }

  function travasAcao(cd, mercado, perfil) {
    const n = cd.c.length;
    const giro = media(cd.c.slice(-20).map((x, i) => x * cd.v.slice(-20)[i]));
    const minimo = mercado === 'b3' ? 1e6 : 5e6;
    const moeda = mercado === 'b3' ? 'R$' : 'US$';
    const t = [{ nome: `Liquidez mínima (${moeda} ${abreviar(minimo)}/dia)`, situacao: `${moeda} ${abreviar(giro)}/dia`, acionada: giro < minimo }];
    if (perfil === 'swing' && n >= 253) {
      const abaixo = ultimo(cd.c) < ultimo(sma(cd.c, 200));
      const mom = cd.c[n - 22] / cd.c[n - 253] - 1;
      t.push({ nome: 'Swing: abaixo da MM200 com momento negativo', situacao: abaixo && mom < 0 ? 'Sim' : 'Não', acionada: abaixo && mom < 0 });
    }
    return t;
  }
  function travasCripto(cd, info) {
    const t = [];
    if (info.volume24h != null) t.push({ nome: 'Volume mínimo (US$ 1 mi/dia)', situacao: 'US$ ' + abreviar(info.volume24h), acionada: info.volume24h < 1e6 });
    if (info.fdv && info.marketCap) t.push({ nome: 'FDV até 5× o market cap', situacao: num(info.fdv / info.marketCap, 1) + '×', acionada: info.fdv / info.marketCap > 5 });
    if (info.exchanges != null) t.push({ nome: 'Listado em 3 ou mais exchanges', situacao: String(info.exchanges), acionada: info.exchanges < 3 });
    t.push({ nome: 'Histórico de preço de 6 meses', situacao: cd.c.length + ' dias', acionada: cd.c.length < 180 });
    return t;
  }

  function abreviar(x) {
    const a = Math.abs(x);
    if (a >= 1e12) return num(x / 1e12, 1) + ' tri';
    if (a >= 1e9) return num(x / 1e9, 1) + ' bi';
    if (a >= 1e6) return num(x / 1e6, 1) + ' mi';
    if (a >= 1e3) return num(x / 1e3, 1) + ' mil';
    return num(x, 2);
  }

  global.Motor = {
    sma, smaDe, ema, ifr, macd, bollinger, bollingerSerie, atr, atrSerie, estocastico, adx, obv, tendencia, liquidezCripto, ofertaCripto,
    nota, travasAcao, travasCripto, abreviar, PESOS, NOMES, intradia,
  };
})(typeof window !== 'undefined' ? window : globalThis);
