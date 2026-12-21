// Valuation intrínseco por fluxo de caixa descontado (DCF), para ações americanas:
//  - DCF reverso: que crescimento do fluxo de caixa livre o preço de hoje está pressupondo;
//  - três cenários (pessimista, base e otimista) com preço justo e margem de segurança.
// Taxa de desconto = Treasury de 10 anos (painel macro) + prêmio de risco de 5 p.p.
// Crescimento em duas fases: anos 1–5 na taxa do cenário, anos 6–10 convergindo para a perpetuidade.
(function (global) {
  'use strict';
  const F = global.Fundamentos;
  const f = (x, c = 1) => x == null || !isFinite(x) ? '—' : x.toLocaleString('pt-BR', { minimumFractionDigits: c, maximumFractionDigits: c });
  const pct = (x, c = 1) => x == null || !isFinite(x) ? '—' : (x < 0 ? '−' : '') + f(Math.abs(x) * 100, c) + '%';
  const esc = t => String(t == null ? '' : t).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const PREMIO = 0.05, PERPETUIDADE = 0.025;

  // Valor presente da empresa para um fluxo inicial, crescimento g (anos 1–5), taxa r e perpetuidade gT
  function valorEmpresa(fcf0, g, r, gT) {
    let fcf = fcf0, vp = 0;
    for (let ano = 1; ano <= 10; ano++) {
      const ga = ano <= 5 ? g : g + (gT - g) * (ano - 5) / 5;
      fcf *= 1 + ga;
      vp += fcf / Math.pow(1 + r, ano);
    }
    return vp + fcf * (1 + gT) / (r - gT) / Math.pow(1 + r, 10);
  }
  // Crescimento implícito: busca binária do g que iguala o valor presente ao valor da empresa no mercado
  function crescimentoImplicito(fcf0, ev, r, gT) {
    if (!(fcf0 > 0) || !(ev > 0)) return null;
    let a = -0.5, b = 2;
    if (valorEmpresa(fcf0, b, r, gT) < ev) return b;
    if (valorEmpresa(fcf0, a, r, gT) > ev) return a;
    for (let i = 0; i < 80; i++) { const m = (a + b) / 2; if (valorEmpresa(fcf0, m, r, gT) > ev) b = m; else a = m; }
    return (a + b) / 2;
  }
  // Crescimento anual composto da receita nos últimos n anos fiscais
  function cagr(serie, n) {
    if (!serie || serie.length < n + 1) return null;
    const ini = serie[serie.length - 1 - n].v, fim = serie[serie.length - 1].v;
    return ini > 0 && fim > 0 ? Math.pow(fim / ini, 1 / n) - 1 : null;
  }

  // Margem de fluxo de caixa livre de cada ano fiscal (caixa operacional − investimento, sobre a receita)
  function margensAnuais(slim, m) {
    if (!slim) return [];
    const L = F.Leitor(slim), fco = L.anual('fco'), capex = L.anual('capex'), perto = (a, b) => Math.abs(a - b) < 20 * 864e5;
    return m.anual.receita.slice(-5).map(r => {
      const o = fco.find(x => perto(x.e, r.e)), c = capex.find(x => perto(x.e, r.e));
      return o && r.v > 0 ? (o.v - (c ? c.v : 0)) / r.v : null;
    }).filter(x => x != null);
  }
  const mediana = a => { const b = [...a].sort((x, y) => x - y); return b.length ? b[b.length >> 1] : null; };

  // m: métricas de Fundamentos.calcular; dez: Treasury 10 anos em %; ajustes: { r, g, gT } escolhidos na tela;
  // ctx: { slim, semis } — em semicondutores de margem muito instável, margem e crescimento são normalizados pelo ciclo
  function calcular(m, dez, ajustes = {}, ctx = {}) {
    if (!m || !m.valorMercado || !(m.receita > 0)) return { erro: 'Sem valor de mercado ou receita para o cálculo.' };
    const r = ajustes.r ?? ((dez != null ? dez / 100 : 0.045) + PREMIO), gT = ajustes.gT ?? PERPETUIDADE;
    const acoes = m.acoes, ev = m.ev, divLiq = m.dividaLiq || 0;
    const margemAtual = m.fcl != null ? m.fcl / m.receita : null;
    // Margem normalizada: nunca acima da média entre a atual e a mediana de 5 anos; em setor cíclico, a mediana de 5 anos
    const mh = margensAnuais(ctx.slim, m), med = mh.length >= 3 ? mediana(mh) : null;
    // Cíclico: em semicondutores, margem de caixa que oscilou mais de 35 p.p. em 5 anos ou ficou negativa em algum ano
    ctx = { ...ctx, ciclico: ctx.semis && mh.length >= 3 && (Math.max(...mh) - Math.min(...mh) > 0.35 || Math.min(...mh) < 0) };
    const margem = margemAtual == null ? null : med == null ? margemAtual : ctx.ciclico ? Math.min(margemAtual, med) : Math.min(margemAtual, (margemAtual + med) / 2);
    const fclNorm = margem != null ? margem * m.receita : null;
    const c3 = cagr(m.anual.receita, 3), c5 = cagr(m.anual.receita, 5);
    // Referência de crescimento: o menor entre 3 e 5 anos, limitado a 35% (20% em setor cíclico): ritmos maiores raramente duram uma década
    const teto = ctx.ciclico ? 0.2 : 0.35, hist = [c3, c5].filter(x => x != null);
    const ref = hist.length ? Math.min(teto, ...hist) : m.crescReceita != null ? Math.min(teto, m.crescReceita) : null;
    const impl = fclNorm > 0 ? crescimentoImplicito(fclNorm, ev, r, gT) : null;
    // Cenário base: metade da média entre o crescimento recente e a referência (regressão à média), no máximo 25%; em cíclico, metade da referência
    const recente = m.crescReceita != null ? Math.min(0.6, m.crescReceita) : ref;
    const base = ajustes.g ?? (ctx.ciclico ? Math.max(0, (ref ?? 0.05) * 0.5) : Math.max(0, Math.min(0.25, ((recente ?? 0.05) + (ref ?? 0.05)) / 2 * 0.5)));
    const cenario = (nome, g, mfator) => {
      if (margem == null || margem <= 0) return { nome, g, preco: null };
      const fcf0 = m.receita * margem * mfator;
      const eq = valorEmpresa(fcf0, g, r, gT) - divLiq;
      return { nome, g, margem: margem * mfator, preco: eq / acoes };
    };
    const cen = [cenario('Pessimista', Math.max(-0.05, base - 0.1), 0.8), cenario('Base', base, 1), cenario('Otimista', base + 0.1, 1.1)];
    const precoAtual = m.valorMercado / acoes;
    cen.forEach(c => { if (c.preco != null) c.margemSeg = c.preco / precoAtual - 1; });
    return { r, gT, impl, ref, c3, c5, margem, margemAtual, margemMed: med, ciclico: !!ctx.ciclico, base, cenarios: cen, precoAtual, fcl: m.fcl, fclNorm, ev };
  }

  function criterio(v) {
    if (!v || v.erro) return null;
    const c = criterioBase(v); v.ponto = c; return c;
  }
  function criterioBase(v) {
    const leit = p => p == null ? 'Sem dado' : p >= 65 ? 'Favorável' : p >= 40 ? 'Neutro' : 'Desfavorável';
    let p = null, valor = '—';
    if (v.impl != null && v.ref != null) {
      const d = v.ref - v.impl;
      p = F.escala(d, [[-0.25, 10], [-0.1, 30], [0, 50], [0.05, 65], [0.15, 80]]);
      valor = `preço pressupõe ${pct(v.impl, 0)} ao ano; entregou ${pct(v.ref, 0)}`;
    } else if (!(v.fclNorm > 0)) valor = 'fluxo de caixa livre negativo';
    const pts = p == null ? null : Math.round(Math.max(0, Math.min(100, p)));
    return { nome: 'DCF reverso: crescimento pressuposto no preço', valor, pontos: pts, peso: 1, leitura: leit(pts), extra: true,
      nota: 'Crescimento anual do fluxo de caixa livre, por 5 anos e convergindo à perpetuidade até o 10º, que justifica o preço de hoje, comparado com o crescimento que a empresa entregou (menor entre 3 e 5 anos, limitado a 35%)' };
  }

  function cartao(v, moeda) {
    if (!v || v.erro) return '';
    const cor = x => x == null ? '' : x >= 0.15 ? 'c-alta' : x <= -0.15 ? 'c-baixa' : '';
    const linhas = v.cenarios.map(c => `<tr><td>${c.nome}</td><td class="num dir-t">${pct(c.g, 0)}</td><td class="num dir-t">${pct(c.margem, 0)}</td><td class="num dir-t">${c.preco == null ? '—' : moeda + ' ' + f(c.preco, 2)}</td><td class="num dir-t ${cor(c.margemSeg)}">${c.margemSeg == null ? '—' : (c.margemSeg >= 0 ? '+' : '') + pct(c.margemSeg, 0)}</td></tr>`).join('');
    return `<article class="c fc fc-larga" id="cartaoDcf"><header class="ch"><span class="ct">Valuation por fluxo de caixa (DCF)</span>${v.ponto ? `<span class="tag ${v.ponto.pontos == null ? 't-neutro' : v.ponto.pontos >= 65 ? 't-alta' : v.ponto.pontos <= 40 ? 't-baixa' : 't-neutro'}">${v.ponto.pontos == null ? 'Sem nota' : v.ponto.pontos + ' pts no pilar Valor'}</span>` : ''}</header>
      <div class="mv"><span class="num">Preço atual ${moeda} ${f(v.precoAtual, 2)} · ${v.impl == null ? 'DCF reverso indisponível (fluxo de caixa livre negativo)' : `O preço pressupõe ${pct(v.impl, 0)} ao ano por 5 anos · entregou ${pct(v.ref, 0)} (3a ${pct(v.c3, 0)} · 5a ${pct(v.c5, 0)})`}</span></div>
      <table class="ftab dcf"><thead><tr><th>Cenário</th><th class="dir-t">Cresc. 1–5a</th><th class="dir-t">Margem FCL</th><th class="dir-t">Preço justo</th><th class="dir-t">vs. preço</th></tr></thead><tbody>${linhas}</tbody></table>
      <div class="dcf-aj"><label>Desconto <input type="number" step="0.5" data-dcf="r" value="${f(v.r * 100, 1).replace(',', '.')}">%</label>
        <label>Crescimento base <input type="number" step="1" data-dcf="g" value="${f(v.base * 100, 0).replace(',', '.')}">%</label>
        <label>Perpetuidade <input type="number" step="0.5" data-dcf="gT" value="${f(v.gT * 100, 1).replace(',', '.')}">%</label>
        <span class="mut">Margem de caixa usada ${pct(v.margem, 0)} (12m ${pct(v.margemAtual, 0)}${v.margemMed != null ? `, mediana de 5 anos ${pct(v.margemMed, 0)}` : ''})${v.ciclico ? '; setor cíclico: margem e crescimento normalizados pelo ciclo' : ''}. Pessimista: −10 p.p. e margem 20% menor; otimista: +10 p.p. e margem 10% maior.</span></div></article>`;
  }

  global.Valuation = { calcular, criterio, cartao, crescimentoImplicito, valorEmpresa };
})(typeof window !== 'undefined' ? window : globalThis);
