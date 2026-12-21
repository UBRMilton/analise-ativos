// Ferramentas para empresas de tecnologia dos EUA (semicondutores, software e hardware):
// métricas do setor somadas aos pilares, ciclo do setor pelo índice de referência,
// valuation contra o próprio histórico e comparação com pares.
(function (global) {
  'use strict';
  const DIA = 864e5, ANO = 365 * DIA;
  const F = global.Fundamentos;
  const f = (x, c = 1) => x == null || !isFinite(x) ? '—' : x.toLocaleString('pt-BR', { minimumFractionDigits: c, maximumFractionDigits: c });
  const pct = (x, c = 1) => x == null || !isFinite(x) ? '—' : (x < 0 ? '−' : '') + f(Math.abs(x) * 100, c) + '%';
  const sinalPct = (x, c = 1) => x == null || !isFinite(x) ? '—' : (x > 0 ? '+' : x < 0 ? '−' : '') + f(Math.abs(x) * 100, c) + '%';
  const lim = (x, a = 0, b = 100) => Math.max(a, Math.min(b, x));
  const leituraDe = p => p == null ? 'Sem dado' : p >= 65 ? 'Favorável' : p >= 40 ? 'Neutro' : 'Desfavorável';
  const crit = (nome, valor, pontos, peso, nota) => { const p = pontos == null || !isFinite(pontos) ? null : Math.round(lim(pontos)); return { nome, valor, pontos: p, peso, leitura: leituraDe(p), nota, setor: true }; };
  const esc = t => String(t == null ? '' : t).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

  // ---------- Setor ----------
  const SEMI_EXTRA = ['LRCX', 'KLAC', 'ASML', 'AMAT', 'TER', 'ENTG'];
  const SETORES = {
    semis: { nome: 'Semicondutores', indice: '^SOX', nomeIndice: 'índice de semicondutores (SOX)', pares: ['NVDA', 'AMD', 'MU', 'AVGO', 'INTC', 'QCOM', 'MRVL'] },
    software: { nome: 'Software e internet', indice: 'IGV', nomeIndice: 'ETF de software (IGV)', pares: ['ANT', 'MSFT', 'GOOGL', 'META', 'ORCL', 'PLTR'] },
    hardware: { nome: 'Hardware e equipamentos', indice: '^NDX', nomeIndice: 'Nasdaq-100', pares: ['AAPL', 'DELL', 'HPQ', 'ANET', 'CSCO', 'SMCI'] },
  };
  function setorDe(sic, ticker) {
    if (SEMI_EXTRA.includes(ticker) || (sic >= 3670 && sic <= 3679)) return 'semis';
    if (sic >= 7370 && sic <= 7379) return 'software';
    if ((sic >= 3570 && sic <= 3579) || (sic >= 3660 && sic <= 3669) || sic === 3825) return 'hardware';
    return null;
  }

  // Os preços do Yahoo já vêm ajustados por desdobramentos, mas a quantidade de ações da SEC não:
  // saltos de 1,8× ou mais entre relatórios seguidos são tratados como desdobramento e aplicados para trás.
  function acoesAjustadas(hist) {
    if (!hist || !hist.length) return hist;
    const out = hist.map(x => [x[0], x[1]]);
    for (let i = out.length - 1; i > 0; i--) {
      const r = out[i][1] / out[i - 1][1];
      const fator = r >= 1.8 ? Math.round(r) : r <= 0.55 ? 1 / Math.round(1 / r) : 1;
      if (fator !== 1) for (let j = 0; j < i; j++) out[j][1] *= fator;
    }
    return out;
  }

  // ---------- Métricas do setor a partir do balanço ----------
  function metricas(slim, m) {
    const L = F.Leitor(slim), E = L.fim(); if (!E) return null;
    const E1 = E - ANO, t = g => L.ttm(g, E), t1 = g => L.ttm(g, E1, 16);
    const rec = t('receita'), rec1 = t1('receita');
    const pd = t('pd'), pd1 = t1('pd'), sbc = t('sbc'), gb = t('lucroBruto'), gb1 = t1('lucroBruto');
    const est = L.saldo('estoque', E, 6) ?? L.saldo('estoque', E, 40), est1 = L.saldo('estoque', E1, 16);
    const custo = t('custo') ?? (rec != null && gb != null ? rec - gb : null);
    // ações em circulação: capa do relatório agora e um ano antes
    let dilu = null;
    if (slim.acoesHist && slim.acoesHist.length > 1) {
      const h = acoesAjustadas(slim.acoesHist), agora = h[h.length - 1], alvo = Date.parse(agora[0]) - ANO;
      const antes = h.filter(x => Math.abs(Date.parse(x[0]) - alvo) <= 75 * DIA).pop();
      if (antes) dilu = agora[1] / antes[1] - 1;
    }
    if (dilu == null) { const a = L.tri('acoesDil', E), a1 = L.tri('acoesDil', E1, 16); if (a && a1) dilu = a / a1 - 1; }
    const crescRec = rec != null && rec1 > 0 ? rec / rec1 - 1 : null;
    const margemFcl = m && m.fcl != null && rec > 0 ? m.fcl / rec : null;
    return {
      crescRec, margemFcl, regra40: crescRec != null && margemFcl != null ? crescRec + margemFcl : null,
      pdIntens: pd != null && rec > 0 ? pd / rec : null, pdCresc: pd != null && pd1 > 0 ? pd / pd1 - 1 : null,
      margemBruta: gb != null && rec > 0 ? gb / rec : null, margemBruta1: gb1 != null && rec1 > 0 ? gb1 / rec1 : null,
      sbcRec: sbc != null && rec > 0 ? sbc / rec : null, diluicao: dilu,
      diasEstoque: est != null && custo > 0 ? est / custo * 365 : null,
      estoqueVsReceita: est != null && est1 > 0 && crescRec != null ? (est / est1 - 1) - crescRec : null,
      crescEstoque: est != null && est1 > 0 ? est / est1 - 1 : null,
    };
  }

  // ---------- Valuation contra o próprio histórico (preço/receita e P/L a cada trimestre, 5 anos) ----------
  function historicoValuation(slim, cd, precoAtual, m) {
    if (!cd || !slim.acoesHist || !slim.acoesHist.length) return null;
    const L = F.Leitor(slim), E = L.fim(); if (!E) return null;
    const pontos = [], ah = acoesAjustadas(slim.acoesHist);
    let e = E;
    for (let k = 0; k < 21 && e > E - 5.3 * ANO; k++) {
      const rec = L.ttm('receita', e, 16), luc = L.ttm('lucro', e, 16), gb = L.ttm('lucroBruto', e, 16);
      const sh = ah.filter(x => Date.parse(x[0]) <= e + 75 * DIA).pop();
      const alvo = e / 1000; let i = -1; for (let j = 0; j < cd.t.length; j++) { if (cd.t[j] <= alvo + 86400) i = j; else break; }
      if (rec > 0 && sh && i >= 0) pontos.push({ e, ps: cd.c[i] * sh[1] / rec, pl: luc > 0 ? cd.c[i] * sh[1] / luc : null, mb: gb != null ? gb / rec : null });
      e = L.fimAnterior(e);
    }
    if (pontos.length < 8 || !m || !m.valorMercado || !(m.receita > 0)) return null;
    const ps = m.valorMercado / m.receita, pl = m.lucro > 0 ? m.valorMercado / m.lucro : null;
    const pctl = (v, arr) => arr.length ? arr.filter(x => x < v).length / arr.length : null;
    const psH = pontos.map(p => p.ps), plH = pontos.map(p => p.pl).filter(x => x != null);
    const mbH = pontos.map(p => p.mb).filter(x => x != null), mb = mbH.length ? mbH[0] : null;
    return { pontos: pontos.reverse(), ps, pl, psPct: pctl(ps, psH), plPct: pl != null && plH.length >= 8 ? pctl(pl, plH) : null,
      mbPct: mb != null && mbH.length >= 8 ? pctl(mb, mbH.slice(1)) : null,
      psMed: [...psH].sort((a, b) => a - b)[psH.length >> 1], plMed: plH.length ? [...plH].sort((a, b) => a - b)[plH.length >> 1] : null };
  }

  // ---------- Ciclo do setor e força relativa ----------
  function sma(arr, n) { if (arr.length < n) return null; let s = 0; for (let i = arr.length - n; i < arr.length; i++) s += arr[i]; return s / n; }
  function ciclo(idx, cd) {
    if (!idx || idx.c.length < 210) return null;
    const c = idx.c, n = c.length, mm200 = sma(c, 200), r6 = c[n - 1] / c[n - 127] - 1, r1 = c[n - 1] / c[n - 22] - 1;
    let rs = null;
    if (cd && cd.c.length > 127) rs = (cd.c[cd.c.length - 1] / cd.c[cd.c.length - 127] - 1) - r6;
    return { ultimo: c[n - 1], mm200, acima: c[n - 1] > mm200, dist: c[n - 1] / mm200 - 1, r6, r1, rs };
  }

  // ---------- Critérios que entram nos pilares ----------
  function criterios(tec, hist, cic, setor) {
    const S = SETORES[setor], out = { valor: [], qualidade: [], saude: [], tendencia: [] };
    if (hist) {
      out.valor.push(crit('Preço / receita contra o próprio histórico', `${f(hist.ps, 1)}× · mais caro que ${f(hist.psPct * 100, 0)}% dos últimos 5 anos`, 80 - 60 * hist.psPct, 1,
        'Compara o múltiplo atual com o da própria empresa nos últimos 20 trimestres: corrige o viés das faixas fixas contra empresas de crescimento'));
      if (hist.plPct != null) {
        // Em fabricantes cíclicos (memória, equipamentos), P/L baixo com margem no pico costuma ser armadilha: o lucro está no topo do ciclo
        const pico = setor === 'semis' && hist.mbPct != null && hist.mbPct >= 0.85;
        out.valor.push(crit('P/L contra o próprio histórico', `${f(hist.pl, 1)}× · mais caro que ${f(hist.plPct * 100, 0)}% dos últimos 5 anos${pico ? ' · margem no pico do ciclo' : ''}`,
          pico ? Math.min(55, 80 - 60 * hist.plPct) : 80 - 60 * hist.plPct, pico ? 0.5 : 1,
          pico ? 'Margem bruta entre as maiores dos últimos 5 anos: em empresas cíclicas, P/L baixo no pico do ciclo costuma ser armadilha, por isso o critério vale no máximo 55 e meio peso' : ''));
      }
    }
    if (tec) {
      out.qualidade.push(crit('Regra dos 40 (crescimento + margem de caixa)', tec.regra40 == null ? '—' : `${f(tec.regra40 * 100, 0)} (${sinalPct(tec.crescRec, 0)} + ${pct(tec.margemFcl, 0)})`,
        F.escala(tec.regra40, [[0, 15], [0.2, 35], [0.4, 60], [0.6, 75], [0.8, 88]]), 1, 'Crescimento da receita mais margem de fluxo de caixa livre: 40 ou mais indica crescimento com eficiência'));
      out.qualidade.push(crit('Margem bruta: 12 meses contra 12 anteriores', tec.margemBruta == null ? '—' : `${pct(tec.margemBruta)} (${tec.margemBruta1 == null ? '—' : (tec.margemBruta >= tec.margemBruta1 ? '+' : '−') + f(Math.abs(tec.margemBruta - tec.margemBruta1) * 100, 1) + ' p.p.'})`,
        tec.margemBruta1 == null ? null : F.escala(tec.margemBruta - tec.margemBruta1, [[-0.08, 20], [-0.02, 40], [0, 52], [0.02, 62], [0.06, 78]]), 0.75, 'Poder de preço; em semicondutores, margem bruta caindo costuma antecipar a virada do ciclo'));
      out.qualidade.push(crit('Intensidade de P&D', tec.pdIntens == null ? '—' : `${pct(tec.pdIntens)} da receita${tec.pdCresc != null ? ` · ${sinalPct(tec.pdCresc, 0)} em 12m` : ''}`,
        tec.pdIntens == null ? null : F.escala(tec.pdIntens, [[0.03, 40], [0.08, 55], [0.15, 65], [0.3, 60], [0.5, 45]]), 0.5,
        'Empresas que investem mais em pesquisa tendem a ter retornos futuros melhores (Chan, Lakonishok e Sougiannis, 2001); gasto extremo sem receita pesa contra'));
      if (tec.estoqueVsReceita != null) out.saude.push(crit('Estoques contra receita (12m)', `estoque ${sinalPct(tec.crescEstoque, 0)} · receita ${sinalPct(tec.crescRec, 0)}${tec.diasEstoque ? ` · ${f(tec.diasEstoque, 0)} dias` : ''}`,
        F.escala(tec.estoqueVsReceita, [[-0.3, 75], [0, 58], [0.15, 40], [0.4, 22], [0.8, 10]]), 1,
        'Estoque crescendo mais que a receita antecipa margens e lucros menores (Thomas e Zhang, 2002); é o primeiro sinal de excesso no ciclo de chips'));
      out.saude.push(crit('Diluição: ações em circulação em 12 meses', tec.diluicao == null ? '—' : sinalPct(tec.diluicao, 1) + (tec.sbcRec != null ? ` · remuneração em ações ${pct(tec.sbcRec)} da receita` : ''),
        F.escala(tec.diluicao, [[-0.03, 78], [0, 62], [0.02, 45], [0.05, 25], [0.1, 10]]), 0.75,
        'Emissão líquida de ações prevê retornos piores e recompra, melhores (Pontiff e Woodgate, 2008)'));
    }
    if (cic) {
      out.tendencia.push(crit(`Ciclo do setor (${S.nomeIndice})`, `${cic.acima ? 'acima' : 'abaixo'} da MM200 (${sinalPct(cic.dist, 0)}) · ${sinalPct(cic.r6, 0)} em 6m`,
        (cic.acima ? 60 : 35) + lim(cic.r6 * 60, -15, 15), 1, 'Setores que vêm subindo tendem a continuar nos meses seguintes (momento de indústria, Moskowitz e Grinblatt, 1999)'));
      if (cic.rs != null) out.tendencia.push(crit('Força relativa contra o setor (6m)', `${sinalPct(cic.rs, 0)} contra o índice`, F.escala(cic.rs, [[-0.3, 15], [-0.1, 35], [0, 50], [0.1, 65], [0.3, 85]]), 1));
    }
    return out;
  }

  // ---------- Tela: ciclo do setor, valuation histórico e métricas ----------
  const W = 300, H = 70;
  function linhaSvg(vals, extra) {
    const v = vals.filter(x => x != null && isFinite(x)); if (v.length < 2) return '';
    let lo = Math.min(...v, ...(extra || [])), hi = Math.max(...v, ...(extra || [])); const fo = (hi - lo || 1) * 0.08; lo -= fo; hi += fo;
    const X = i => i / (vals.length - 1) * (W - 40), Y = x => H - (x - lo) / (hi - lo) * H;
    return { pol: vals.map((x, i) => x == null ? null : `${X(i).toFixed(1)},${Y(x).toFixed(1)}`).filter(Boolean).join(' '), Y, X, lo: lo + fo, hi: hi - fo };
  }
  function cartaoCiclo(cic, idx, setor) {
    const S = SETORES[setor];
    if (!cic) return `<article class="c fc"><header class="ch"><span class="ct">Ciclo do setor</span></header><p class="tx mtx">Índice do setor indisponível agora.</p></article>`;
    const n = 260, c = idx.c.slice(-n), mm = c.map((_, i) => { const k = idx.c.length - n + i; return k >= 199 ? sma(idx.c.slice(0, k + 1), 200) : null; });
    const g = linhaSvg(c, mm.filter(Boolean));
    const mmPol = mm.map((x, i) => x == null ? null : `${g.X(i).toFixed(1)},${g.Y(x).toFixed(1)}`).filter(Boolean).join(' ');
    const p = (cic.acima ? 60 : 35) + lim(cic.r6 * 60, -15, 15);
    const tag = p >= 60 ? ['t-alta', 'Setor em alta'] : p <= 40 ? ['t-baixa', 'Setor em baixa'] : ['t-neutro', 'Setor neutro'];
    return `<article class="c fc"><header class="ch"><span class="ct">Ciclo · ${esc(S.nomeIndice)}</span><span class="tag ${tag[0]}">${tag[1]}</span></header>
      <div class="mv"><span class="num">${f(cic.ultimo, 0)} · ${sinalPct(cic.r6, 0)} em 6m · ${sinalPct(cic.r1, 0)} em 1m</span></div>
      <div class="mini msp"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true"><polyline class="l-antes" points="${mmPol}"/><polyline class="l-macro" points="${g.pol}"/></svg>
        <span class="eixo e-sup">${f(g.hi, 0)}</span><span class="eixo e-inf">${f(g.lo, 0)}</span><div class="lg"><span><i class="i-macro"></i>índice</span><span><i class="i-antes"></i>MM200</span></div></div>
      <p class="tx mtx">${cic.acima ? 'O setor está acima da média de 200 dias: ciclo de alta em curso.' : 'O setor está abaixo da média de 200 dias: ciclo de baixa ou correção.'}${cic.rs != null ? ` Esta ação ${cic.rs >= 0 ? 'vai melhor' : 'vai pior'} que o setor em 6 meses (${sinalPct(cic.rs, 0)}).` : ''}</p></article>`;
  }
  function cartaoValuation(hist, moeda) {
    if (!hist) return `<article class="c fc"><header class="ch"><span class="ct">Valuation contra o histórico</span></header><p class="tx mtx">Histórico curto demais (menos de 8 trimestres com balanço).</p></article>`;
    const vals = hist.pontos.map(p => p.ps).concat([hist.ps]);
    const g = linhaSvg(vals, [hist.psMed]);
    const yMed = g.Y(hist.psMed).toFixed(1), ux = (W - 40).toFixed(1), uy = g.Y(hist.ps).toFixed(1);
    const tag = hist.psPct <= 0.35 ? ['t-alta', 'Abaixo do usual'] : hist.psPct >= 0.75 ? ['t-baixa', 'Acima do usual'] : ['t-neutro', 'Na faixa usual'];
    const ano = e => new Date(e).getUTCFullYear();
    return `<article class="c fc"><header class="ch"><span class="ct">Valuation contra o histórico</span><span class="tag ${tag[0]}">${tag[1]}</span></header>
      <div class="mv"><span class="num">P/receita ${f(hist.ps, 1)}× · mediana 5a ${f(hist.psMed, 1)}×${hist.pl ? ` · P/L ${f(hist.pl, 1)}×` : ''}</span></div>
      <div class="mini msp"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true"><line x1="0" x2="${ux}" y1="${yMed}" y2="${yMed}"/><polyline class="l-macro" points="${g.pol}"/><circle cx="${ux}" cy="${uy}" r="2.6" class="p-macro"/></svg>
        <span class="eixo e-sup">${f(g.hi, 1)}×</span><span class="eixo e-inf">${f(g.lo, 1)}×</span><span class="e-ini">${ano(hist.pontos[0].e)}</span></div>
      <p class="tx mtx">Preço sobre receita a cada trimestre desde ${ano(hist.pontos[0].e)}; a linha tracejada é a mediana. Hoje está mais caro que ${f(hist.psPct * 100, 0)}% desse período${hist.plPct != null ? `; no P/L, ${f(hist.plPct * 100, 0)}%` : ''}.</p></article>`;
  }

  // Comparação com pares: linhas já calculadas pelo app
  function tabelaPares(linhas, atual) {
    const cor = (v, bom, ruim, inverso) => v == null ? '' : (inverso ? v <= bom : v >= bom) ? 'c-alta' : (inverso ? v >= ruim : v <= ruim) ? 'c-baixa' : '';
    const cel = (txt, cls) => `<td class="dir-t num ${cls || ''}">${txt}</td>`;
    return `<table class="t pares"><thead><tr><th>Ativo</th><th class="dir-t">Receita 12m</th><th class="dir-t">Margem bruta</th><th class="dir-t">Margem op.</th><th class="dir-t">Regra 40</th><th class="dir-t">P/L</th><th class="dir-t">EV/receita</th><th class="dir-t" title="Percentil do preço/receita nos últimos 5 anos">P/receita vs 5a</th><th class="dir-t">P&amp;D</th><th class="dir-t">Diluição 12m</th><th class="dir-t">Nota B&amp;H</th></tr></thead><tbody>
      ${linhas.map(l => l.erro ? `<tr><td>${esc(l.ticker)}</td><td colspan="10" class="mut">${esc(l.erro)}</td></tr>` : `<tr${l.ticker === atual ? ' class="atual"' : ''}>
        <td><button type="button" class="lnk" data-par="${esc(l.ticker)}">${esc(l.ticker)}</button></td>
        ${cel(sinalPct(l.crescRec, 0), cor(l.crescRec, 0.15, 0))}${cel(pct(l.margemBruta, 0))}${cel(pct(l.margemOp, 0), cor(l.margemOp, 0.25, 0.05))}
        ${cel(l.regra40 == null ? '—' : f(l.regra40 * 100, 0), cor(l.regra40, 0.4, 0.2))}${cel(l.pl ? f(l.pl, 1) + '×' : '—')}${cel(l.evRec ? f(l.evRec, 1) + '×' : '—')}
        ${cel(l.psPct == null ? '—' : f(l.psPct * 100, 0) + '%', cor(l.psPct, 0.35, 0.75, true))}${cel(pct(l.pdIntens, 0))}${cel(sinalPct(l.diluicao, 1), cor(l.diluicao, 0, 0.03, true))}
        ${cel(l.nota == null ? '—' : l.nota, l.nota == null ? '' : l.nota >= 65 ? 'c-alta' : l.nota < 40 ? 'c-baixa' : '')}</tr>`).join('')}
      </tbody></table>`;
  }
  function render(el, cab, a, moeda) {
    const S = SETORES[a.setor];
    cab.innerHTML = `<span class="ct">${esc(S.nome)} · ferramentas do setor</span><span class="mut">métricas do setor já somadas aos pilares da nota · referência: ${esc(S.nomeIndice)}</span>`;
    const tec = a.tec || {};
    const linhas = a.criteriosLista.map(c => `<tr title="${esc((c.nota ? c.nota + '. ' : '') + (c.pontos == null ? 'Fora da nota' : c.pontos + ' pontos · peso ' + c.peso + ' · pilar ' + c.pilar))}"><td>${esc(c.nome.replace(/ \(.*\)$/, ''))}</td><td class="num dir-t">${esc(c.valor)}</td><td class="dir-t num ${c.pontos == null ? 'mut' : c.pontos >= 65 ? 'c-alta' : c.pontos <= 40 ? 'c-baixa' : 'c-neutro'}">${c.pontos == null ? '—' : c.pontos}</td></tr>`).join('');
    el.innerHTML = cartaoCiclo(a.ciclo, a.indice, a.setor) + cartaoValuation(a.hist, moeda)
      + `<article class="c fc fc-larga"><header class="ch"><span class="ct">Métricas do setor</span><span class="mut" style="font-size:10.5px">passe o mouse para ver a fonte de cada uma</span></header><table class="ftab"><tbody>${linhas}</tbody></table></article>`
      + `<article class="c fc fc-total"><header class="ch"><span class="ct">Comparação com pares</span>
          <span class="pares-ctl"><input id="paresLista" value="${esc(a.pares.join(', '))}" aria-label="Tickers para comparar"><button type="button" class="btn" id="paresCarregar">Comparar</button></span></header>
          <div id="paresTabela" class="pares-rolagem"><p class="mut" style="font-size:11.5px;margin:4px 0">Carrega os balanços de cada par na SEC (alguns segundos por empresa). Toque em "Comparar".</p></div></article>`;
  }

  global.Tecnologia = { SETORES, setorDe, metricas, historicoValuation, ciclo, criterios, render, tabelaPares };
})(typeof window !== 'undefined' ? window : globalThis);
