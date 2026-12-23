// Ambiente macro: transforma dados/macro.json em critérios (0 a 100) do pilar "Ambiente macro"
// e em cartões com mini-gráfico e comentário. Três conjuntos: Brasil (B3), EUA e cripto.
// As faixas de pontuação seguem a direção apontada pelos estudos citados na metodologia;
// os limites exatos são calibração nossa e ficam todos aqui, num só lugar.
(function (global) {
  'use strict';
  const DIA = 864e5;
  const lim = (x, a = 0, b = 100) => Math.max(a, Math.min(b, x));
  const f = (x, c = 1) => x == null || isNaN(x) ? '—' : x.toLocaleString('pt-BR', { minimumFractionDigits: c, maximumFractionDigits: c });
  const sinalPp = (x, c = 2) => (x > 0 ? '+' : x < 0 ? '−' : '') + f(Math.abs(x), c) + ' p.p.';
  const sinalPct = (x, c = 1) => (x > 0 ? '+' : x < 0 ? '−' : '') + f(Math.abs(x), c) + '%';
  const data = iso => iso ? new Date(iso + 'T12:00:00').toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit' }) : '—';

  // ---------- Leitura das séries ----------
  const ms = iso => new Date(iso + 'T12:00:00').getTime();
  function ult(s) { return s && s.pontos.length ? s.pontos[s.pontos.length - 1] : null; }
  // Valor da série `dias` antes do último ponto (o ponto mais próximo que não passa dessa data)
  function antes(s, dias) {
    const u = ult(s); if (!u) return null;
    const alvo = ms(u[0]) - dias * DIA;
    let r = null;
    for (const p of s.pontos) { if (ms(p[0]) <= alvo + 3 * DIA) r = p; else break; }
    return r && ms(r[0]) >= alvo - 20 * DIA ? r[1] : null;
  }
  // Série desatualizada: mensal com mais de 100 dias, diária com mais de 12
  function velha(s, hoje) {
    const u = ult(s); if (!u) return true;
    return (hoje - ms(u[0])) / DIA > (s.freq === 'mensal' ? 100 : 12);
  }
  const recorte = (s, anos = 2) => { const u = ult(s); if (!u) return []; const ini = ms(u[0]) - anos * 365 * DIA; return s.pontos.filter(p => ms(p[0]) >= ini); };
  // Média dos últimos 12 meses sobre a média dos 12 anteriores (suaviza séries sem ajuste sazonal)
  function var12m(s) {
    const p = s.pontos; if (p.length < 24) return null;
    const m = a => a.reduce((x, y) => x + y[1], 0) / a.length;
    return m(p.slice(-12)) / m(p.slice(-24, -12)) - 1;
  }
  const anual = s => { const u = ult(s), a = antes(s, 365); return u && a ? u[1] / a - 1 : null; };
  function taxaNoPrazo(vert, anos) {
    for (let i = 1; i < vert.length; i++) {
      const a = vert[i - 1], b = vert[i];
      if (a.anos <= anos && anos <= b.anos) return a.taxa + (b.taxa - a.taxa) * (anos - a.anos) / (b.anos - a.anos);
    }
    return null;
  }

  // Cada cartão: { id, titulo, valor, leitura, pontos, peso, texto, serie|curva, refs, data, fonte, url }
  function cartao(o) { return Object.assign({ peso: 1, refs: [] }, o, { pontos: o.pontos == null ? null : Math.round(lim(o.pontos)) }); }
  function semDado(id, titulo, s, peso) {
    const u = ult(s);
    return cartao({ id, titulo, valor: '—', leitura: 'Dado desatualizado', pontos: null, peso, texto: u ? `Última observação em ${data(u[0])}; fica fora da nota até a fonte atualizar.` : 'Fonte indisponível na última coleta; fica fora da nota.', serie: s ? recorte(s) : [], data: u && u[0], fonte: s && s.fonte, url: s && s.url });
  }

  // ---------- Critérios comuns ----------
  function jurosLongos(S, chave, titulo, escala, peso, hoje, textoAlta, textoQueda) {
    const s = S[chave]; if (!s || velha(s, hoje)) return semDado('juros', titulo, s, peso);
    const [d, v] = ult(s), a = antes(s, 91);
    if (a == null) return semDado('juros', titulo, s, peso);
    const delta = v - a;
    const leitura = delta <= -0.25 ? 'Em queda' : delta >= 0.25 ? 'Em alta' : 'Estáveis';
    return cartao({ id: 'juros', titulo, valor: f(v, 2) + '% · ' + sinalPp(delta) + ' 3m', leitura, pontos: 50 - delta * escala, peso,
      texto: delta >= 0.25 ? textoAlta : delta <= -0.25 ? textoQueda : 'Juros longos estáveis nos últimos 3 meses: sem vento contra nem a favor relevante.',
      serie: recorte(s), data: d, fonte: s.fonte, url: s.url, delta });
  }
  function fed(S, hoje, peso) {
    const s = S.us_3m; if (!s || velha(s, hoje)) return semDado('fed', 'Política do Fed', s, peso);
    const [d, v] = ult(s), a = antes(s, 182); if (a == null) return semDado('fed', 'Política do Fed', s, peso);
    const delta = v - a;
    const leitura = delta <= -0.4 ? 'Ciclo de cortes' : delta >= 0.4 ? 'Ciclo de altas' : 'Juro estável';
    return cartao({ id: 'fed', titulo: 'Política do Fed', valor: f(v, 2) + '% · ' + sinalPp(delta) + ' 6m', leitura, pontos: 50 - delta * 20, peso,
      texto: `O T-bill de 3 meses acompanha a taxa do Fed. ${delta <= -0.4 ? 'A queda em 6 meses indica afrouxamento monetário, o que costuma favorecer ativos de risco.' : delta >= 0.4 ? 'A alta em 6 meses indica aperto monetário: dinheiro mais caro pesa sobre ativos de risco.' : 'Sem mudança relevante em 6 meses.'}`,
      serie: recorte(s), data: d, fonte: s.fonte, url: s.url });
  }
  function m2Eua(S, hoje, peso, cripto) {
    const s = S.us_m2; if (!s || velha(s, hoje)) return semDado('m2', 'Liquidez (M2 dos EUA)', s, peso);
    const [d, v] = ult(s), g = anual(s); if (g == null) return semDado('m2', 'Liquidez (M2 dos EUA)', s, peso);
    const gp = g * 100;
    const pontos = gp > 6 ? 68 : gp > 3 ? 58 : gp > 0 ? 45 : 30;
    const leitura = gp > 6 ? 'Expansão forte' : gp > 3 ? 'Expansão moderada' : gp > 0 ? 'Expansão fraca' : 'Contração';
    return cartao({ id: 'm2', titulo: cripto ? 'Liquidez global (M2)' : 'Liquidez (M2)', valor: 'US$ ' + f(v / 1000, 1) + ' tri · ' + sinalPct(gp) + ' 12m', leitura, pontos, peso,
      texto: cripto ? `M2 dos EUA ${gp >= 0 ? 'crescendo' : 'encolhendo'} ${f(Math.abs(gp))}% em 12 meses. O bitcoin acompanhou a liquidez global por anos, com cerca de 3 meses de defasagem, mas essa ligação ficou mais fraca desde 2025.`
        : `M2 ${gp >= 0 ? 'crescendo' : 'encolhendo'} ${f(Math.abs(gp))}% em 12 meses. Mais moeda em circulação costuma sustentar preços de ativos; contração aperta as condições financeiras.`,
      serie: recorte(s), eixo: x => f(x / 1000, 1) + ' tri', data: d, fonte: s.fonte, url: s.url });
  }
  function dxy(S, hoje, peso, cripto) {
    const s = S.us_dxy; if (!s || velha(s, hoje)) return semDado('dxy', 'Dólar global (DXY)', s, peso);
    const [d, v] = ult(s), a = antes(s, 91); if (a == null) return semDado('dxy', 'Dólar global (DXY)', s, peso);
    const dp = (v / a - 1) * 100;
    return cartao({ id: 'dxy', titulo: 'Dólar global (DXY)', valor: f(v, 1) + ' · ' + sinalPct(dp) + ' 3m', leitura: dp >= 2 ? 'Dólar se fortalecendo' : dp <= -2 ? 'Dólar se enfraquecendo' : 'Dólar estável', pontos: 50 - dp * (cripto ? 6 : 4), peso,
      texto: cripto ? 'Dólar forte tende a drenar liquidez do mundo e a pesar sobre cripto; dólar fraco costuma ajudar.' : 'Dólar forte reduz o lucro em dólar das multinacionais americanas e aperta as condições financeiras globais.',
      serie: recorte(s), data: d, fonte: s.fonte, url: s.url });
  }
  function vix(S, hoje, peso) {
    const s = S.us_vix; if (!s || velha(s, hoje)) return semDado('vix', 'Estresse (VIX)', s, peso);
    const [d, v] = ult(s);
    const pontos = v > 30 ? 30 : v > 22 ? 42 : v >= 13 ? 60 : 50;
    const leitura = v > 30 ? 'Estresse alto' : v > 22 ? 'Tensão' : v >= 13 ? 'Calmo' : 'Complacência';
    return cartao({ id: 'vix', titulo: 'Estresse (VIX)', valor: f(v, 1), leitura, pontos, peso, refs: [20, 30],
      texto: v > 30 ? 'Volatilidade implícita acima de 30: mercado em pânico, quedas bruscas e correlação alta entre ativos de risco.' : v > 22 ? 'Volatilidade acima do normal: o mercado está pagando caro por proteção.' : v >= 13 ? 'Volatilidade em nível normal: ambiente sem estresse.' : 'Volatilidade muito baixa: calmaria que às vezes antecede correções.',
      serie: recorte(s), data: d, fonte: s.fonte, url: s.url });
  }
  // Curva do VIX: medo de 1 mês dividido pelo de 3 meses. Fica fora da nota de propósito. Nos dados da Cboe de
  // 2009 a 2026, a curva invertida (acima de 1) veio com o dobro de oscilação no S&P 500 nos 21 pregões seguintes,
  // mas com retorno médio maior, não menor. É um aviso de risco, não de direção.
  function curvaVix(S, hoje) {
    const a = S.us_vix, b = S.us_vix3m;
    if (!a || !b || velha(a, hoje) || velha(b, hoje)) return null;
    const m = new Map(b.pontos), serie = a.pontos.filter(p => m.get(p[0]) > 0).map(p => [p[0], p[1] / m.get(p[0])]);
    if (!serie.length) return null;
    const [d, r] = serie[serie.length - 1];
    if ((hoje - ms(d)) / DIA > 12) return null;
    const leitura = r >= 1 ? 'Invertida' : r >= 0.92 ? 'Achatada' : 'Normal';
    return cartao({ id: 'curvavix', titulo: 'Curva do VIX (1m ÷ 3m)', valor: f(r, 2), leitura, pontos: null, peso: 0, informativo: true, refs: [1],
      texto: (r >= 1 ? 'Mais medo do próximo mês que dos próximos três: espere oscilações bruscas.' : r >= 0.92 ? 'O medo de curto prazo se aproxima do de 3 meses.' : 'Medo de curto prazo abaixo do de 3 meses, o comum.') + ' Mede risco, não direção.',
      serie: serie.filter(p => ms(p[0]) >= ms(d) - 730 * DIA), eixo: x => f(x, 2), data: d, fonte: a.fonte, url: b.url });
  }
  function jurosReaisEua(S, hoje, peso, cripto) {
    const s = S.us_real10; if (!s || velha(s, hoje)) return semDado('real', 'Juro real (TIPS 10a)', s, peso);
    const [d, v] = ult(s), a = antes(s, 91); if (a == null) return semDado('real', 'Juro real (TIPS 10a)', s, peso);
    const delta = v - a;
    if (cripto) {
      return cartao({ id: 'real', titulo: 'Juro real (TIPS 10a)', valor: f(v, 2) + '% · ' + sinalPp(delta) + ' 3m', leitura: delta >= 0.25 ? 'Subindo' : delta <= -0.25 ? 'Caindo' : 'Estável', pontos: 50 - delta * 60, peso,
        texto: 'Juro real em alta aumenta o custo de ficar em ativos que não pagam rendimento, como o bitcoin; em queda, ajuda.', serie: recorte(s), data: d, fonte: s.fonte, url: s.url });
    }
    const pontos = v < 1 ? 65 : v < 2 ? 55 : v < 2.5 ? 45 : 35;
    return cartao({ id: 'real', titulo: 'Juro real (TIPS 10a)', valor: f(v, 2) + '% acima da inflação', leitura: v >= 2.5 ? 'Restritivo' : v >= 2 ? 'Elevado' : v >= 1 ? 'Moderado' : 'Baixo', pontos, peso, refs: [2],
      texto: `O título protegido da inflação (TIPS) paga ${f(v, 2)}% reais. Quanto maior, mais caro o capital e mais concorrência para as ações.`, serie: recorte(s), data: d, fonte: s.fonte, url: s.url });
  }

  // ---------- Brasil ----------
  function brasil(S, C, hoje) {
    const out = [];
    out.push(jurosLongos(S, 'br_pre10', 'Juros longos (pré 10a)', 40, 2, hoje,
      'Juros longos em alta pesam na bolsa: entre 2011 e 2026, o Ibovespa caiu em média 4,9% nos trimestres de alta. Elétricas, bancos, imobiliário e consumo sofrem mais.',
      'Juros longos em queda costumam ajudar a bolsa: entre 2011 e 2026, o Ibovespa subiu em média 9,7% nos trimestres de queda. Elétricas, bancos e imobiliário reagem mais.'));
    const juros = out[0];

    // Curva de juros futuros (DI): o que o mercado espera da Selic e o prêmio dos prazos longos
    const selic = ult(S.br_selic), curva = C.curvaDI;
    if (curva && curva.vertices && curva.vertices.length > 5 && selic && (hoje - new Date(curva.data.replace(' ', 'T')).getTime()) / DIA < 12) {
      const v = curva.vertices, a1 = taxaNoPrazo(v, 1), a10 = taxaNoPrazo(v, 10) || v[v.length - 1].taxa;
      const dif = a1 - selic[1], incl = a10 - a1;
      const ref = (C.historicoDI || []).find(h => (hoje - ms(h.data)) / DIA >= 84 && (hoje - ms(h.data)) / DIA <= 100);
      const exp = dif <= -0.5 ? 'cortes' : dif >= 0.5 ? 'altas' : 'estabilidade';
      let texto = `O DI de 1 ano (${f(a1, 2)}%) está ${dif < 0 ? 'abaixo' : 'acima'} da Selic (${f(selic[1], 2)}%): o mercado espera ${exp} nos próximos 12 meses. Do prazo de 1 ao de 10 anos a curva ${incl >= 0 ? 'sobe' : 'cai'} ${f(Math.abs(incl), 2)} p.p.`;
      if (dif <= -0.5 && juros.delta != null && juros.delta >= 0.25) texto += ' Atenção: cortes esperados com juros longos em alta foi o pior cenário para a bolsa no estudo do Itaú BBA.';
      else if (incl > 1) texto += ' Curva muito inclinada: prêmio alto nos prazos longos, comum com receio fiscal.';
      out.push(cartao({ id: 'curva', titulo: 'Juros futuros (DI)', valor: `1a ${f(a1, 2)}% · 10a ${f(a10, 2)}%`, leitura: 'Mercado espera ' + exp, pontos: 50 - dif * 20, peso: 1,
        curva: { hoje: v.map(x => [x.anos, x.taxa]), antes: ref ? [[1, ref.a1], [2, ref.a2], [5, ref.a5], [10, ref.a10]].filter(x => x[1] != null) : v.filter(x => x.anterior).map(x => [x.anos, x.anterior]), rotuloAntes: ref ? 'há 3 meses' : 'ajuste anterior', max: 10 },
        texto, data: curva.data.slice(0, 10), fonte: curva.fonte, url: curva.url }));
    } else out.push(semDado('curva', 'Juros futuros (DI)', null, 1));

    const r = S.br_real10;
    if (r && !velha(r, hoje)) {
      const [d, v] = ult(r);
      const pontos = v > 7 ? 25 : v > 6 ? 35 : v > 5 ? 50 : v > 4 ? 60 : 70;
      out.push(cartao({ id: 'real', titulo: 'Juro real (IPCA+ 10a)', valor: f(v, 2) + '% + IPCA', leitura: v > 7 ? 'Muito restritivo' : v > 6 ? 'Restritivo' : v > 5 ? 'Elevado' : 'Moderado', pontos, peso: 1, refs: [5, 6],
        texto: `O Tesouro IPCA+ de ~10 anos paga ${f(v, 2)}% acima da inflação. ${v > 6 ? 'Com esse retorno sem risco de bolsa, as ações precisam render muito para compensar, e o capital das empresas fica caro.' : 'Nível que ainda permite valorização das ações sem concorrência tão forte da renda fixa.'}`,
        serie: recorte(r), data: d, fonte: r.fonte, url: r.url }));
    } else out.push(semDado('real', 'Juro real (IPCA+ 10a)', r, 1));

    const db = S.br_dbgg;
    if (db && !velha(db, hoje)) {
      const [d, v] = ult(db), a = antes(db, 365), dl = ult(S.br_dlsp);
      const delta = a == null ? 0 : v - a;
      out.push(cartao({ id: 'fiscal', titulo: 'Dívida pública bruta', valor: f(v, 1) + '% PIB · ' + sinalPp(delta, 1) + ' 12m', leitura: delta > 2 ? 'Crescendo rápido' : delta > 0.5 ? 'Crescendo' : delta < -0.5 ? 'Caindo' : 'Estável', pontos: 60 - delta * 10, peso: 1,
        texto: `Dívida bruta do governo geral em ${f(v, 1)}% do PIB${dl ? ` (líquida: ${f(dl[1], 1)}%)` : ''}. Dívida crescendo eleva o prêmio de risco e empurra os juros longos para cima.`,
        serie: recorte(db, 5), data: d, fonte: db.fonte, url: db.url }));
    } else out.push(semDado('fiscal', 'Dívida pública bruta', db, 1));

    const ip = S.br_ipca12;
    if (ip && !velha(ip, hoje)) {
      const [d, v] = ult(ip);
      const pontos = v <= 3.5 ? 65 : v <= 4.5 ? 55 : v <= 6 ? 35 : 20;
      out.push(cartao({ id: 'inflacao', titulo: 'Inflação (IPCA 12m)', valor: f(v, 2) + '% · meta 3%', leitura: v > 4.5 ? 'Acima do teto' : v > 3.5 ? 'Acima da meta' : 'Perto da meta', pontos, peso: 1, refs: [3, 4.5],
        texto: v > 4.5 ? 'Inflação acima do teto da meta (4,5%) obriga o Banco Central a manter juros altos por mais tempo.' : v > 3.5 ? 'Inflação dentro da tolerância, mas acima do centro da meta: limita o espaço para cortes.' : 'Inflação perto da meta abre espaço para juros menores.',
        serie: recorte(ip, 3), data: d, fonte: ip.fonte, url: ip.url }));
    } else out.push(semDado('inflacao', 'Inflação (IPCA 12m)', ip, 1));

    const m2 = S.br_m2;
    if (m2 && !velha(m2, hoje) && ip) {
      const [d, v] = ult(m2), g = anual(m2), inf = ult(ip)[1];
      if (g != null) {
        const real = g * 100 - inf;
        out.push(cartao({ id: 'm2', titulo: 'Expansão monetária (M2)', valor: 'R$ ' + f(v / 1e9, 2) + ' tri · ' + sinalPct(g * 100) + ' 12m', leitura: real > 4 ? 'Expansão real forte' : real > 0 ? 'Expansão real' : 'Contração real', pontos: real > 4 ? 65 : real > 0 ? 55 : 35, peso: 0.75,
          texto: `M2 cresceu ${f(g * 100)}% em 12 meses, ${f(Math.abs(real))} p.p. ${real >= 0 ? 'acima' : 'abaixo'} da inflação. Moeda crescendo acima da inflação injeta liquidez; abaixo, aperta as condições.`,
          serie: recorte(m2, 3), eixo: x => f(x / 1e9, 1) + ' tri', data: d, fonte: m2.fonte, url: m2.url }));
      } else out.push(semDado('m2', 'Expansão monetária (M2)', m2, 0.75));
    } else out.push(semDado('m2', 'Expansão monetária (M2)', m2, 0.75));

    const ibc = S.br_ibc;
    if (ibc && !velha(ibc, hoje)) {
      const [d] = ult(ibc), g = var12m(ibc);
      if (g != null) {
        const gp = g * 100;
        out.push(cartao({ id: 'atividade', titulo: 'Atividade (IBC-Br)', valor: sinalPct(gp) + ' 12m', leitura: gp > 2 ? 'Crescendo' : gp > 0 ? 'Crescimento fraco' : 'Encolhendo', pontos: gp > 2 ? 62 : gp > 0 ? 50 : 30, peso: 0.75,
          texto: `A prévia do PIB do Banco Central cresceu ${f(gp)}% (média de 12 meses contra os 12 anteriores). Economia em expansão sustenta lucros, sobretudo de varejo, bancos e construção.`,
          serie: recorte(ibc, 3), data: d, fonte: ibc.fonte, url: ibc.url }));
      } else out.push(semDado('atividade', 'Atividade (IBC-Br)', ibc, 0.75));
    } else out.push(semDado('atividade', 'Atividade (IBC-Br)', ibc, 0.75));

    const us = S.br_usd;
    if (us && !velha(us, hoje)) {
      const [d, v] = ult(us), a = antes(us, 91);
      const dp = a ? (v / a - 1) * 100 : 0;
      out.push(cartao({ id: 'cambio', titulo: 'Câmbio (US$/R$)', valor: 'R$ ' + f(v, 2) + ' · ' + sinalPct(dp) + ' 3m', leitura: dp >= 3 ? 'Real se desvalorizando' : dp <= -3 ? 'Real se valorizando' : 'Câmbio estável', pontos: 50 - dp * 4, peso: 0.75,
        texto: 'Real se desvalorizando costuma vir com saída de capital estrangeiro e pressão na inflação. Exportadoras (petróleo, mineração, celulose, proteína) ganham com o dólar alto.',
        serie: recorte(us), data: d, fonte: us.fonte, url: us.url }));
    } else out.push(semDado('cambio', 'Câmbio (US$/R$)', us, 0.75));

    const eua = jurosLongos(S, 'us_10y', 'Juros dos EUA (10a)', 40, 0.5, hoje,
      'Treasury de 10 anos em alta atrai capital para os EUA e costuma tirar dinheiro de mercados emergentes como o Brasil.',
      'Treasury de 10 anos em queda favorece o fluxo de capital estrangeiro para emergentes como o Brasil.');
    eua.id = 'eua10';
    out.push(eua);
    return out;
  }

  // ---------- EUA ----------
  function eua(S, C, hoje) {
    const out = [];
    out.push(jurosLongos(S, 'us_10y', 'Juros longos (10a)', 60, 2, hoje,
      'Juros longos em alta reduzem o valor presente dos lucros futuros e pesam mais sobre empresas de crescimento, como tecnologia.',
      'Juros longos em queda elevam o valor presente dos lucros futuros e tendem a favorecer empresas de crescimento.'));
    const c = C.curvaEUA, s10 = ult(S.us_10y), s3 = ult(S.us_3m);
    if (c && s10 && s3 && !velha(S.us_10y, hoje)) {
      const incl = s10[1] - s3[1];
      out.push(cartao({ id: 'curva', titulo: 'Curva (10a − 3m)', valor: sinalPp(incl), leitura: incl < 0 ? 'Invertida' : incl < 1 ? 'Pouco inclinada' : 'Positiva', pontos: incl < 0 ? 38 : incl < 1 ? 50 : 60, peso: 0.5,
        curva: { hoje: c.vertices.map(x => [x.anos, x.taxa]), antes: c.vertices.filter(x => x.anterior != null).map(x => [x.anos, x.anterior]), rotuloAntes: 'há 3 meses', max: 30 },
        texto: incl < 0 ? 'Curva invertida: historicamente antecipa recessões em 1 a 2 anos. Fama e French (2019), porém, não acharam que a inversão preveja ações rendendo menos que o caixa; por isso o peso é baixo.' : 'Curva positiva: o sinal clássico de recessão (inversão) não está presente. O sinal pesa pouco na nota porque não antecipa bem o retorno das ações.',
        data: c.data, fonte: c.fonte, url: c.url }));
    } else out.push(semDado('curva', 'Curva (10a − 3m)', null, 0.5));
    out.push(jurosReaisEua(S, hoje, 1, false));
    out.push(fed(S, hoje, 1));
    out.push(m2Eua(S, hoje, 1, false));
    const dv = S.us_divida;
    if (dv && !velha(dv, hoje)) {
      const [d, v] = ult(dv), g = anual(dv);
      const gp = g == null ? 0 : g * 100;
      out.push(cartao({ id: 'fiscal', titulo: 'Dívida federal', valor: 'US$ ' + f(v, 1) + ' tri · ' + sinalPct(gp) + ' 12m', leitura: gp > 8 ? 'Crescendo rápido' : gp > 5 ? 'Crescendo' : 'Crescimento moderado', pontos: gp > 8 ? 30 : gp > 5 ? 45 : 55, peso: 0.75,
        texto: `A dívida cresceu ${f(gp)}% em 12 meses, mais rápido que a economia quando passa de ~5%. Déficits altos aumentam a oferta de títulos e tendem a subir o prêmio dos juros longos.`,
        serie: recorte(dv, 5), data: d, fonte: dv.fonte, url: dv.url }));
    } else out.push(semDado('fiscal', 'Dívida federal', dv, 0.75));
    out.push(dxy(S, hoje, 0.5, false));
    out.push(vix(S, hoje, 1));
    { const cv = curvaVix(S, hoje); if (cv) out.push(cv); }
    return out;
  }

  // ---------- Cripto ----------
  function cripto(S, C, hoje) {
    const out = [];
    const st = S.cr_stable;
    if (st && !velha(st, hoje)) {
      const [d, v] = ult(st), a = antes(st, 91);
      const gp = a ? (v / a - 1) * 100 : 0;
      out.push(cartao({ id: 'stable', titulo: 'Stablecoins', valor: 'US$ ' + f(v, 0) + ' bi · ' + sinalPct(gp) + ' 3m', leitura: gp > 5 ? 'Dinheiro novo entrando' : gp > 0 ? 'Crescendo devagar' : 'Encolhendo', pontos: 50 + gp * 5, peso: 2,
        texto: 'O estoque de stablecoins funciona como o caixa pronto para comprar cripto. Crescendo, entra dinheiro novo no ecossistema; encolhendo, há resgate. É uma medida de liquidez mais rápida que o M2.',
        serie: recorte(st), data: d, fonte: st.fonte, url: st.url }));
    } else out.push(semDado('stable', 'Stablecoins', st, 2));
    out.push(m2Eua(S, hoje, 1.5, true));
    out.push(dxy(S, hoje, 1.5, true));
    out.push(jurosReaisEua(S, hoje, 1, true));
    out.push(fed(S, hoje, 1));
    out.push(vix(S, hoje, 1));
    { const cv = curvaVix(S, hoje); if (cv) out.push(cv); }
    return out;
  }

  // Frase-resumo: o que mais pesa contra e a favor, ponderado pelo peso de cada critério
  function resumir(cartoes) {
    const v = cartoes.filter(c => c.pontos != null); if (!v.length) return '';
    const media = v.reduce((a, c) => a + c.pontos * c.peso, 0) / v.reduce((a, c) => a + c.peso, 0);
    const curto = c => { if (c.id === 'vix') return c.pontos >= 60 ? 'volatilidade baixa' : 'volatilidade alta'; const t = c.titulo.replace(/ \(.*\)$/, ''); return t[0].toLowerCase() + t.slice(1); };
    const contra = v.filter(c => c.pontos <= 40).sort((a, b) => (a.pontos - 50) * a.peso - (b.pontos - 50) * b.peso).slice(0, 3).map(curto);
    const favor = v.filter(c => c.pontos >= 60).sort((a, b) => (b.pontos - 50) * b.peso - (a.pontos - 50) * a.peso).slice(0, 2).map(curto);
    const lista = a => a.length > 1 ? a.slice(0, -1).join(', ') + ' e ' + a[a.length - 1] : a[0];
    const ton = media >= 60 ? 'favorável' : media <= 40 ? 'desfavorável' : 'neutro';
    return `Ambiente ${ton}${contra.length ? `: pesam contra ${lista(contra)}` : ''}${favor.length ? `${contra.length ? '; a favor, ' : ': a favor, '}${lista(favor)}` : ''}.`;
  }

  const TITULOS = { b3: 'Ambiente macro · Brasil', eua: 'Ambiente macro · EUA', cripto: 'Ambiente macro · liquidez global' };
  // mercado: 'b3' | 'eua' | 'cripto'. Devolve os cartões e os critérios no formato do motor.
  function avaliar(dados, mercado, agora) {
    const hoje = agora || Date.now(), S = (dados && dados.series) || {};
    const cartoes = (mercado === 'b3' ? brasil : mercado === 'eua' ? eua : cripto)(S, dados || {}, hoje);
    const criterios = cartoes.filter(c => !c.informativo).map(c => ({ nome: c.titulo, valor: c.valor, leitura: c.leitura, pontos: c.pontos, peso: c.peso }));
    return { titulo: TITULOS[mercado], cartoes, criterios, atualizado: dados && dados.atualizado, resumo: resumir(cartoes) };
  }

  // ---------- Cartões na tela ----------
  const NS = 'http://www.w3.org/2000/svg', W = 300, H = 60;
  const esc = t => String(t == null ? '' : t).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const tagDe = p => p == null ? ['t-neutro', 'Sem dado'] : p >= 60 ? ['t-alta', 'Favorável'] : p <= 40 ? ['t-baixa', 'Desfavorável'] : ['t-neutro', 'Neutro'];
  const pol = (pts, cls) => `<polyline class="${cls}" points="${pts.map(p => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' ')}"/>`;
  const casasEixo = (a, b) => Math.abs(b - a) < 2 ? 2 : Math.abs(b - a) < 20 ? 1 : 0;

  function svgSerie(c) {
    const pts = c.serie || []; if (pts.length < 2) return { svg: '', sup: '', inf: '', ini: '' };
    const xs = pts.map(p => ms(p[0])), ys = pts.map(p => p[1]);
    let lo = Math.min(...ys, ...c.refs), hi = Math.max(...ys, ...c.refs);
    const folga = (hi - lo || 1) * 0.08; lo -= folga; hi += folga;
    const X = t => (t - xs[0]) / (xs[xs.length - 1] - xs[0] || 1) * (W - 40), Y = v => H - (v - lo) / (hi - lo) * H;
    const ref = c.refs.map(r => `<line x1="0" x2="${W - 40}" y1="${Y(r).toFixed(1)}" y2="${Y(r).toFixed(1)}"/>`).join('');
    const ux = X(xs[xs.length - 1]), uy = Y(ys[ys.length - 1]);
    const k = casasEixo(lo, hi), fe = c.eixo || (v => f(v, k));
    return { svg: ref + pol(pts.map((p, i) => [X(xs[i]), Y(p[1])]), 'l-macro') + `<circle cx="${ux.toFixed(1)}" cy="${uy.toFixed(1)}" r="2.4" class="p-macro"/>`,
      sup: fe(hi - folga), inf: fe(lo + folga), ini: new Date(xs[0]).toLocaleDateString('pt-BR', { month: '2-digit', year: '2-digit' }) };
  }
  function svgCurva(c) {
    const { hoje, antes: ant, max } = c.curva;
    const todos = [...hoje, ...(ant || [])].filter(p => p[0] <= max);
    if (todos.length < 2) return { svg: '', sup: '', inf: '', ini: '' };
    let lo = Math.min(...todos.map(p => p[1])), hi = Math.max(...todos.map(p => p[1]));
    const folga = (hi - lo || 0.5) * 0.1; lo -= folga; hi += folga;
    const X = a => Math.sqrt(a) / Math.sqrt(max) * (W - 40), Y = v => H - (v - lo) / (hi - lo) * H;
    const linha = (arr, cls) => arr.length > 1 ? pol(arr.filter(p => p[0] <= max).map(p => [X(p[0]), Y(p[1])]), cls) : '';
    const marcas = (max === 10 ? [1, 2, 5, 10] : [1, 2, 5, 10, 30]).map(a => `<line x1="${X(a).toFixed(1)}" x2="${X(a).toFixed(1)}" y1="${H}" y2="${H - 4}" class="tique"/>`).join('');
    return { svg: marcas + linha(ant || [], 'l-antes') + linha(hoje, 'l-macro'), sup: f(hi - folga, 2), inf: f(lo + folga, 2),
      ini: '', eixoX: (max === 10 ? [1, 2, 5, 10] : [1, 2, 5, 10, 30]).map(a => `<span style="left:${(Math.sqrt(a) / Math.sqrt(max) * (W - 40) / W * 100).toFixed(1)}%">${a}a</span>`).join(''),
      legenda: `<span><i class="i-macro"></i>hoje</span>${ant && ant.length ? `<span><i class="i-antes"></i>${esc(c.curva.rotuloAntes)}</span>` : ''}` };
  }

  function render(el, res) {
    el.innerHTML = res.cartoes.map(c => {
      const [cls, txt] = c.informativo ? ['t-neutro', 'Só aviso'] : tagDe(c.pontos);
      const g = c.curva ? svgCurva(c) : svgSerie(c);
      const fonte = c.url && /^https:\/\//.test(c.url) ? `<a class="fonte" href="${esc(c.url)}" target="_blank" rel="noopener" title="Fonte: ${esc(c.fonte)}${c.data ? ' · dado de ' + esc(data(c.data)) : ''}" aria-label="Fonte: ${esc(c.fonte)}">↗</a>` : '';
      return `<article class="c mc" title="${esc(c.titulo + ': ' + c.texto)}">
        <header class="ch"><span class="ct">${esc(c.titulo)}</span><span class="tag ${cls}" title="${c.informativo ? 'Aviso de risco: não entra na nota' : c.pontos == null ? 'Fora da nota' : c.pontos + ' pontos · peso ' + f(c.peso, c.peso % 1 ? 2 : 0)}">${txt}</span></header>
        <div class="mv"><span class="num">${esc(c.valor)}</span>${fonte}</div>
        <div class="mini msp"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">${g.svg}</svg>
          ${g.sup ? `<span class="eixo e-sup">${g.sup}</span><span class="eixo e-inf">${g.inf}</span>` : ''}
          ${g.ini ? `<span class="e-ini">${g.ini}</span>` : ''}${g.eixoX ? `<div class="e-x">${g.eixoX}</div>` : ''}${g.legenda ? `<div class="lg">${g.legenda}</div>` : ''}</div>
        <p class="tx mtx"><b>${esc(c.leitura)}.</b> ${esc(c.texto)}</p>
      </article>`;
    }).join('');
  }

  global.Macro = { avaliar, render, taxaNoPrazo };
})(typeof window !== 'undefined' ? window : globalThis);
