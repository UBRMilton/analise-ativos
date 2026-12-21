// Fundamentos de empresas americanas a partir dos balanços entregues à SEC (XBRL "companyfacts").
// Gera os pilares Valor, Qualidade e Saúde financeira, as travas de fundamentos e os dados do
// último resultado. Todas as contas são feitas aqui, de forma determinística; nenhuma IA calcula.
(function (global) {
  'use strict';
  const DIA = 864e5, ANO = 365 * DIA;
  const ms = iso => Date.parse(iso + 'T12:00:00Z');
  const lim = (x, a = 0, b = 100) => Math.max(a, Math.min(b, x));
  const f = (x, c = 1) => x == null || !isFinite(x) ? '—' : x.toLocaleString('pt-BR', { minimumFractionDigits: c, maximumFractionDigits: c });
  const pct = (x, c = 1) => x == null || !isFinite(x) ? '—' : f(x * 100, c) + '%';
  const vezes = (x, c = 1) => x == null || !isFinite(x) ? '—' : f(x, c) + '×';
  function bi(x) {
    if (x == null || !isFinite(x)) return '—';
    const a = Math.abs(x);
    return a >= 1e12 ? f(x / 1e12, 2) + ' tri' : a >= 1e9 ? f(x / 1e9, 1) + ' bi' : f(x / 1e6, 0) + ' mi';
  }

  // ---------- Conceitos usados (nomes da taxonomia US-GAAP, em ordem de preferência) ----------
  const FLUXO = {
    receita: ['RevenueFromContractWithCustomerExcludingAssessedTax', 'Revenues', 'SalesRevenueNet', 'RevenueFromContractWithCustomerIncludingAssessedTax'],
    lucroBruto: ['GrossProfit'],
    ebit: ['OperatingIncomeLoss'],
    lucro: ['NetIncomeLoss', 'ProfitLoss', 'NetIncomeLossAvailableToCommonStockholdersBasic'],
    antesIR: ['IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest', 'IncomeLossFromContinuingOperationsBeforeIncomeTaxesMinorityInterestAndIncomeLossFromEquityMethodInvestments'],
    ir: ['IncomeTaxExpenseBenefit'],
    fco: ['NetCashProvidedByUsedInOperatingActivities', 'NetCashProvidedByUsedInOperatingActivitiesContinuingOperations'],
    capex: ['PaymentsToAcquirePropertyPlantAndEquipment', 'PaymentsToAcquireProductiveAssets'],
    da: ['DepreciationDepletionAndAmortization', 'DepreciationAmortizationAndAccretionNet', 'DepreciationAndAmortization'],
    depreciacao: ['Depreciation', 'OtherDepreciationAndAmortization'],
    amortizacao: ['AmortizationOfIntangibleAssets'],
    juros: ['InterestExpense', 'InterestExpenseNonoperating', 'InterestExpenseDebt'],
    acoesDil: ['WeightedAverageNumberOfDilutedSharesOutstanding'],
    pd: ['ResearchAndDevelopmentExpense', 'ResearchAndDevelopmentExpenseExcludingAcquiredInProcessCost'],
    sbc: ['ShareBasedCompensation', 'AllocatedShareBasedCompensationExpense'],
    custo: ['CostOfRevenue', 'CostOfGoodsAndServicesSold'],
  };
  const SALDO = {
    ativo: ['Assets'],
    passivo: ['Liabilities'],
    pl: ['StockholdersEquity', 'StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest'],
    ativoCirc: ['AssetsCurrent'],
    passivoCirc: ['LiabilitiesCurrent'],
    caixa: ['CashAndCashEquivalentsAtCarryingValue', 'CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents'],
    aplicacoes: ['MarketableSecuritiesCurrent', 'DebtSecuritiesCurrent', 'ShortTermInvestments', 'AvailableForSaleSecuritiesDebtSecuritiesCurrent'],
    dividaLP: ['LongTermDebtNoncurrent'],
    dividaTotal: ['LongTermDebt'],
    dividaCirc: ['LongTermDebtCurrent', 'DebtCurrent'],
    emprestimosCP: ['ShortTermBorrowings'],
    commercialPaper: ['CommercialPaper'],
    acoesTotal: ['SharesOutstandingCVM'],
    estoque: ['InventoryNet'],
  };
  const TODOS = [...new Set([...Object.values(FLUXO).flat(), ...Object.values(SALDO).flat()])];
  const FORMS = /^(10-K|10-Q|10-KT|10-QT)(\/A)?$/;

  // ---------- 1. Enxugar o companyfacts (alguns MB) para o que usamos (dezenas de KB) ----------
  function extrair(cf) {
    if (cf && cf.conceitos) return cf; // já enxuto (cache ou prévia)
    const g = (cf.facts || {})['us-gaap'];
    const out = { cik: cf.cik, nome: cf.entityName, conceitos: {}, acoes: null, ifrs: !g && !!(cf.facts || {})['ifrs-full'] };
    if (!g) return out;
    const corte = new Date(Date.now() - 8 * ANO).toISOString().slice(0, 10);
    for (const nome of TODOS) {
      const c = g[nome]; if (!c) continue;
      const arr = c.units.USD || c.units.shares; if (!arr) continue;
      const porPeriodo = new Map();
      for (const x of arr) {
        if (!FORMS.test(x.form || '') || x.end < corte) continue;
        const k = (x.start || '') + '|' + x.end, ant = porPeriodo.get(k);
        if (!ant || x.filed >= ant[3]) porPeriodo.set(k, [x.start || '', x.end, x.val, x.filed]);
      }
      if (porPeriodo.size) out.conceitos[nome] = [...porPeriodo.values()].sort((a, b) => a[1] < b[1] ? -1 : 1);
    }
    // Ações em circulação na capa do último relatório (soma as classes, como GOOGL A/B/C)
    const dei = ((cf.facts || {}).dei || {}).EntityCommonStockSharesOutstanding;
    if (dei && dei.units.shares) {
      const arr = dei.units.shares, fim = arr.reduce((m, x) => x.end > m ? x.end : m, '');
      const ultimos = arr.filter(x => x.end === fim), accn = ultimos.reduce((m, x) => x.filed > m.filed ? x : m).accn;
      out.acoes = { data: fim, qtd: ultimos.filter(x => x.accn === accn).reduce((a, x) => a + x.val, 0) };
      // Histórico da quantidade de ações (capa de cada relatório): base do valuation contra o próprio histórico
      const porFim = {};
      for (const x of arr) { const k = x.end; (porFim[k] = porFim[k] || {})[x.accn] = ((porFim[k] || {})[x.accn] || 0) + x.val; }
      out.acoesHist = Object.keys(porFim).sort().map(k => [k, Math.max(...Object.values(porFim[k]))]);
    }
    return out;
  }

  // ---------- 2. Leitura das séries ----------
  function serie(slim, nome) {
    return (slim.conceitos[nome] || []).map(([s, e, v]) => ({ s: s ? ms(s) : null, e: ms(e), v, dias: s ? (ms(e) - ms(s)) / DIA : 0 }));
  }
  const perto = (a, b, tol) => Math.abs(a - b) <= tol * DIA;
  // Valor acumulado de 12 meses terminando em E: balanço anual, ou anual + acumulado do ano − acumulado do ano anterior,
  // ou soma de quatro trimestres.
  function ttmSerie(lst, E, tol = 12) {
    const anual = lst.filter(x => x.dias >= 350 && x.dias <= 380);
    const a0 = anual.find(x => perto(x.e, E, tol)); if (a0) return a0.v;
    const A = anual.filter(x => x.e < E - tol * DIA).pop();
    if (A) {
      const Y = lst.find(x => x.s && perto(x.e, E, tol) && perto(x.s, A.e + DIA, tol) && x.dias < 350);
      const Yp = lst.find(x => x.s && perto(x.e, E - ANO, tol + 4) && perto(x.s, A.s, tol + 4) && x.dias < 350);
      if (Y && Yp) return A.v + Y.v - Yp.v;
    }
    const tri = lst.filter(x => x.dias >= 80 && x.dias <= 100);
    let fim = E, soma = 0;
    for (let i = 0; i < 4; i++) {
      const q = tri.find(x => perto(x.e, fim, tol)); if (!q) return null;
      soma += q.v; fim = q.s - DIA;
    }
    return soma;
  }
  function trimestreSerie(lst, E, tol = 12) { const q = lst.find(x => x.dias >= 80 && x.dias <= 100 && perto(x.e, E, tol)); return q ? q.v : null; }
  function saldoSerie(lst, E, tol = 6) { const x = lst.filter(y => !y.s && perto(y.e, E, tol)).pop(); return x ? x.v : null; }

  // Entre conceitos com valor para o mesmo período: na receita fica o maior (o conceito de contratos com clientes
  // pode excluir arrendamentos e juros); no resto, o primeiro da lista, pulando zeros quando outro conceito tem valor
  function escolher(grupo, vals) {
    const ok = vals.filter(v => v != null);
    if (!ok.length) return null;
    if (grupo === 'receita') return Math.max(...ok);
    return ok.find(v => v !== 0) ?? ok[0];
  }
  function Leitor(slim) {
    const cache = {};
    const s = nome => cache[nome] || (cache[nome] = serie(slim, nome));
    return {
      ttm(grupo, E, tol) { return escolher(grupo, FLUXO[grupo].map(n => ttmSerie(s(n), E, tol))); },
      tri(grupo, E, tol) { return escolher(grupo, FLUXO[grupo].map(n => trimestreSerie(s(n), E, tol))); },
      // Valor do trimestre terminando em E; o 4º trimestre sai do anual menos o acumulado de 9 meses
      trimestre(grupo, E, tol = 12) {
        const q = this.tri(grupo, E, tol); if (q != null) return q;
        for (const n of FLUXO[grupo]) {
          const lst = s(n), a = lst.find(x => x.dias >= 350 && x.dias <= 380 && perto(x.e, E, tol));
          if (!a) continue;
          const y = lst.find(x => x.dias >= 250 && x.dias <= 290 && perto(x.s, a.s, tol) && x.e < a.e);
          if (y) return a.v - y.v;
        }
        return null;
      },
      // Fim do trimestre anterior a E
      fimAnterior(E) {
        for (const n of [...FLUXO.receita, ...FLUXO.lucro]) {
          const q = s(n).find(x => x.dias >= 80 && x.dias <= 100 && perto(x.e, E, 12));
          if (q) return q.s - DIA;
        }
        return E - 91 * DIA;
      },
      saldo(grupo, E, tol) { for (const n of SALDO[grupo]) { const v = saldoSerie(s(n), E, tol); if (v != null) return v; } return null; },
      // Último fechamento de período com resultado divulgado
      fim() {
        let m = 0;
        for (const n of [...FLUXO.receita, ...FLUXO.lucro]) for (const x of s(n)) if (x.s && x.e > m) m = x.e;
        return m || null;
      },
      // Série anual juntando os conceitos (empresas trocam de nome de conceito ao longo dos anos)
      anual(grupo) {
        const porFim = new Map();
        for (const n of FLUXO[grupo]) {
          for (const x of s(n)) {
            if (x.dias < 350 || x.dias > 380) continue;
            const k = [...porFim.keys()].find(e => perto(e, x.e, 12));
            if (k == null) porFim.set(x.e, x.v);
          }
        }
        return [...porFim.entries()].sort((a, b) => a[0] - b[0]).map(([e, v]) => ({ e, v }));
      },
    };
  }

  // Balanço em E: dívida bruta, caixa, etc.
  function balanco(L, E, tol) {
    const sd = g => L.saldo(g, E, tol);
    const ativo = sd('ativo'); if (ativo == null) return null;
    const circ = sd('dividaCirc') || 0;
    let lp = sd('dividaLP');
    if (lp == null) { const t = sd('dividaTotal'); lp = t != null ? Math.max(0, t - circ) : 0; }
    const divida = lp + circ + (sd('emprestimosCP') || 0) + (sd('commercialPaper') || 0);
    const caixa = (sd('caixa') || 0) + (sd('aplicacoes') || 0);
    return { ativo, passivo: sd('passivo'), pl: sd('pl'), ativoCirc: sd('ativoCirc'), passivoCirc: sd('passivoCirc'), divida, dividaLP: lp, caixa };
  }

  // ---------- 3. Pontuação: interpolação entre pontos de referência [valor, pontos] ----------
  function escala(x, tabela) {
    if (x == null || !isFinite(x)) return null;
    if (x <= tabela[0][0]) return tabela[0][1];
    for (let i = 1; i < tabela.length; i++) {
      const [x0, p0] = tabela[i - 1], [x1, p1] = tabela[i];
      if (x <= x1) return p0 + (p1 - p0) * (x - x0) / (x1 - x0);
    }
    return tabela[tabela.length - 1][1];
  }
  const leituraDe = p => p == null ? 'Sem dado' : p >= 65 ? 'Favorável' : p >= 40 ? 'Neutro' : 'Desfavorável';
  function crit(nome, valor, pontos, peso = 1, nota = '') {
    const p = pontos == null ? null : Math.round(lim(pontos));
    return { nome, valor, pontos: p, peso, leitura: leituraDe(p), nota };
  }

  // ---------- 4. Cálculo ----------
  // slim: saída de extrair(); preco: último preço em US$; dividendos12m: US$ por ação pagos em 12 meses; sic: código do setor
  function calcular(slim, preco, dividendos12m, sic) {
    if (slim.ifrs) return { erro: 'Empresa estrangeira que reporta em IFRS: ainda não lida por este site.' };
    const L = Leitor(slim), E = L.fim();
    if (!E) return { erro: 'A SEC ainda não tem balanços desta empresa em XBRL: empresas recém-listadas passam a ter a partir do primeiro 10-Q.' };
    const E1 = E - ANO;
    const financeira = sic >= 6000 && sic <= 6411;
    const t = g => L.ttm(g, E), t1 = g => L.ttm(g, E1, 16);
    const receita = t('receita'), lucro = t('lucro'), ebit = t('ebit'), fco = t('fco'), capex = t('capex') || 0;
    let da = t('da'), daAprox = false;
    if (da == null) {
      const dep = t('depreciacao'), amo = t('amortizacao');
      if (dep != null || amo != null) da = (dep || 0) + (amo || 0);
      else { const an = L.anual('da').pop() || L.anual('depreciacao').pop(); if (an) { da = an.v; daAprox = true; } }
    }
    const juros = t('juros');
    const antesIR = t('antesIR'), ir = t('ir');
    const aliquota = antesIR > 0 && ir != null ? lim(ir / antesIR, 0, 0.35) : 0.21;
    const bal = balanco(L, E, 6) || balanco(L, E, 40);
    const bal1 = balanco(L, E1, 16);
    const ebitda = ebit != null ? ebit + (da || 0) : null;
    const fcl = fco != null ? fco - capex : null;
    const acoes = slim.acoes && slim.acoes.qtd;
    const valorMercado = preco && acoes ? preco * acoes : null;
    const dividaLiq = bal ? bal.divida - bal.caixa : null;
    const ev = valorMercado != null && dividaLiq != null ? valorMercado + dividaLiq : null;
    const capInvestido = bal && bal.pl != null ? bal.pl + bal.divida - bal.caixa : null;
    const m = {
      fim: new Date(E).toISOString().slice(0, 10), receita, lucro, ebit, ebitda, fco, fcl, da, daAprox, juros, aliquota,
      valorMercado, ev, dividaLiq, acoes, balanco: bal,
      pl: lucro > 0 && valorMercado ? valorMercado / lucro : null,
      pvp: bal && bal.pl > 0 && valorMercado ? valorMercado / bal.pl : null,
      ebitEv: ev > 0 && ebit != null ? ebit / ev : null,
      fclYield: valorMercado && fcl != null ? fcl / valorMercado : null,
      dy: preco && dividendos12m != null ? dividendos12m / preco : null,
      roe: bal && bal.pl > 0 && lucro != null ? lucro / bal.pl : null,
      roic: capInvestido > 0 && ebit != null ? ebit * (1 - aliquota) / capInvestido : null,
      margemLiq: receita > 0 && lucro != null ? lucro / receita : null,
      margemBruta: receita > 0 && t('lucroBruto') != null ? t('lucroBruto') / receita : null,
      dlEbitda: ebitda > 0 && dividaLiq != null ? dividaLiq / ebitda : null,
      cobertura: juros > 0 && ebit != null ? ebit / juros : null,
      liqCorrente: bal && bal.passivoCirc > 0 ? bal.ativoCirc / bal.passivoCirc : null,
      crescReceita: receita != null && t1('receita') > 0 ? receita / t1('receita') - 1 : null,
      crescLucro: lucro != null && t1('lucro') > 0 ? lucro / t1('lucro') - 1 : null,
      anual: { receita: L.anual('receita').slice(-6), lucro: L.anual('lucro').slice(-6) },
    };

    // Piotroski F-score: nove testes de 0 ou 1, comparando os 12 meses atuais com os 12 meses anteriores
    const r1 = t1('receita'), l1 = t1('lucro'), f1 = t1('fco'), gb1 = t1('lucroBruto'), gb = t('lucroBruto');
    const ac = L.tri('acoesDil', E) ?? L.saldo('acoesTotal', E, 40), ac1 = L.tri('acoesDil', E1, 16) ?? L.saldo('acoesTotal', E1, 40);
    const testes = [];
    if (bal && lucro != null && fco != null) {
      const roa = lucro / bal.ativo;
      testes.push(['Lucro positivo', lucro > 0], ['Caixa operacional positivo', fco > 0], ['Caixa operacional maior que o lucro', fco > lucro]);
      if (bal1 && l1 != null) testes.push(['ROA subindo', roa > l1 / bal1.ativo]);
      if (bal1) testes.push(['Alavancagem caindo', bal.dividaLP / bal.ativo <= bal1.dividaLP / bal1.ativo]);
      if (bal1 && bal.passivoCirc && bal1.passivoCirc) testes.push(['Liquidez corrente subindo', bal.ativoCirc / bal.passivoCirc > bal1.ativoCirc / bal1.passivoCirc]);
      if (ac && ac1) testes.push(['Sem emissão de ações', ac <= ac1 * 1.005]);
      if (gb != null && gb1 != null && receita && r1) testes.push(['Margem bruta subindo', gb / receita > gb1 / r1]);
      if (bal1 && receita && r1) testes.push(['Giro do ativo subindo', receita / bal.ativo > r1 / bal1.ativo]);
    }
    m.fscore = testes.length >= 7 ? testes.filter(x => x[1]).length : null;
    m.fscoreN = testes.length;
    // Com 7 ou 8 testes disponíveis, a pontuação é reescalada para a base 9
    const f9 = m.fscore != null ? m.fscore * 9 / m.fscoreN : null;
    m.fscoreTestes = testes;

    // Estabilidade do lucro: anos positivos nos últimos 5 balanços anuais e quantas vezes o lucro cresceu
    const anos = m.anual.lucro.slice(-5);
    let estab = null, estabTxt = '—';
    if (anos.length >= 3) {
      const pos = anos.filter(x => x.v > 0).length;
      let sobe = 0; for (let i = 1; i < anos.length; i++) if (anos[i].v > anos[i - 1].v) sobe++;
      estab = 20 + 60 * pos / anos.length + (sobe >= Math.ceil((anos.length - 1) * 0.75) ? 15 : 0);
      estabTxt = `${pos} de ${anos.length} anos`;
    }

    const valor = [
      crit('EBIT / valor da firma', pct(m.ebitEv), escala(m.ebitEv, [[0, 10], [0.015, 30], [0.03, 45], [0.05, 60], [0.07, 75], [0.1, 90]]), 2, 'Rendimento operacional sobre o valor da empresa, dívida incluída (Greenblatt)'),
      crit('P/L', m.pl ? vezes(m.pl) : lucro != null && lucro <= 0 ? 'prejuízo' : '—', lucro != null && lucro <= 0 ? 5 : escala(m.pl, [[10, 85], [15, 70], [20, 60], [30, 45], [45, 30], [70, 15]]), 1),
      crit('P/VP', vezes(m.pvp), escala(m.pvp, [[1.5, 80], [3, 65], [6, 50], [12, 35], [25, 20], [40, 10]]), 0.5, 'Pesa pouco: empresas de tecnologia têm poucos ativos físicos'),
      crit('FCL / valor de mercado', pct(m.fclYield), escala(m.fclYield, [[0, 10], [0.01, 30], [0.02, 45], [0.035, 60], [0.05, 75], [0.08, 90]]), 1),
      crit('Dividend yield', pct(m.dy), escala(m.dy, [[0, 45], [0.005, 50], [0.015, 55], [0.03, 65], [0.05, 75]]), 0.5),
    ];
    const qualidade = [
      crit('ROIC', pct(m.roic), escala(m.roic, [[0, 20], [0.06, 45], [0.1, 60], [0.15, 75], [0.25, 90]]), 1.5, 'Retorno sobre o capital investido, depois do imposto'),
      crit('ROE', pct(m.roe), escala(m.roe, [[0, 10], [0.05, 40], [0.1, 55], [0.15, 70], [0.25, 85]]), 1),
      crit('Margem líquida', pct(m.margemLiq), escala(m.margemLiq, [[0, 20], [0.03, 45], [0.08, 60], [0.15, 75], [0.25, 90]]), 1),
      crit('Crescimento da receita 12m', pct(m.crescReceita), escala(m.crescReceita, [[-0.2, 10], [-0.1, 25], [0, 45], [0.07, 58], [0.15, 70], [0.3, 85]]), 1),
      crit('Lucro estável em 5 anos', estabTxt, estab, 1),
      crit('Piotroski F-score', m.fscore != null ? `${m.fscore} de ${m.fscoreN}` : '—', f9 == null ? null : f9 >= 7.5 ? 90 : f9 >= 6.5 ? 75 : f9 >= 4.5 ? 55 : f9 >= 2.5 ? 35 : 10, 1),
    ];
    const caixaLiq = dividaLiq != null && dividaLiq <= 0;
    let saude = [
      crit('Dív. líquida / EBITDA', caixaLiq ? 'caixa líquido' : vezes(m.dlEbitda), caixaLiq ? 90 : ebitda != null && ebitda <= 0 && dividaLiq != null ? 10 : escala(m.dlEbitda, [[0, 90], [1, 80], [2, 65], [3, 45], [4, 30], [6, 10]]), 1.5),
      crit('EBIT / juros', m.cobertura ? vezes(m.cobertura) : juros ? '—' : 'sem juros relevantes', !juros || juros <= 0 ? (ebit > 0 ? 85 : null) : escala(m.cobertura, [[1.5, 15], [2, 35], [4, 55], [8, 75], [15, 90]]), 1),
      crit('Liquidez corrente', vezes(m.liqCorrente, 2), escala(m.liqCorrente, [[0.8, 20], [1, 40], [1.2, 55], [1.5, 70], [2, 80]]), 1),
      crit('Caixa operacional 12m', fco != null ? bi(fco) + (lucro > 0 ? ` · ${f(fco / lucro * 100, 0)}% lucro` : '') : '—', fco == null ? null : fco <= 0 ? 15 : lucro > 0 && fco >= lucro ? 80 : 60, 1),
    ];
    const travas = [];
    if (financeira) {
      // Bancos e seguradoras: sem EBITDA nem dívida líquida (modelo próprio ainda por fazer)
      valor.splice(0, 1); valor.splice(2, 1);
      qualidade.splice(0, 1);
      saude = [];
    } else {
      travas.push({ nome: 'Dívida líquida / EBITDA até 4×', situacao: caixaLiq ? 'caixa líquido' : vezes(m.dlEbitda), acionada: !caixaLiq && (m.dlEbitda > 4 || (ebitda != null && ebitda <= 0 && dividaLiq > 0)) });
    }
    if (m.fscore != null) travas.push({ nome: 'Piotroski F-score acima de 2 (base 9)', situacao: `${m.fscore} de ${m.fscoreN}`, acionada: f9 < 2.5 });
    return { metricas: m, financeira, pilares: { valor: { criterios: valor }, qualidade: { criterios: qualidade }, saude: financeira ? { pendente: 'Bancos e seguradoras: modelo próprio na próxima etapa' } : { criterios: saude } }, travas };
  }

  // ---------- 5. Documentos entregues: último resultado e último balanço ----------
  function documentos(sub) {
    if (!sub || !sub.filings) return null;
    const r = sub.filings.recent, cik = String(+sub.cik);
    const link = i => `https://www.sec.gov/Archives/edgar/data/${cik}/${r.accessionNumber[i].replace(/-/g, '')}/${r.primaryDocument[i]}`;
    const pasta = i => `https://www.sec.gov/Archives/edgar/data/${cik}/${r.accessionNumber[i].replace(/-/g, '')}/`;
    let resultado = null, balanco = null;
    for (let i = 0; i < r.form.length && (!resultado || !balanco); i++) {
      if (!resultado && r.form[i] === '8-K' && /2\.02/.test(r.items[i] || '')) resultado = { data: r.filingDate[i], link: pasta(i) };
      if (!balanco && /^(10-K|10-Q)$/.test(r.form[i])) balanco = { form: r.form[i], data: r.filingDate[i], periodo: r.reportDate[i], link: link(i) };
    }
    // A SEC não informa a data do próximo resultado; estimamos ~91 dias depois do último.
    const proximo = resultado ? new Date(ms(resultado.data) + 91 * DIA).toISOString().slice(0, 10) : null;
    return { sic: +sub.sic || null, setor: sub.sicDescription || '', resultado, balanco, proximoEstimado: proximo };
  }

  // ---------- 6. Tela ----------
  const esc = t => String(t == null ? '' : t).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const dataBR = iso => iso ? new Date(iso + 'T12:00:00').toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit' }) : '—';
  const corDe = p => p == null ? 'mut' : p >= 65 ? 'c-alta' : p <= 40 ? 'c-baixa' : 'c-neutro';
  function colunas(m) {
    const rec = m.anual.receita, luc = m.anual.lucro;
    if (!rec.length) return '<p class="mut" style="font-size:11px">Sem série anual.</p>';
    const anos = rec.map(r => ({ e: r.e, r: r.v, l: (luc.find(x => Math.abs(x.e - r.e) < 20 * DIA) || {}).v }));
    anos.push({ e: null, r: m.receita, l: m.lucro, ttm: true });
    const max = Math.max(...anos.map(a => Math.max(a.r || 0, a.l || 0))), min = Math.min(0, ...anos.map(a => a.l || 0));
    const W = 300, H = 92, bw = W / anos.length, Y = v => H - (v - min) / (max - min || 1) * H;
    let svg = `<line x1="0" x2="${W}" y1="${Y(0).toFixed(1)}" y2="${Y(0).toFixed(1)}" class="base"/>`;
    anos.forEach((a, i) => {
      const x = i * bw + bw * 0.14, w = bw * 0.34;
      if (a.r != null) svg += `<rect x="${x.toFixed(1)}" y="${Y(Math.max(a.r, 0)).toFixed(1)}" width="${w.toFixed(1)}" height="${Math.abs(Y(a.r) - Y(0)).toFixed(1)}" class="b-rec${a.ttm ? ' ttm' : ''}"><title>Receita ${a.ttm ? '12 meses' : new Date(a.e).getUTCFullYear()}: ${bi(a.r)}</title></rect>`;
      if (a.l != null) svg += `<rect x="${(x + w + 1).toFixed(1)}" y="${Y(Math.max(a.l, 0)).toFixed(1)}" width="${w.toFixed(1)}" height="${Math.abs(Y(a.l) - Y(0)).toFixed(1)}" class="b-luc${a.ttm ? ' ttm' : ''}"><title>Lucro ${a.ttm ? '12 meses' : new Date(a.e).getUTCFullYear()}: ${bi(a.l)}</title></rect>`;
    });
    const rot = anos.map((a, i) => `<span style="left:${((i + 0.5) / anos.length * 100).toFixed(1)}%">${a.ttm ? '12m' : "'" + String(new Date(a.e).getUTCFullYear()).slice(2)}</span>`).join('');
    return `<div class="fcol"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">${svg}</svg><span class="eixo e-sup">${bi(max)}</span><div class="e-x">${rot}</div></div>
      <div class="lg fleg"><span><i class="i-rec"></i>receita</span><span><i class="i-luc"></i>lucro</span><span class="mut">ano fiscal</span></div>`;
  }
  // fund: saída de calcular() + docs; pilares: resultado.pilares do motor (com pontos e peso do perfil)
  function render(el, cab, fund, pilares) {
    const fonte = fund && fund.fonte || 'SEC', moeda = fund && fund.moeda || 'US$';
    if (!fund || fund.erro) { cab.innerHTML = '<span class="ct">Fundamentos</span><span class="mut">' + esc(fund ? fund.erro : 'indisponíveis') + '</span>'; el.innerHTML = ''; return; }
    const m = fund.metricas, d = fund.docs || {};
    const link = (u, t) => u && /^https:\/\/(www\.sec\.gov|www\.rad\.cvm\.gov\.br)\//.test(u) ? `<a href="${esc(u)}" target="_blank" rel="noopener">${t}</a>` : t;
    cab.innerHTML = `<span class="ct">Fundamentos · ${fonte}</span>
      <span class="mut">${d.balanco ? link(d.balanco.link, `${esc(d.balanco.form)} de ${dataBR(d.balanco.periodo || m.fim)}`) + ` (entregue em ${dataBR(d.balanco.data)})` : 'período até ' + dataBR(m.fim)}</span>
      ${d.resultado ? `<span class="mut">· último resultado: ${link(d.resultado.link, dataBR(d.resultado.data))}</span>` : ''}
      ${d.proximoEstimado ? `<span class="mut" title="${d.proximoConfirmado ? 'Data informada pela empresa (Yahoo Finance)' : fonte === 'SEC' ? 'Data estimada (consenso do Yahoo Finance ou 91 dias após o último resultado)' : 'Prazo legal de entrega do próximo ITR ou DFP'}">· próximo resultado: ${d.proximoConfirmado ? '' : '~'}${dataBR(d.proximoEstimado)} (${d.proximoConfirmado ? 'confirmado' : 'estimado'})</span>` : ''}
      ${m.valorMercado ? `<span class="mut">· valor de mercado ${moeda} ${bi(m.valorMercado)}</span>` : ''}${fund.nota ? `<span class="mut">· ${esc(fund.nota)}</span>` : ''}`;
    const card1 = `<article class="c fc"><header class="ch"><span class="ct">Receita e lucro</span><span class="mut" style="font-size:10.5px">${moeda}</span></header>
      <div class="mv"><span class="num">12m: ${bi(m.receita)} · lucro ${bi(m.lucro)}</span></div>${colunas(m)}
      <p class="tx mtx">Receita ${m.crescReceita != null ? (m.crescReceita >= 0 ? 'cresceu ' : 'caiu ') + pct(Math.abs(m.crescReceita), 0) : 'sem comparação'} e lucro ${m.crescLucro != null ? (m.crescLucro >= 0 ? 'cresceu ' : 'caiu ') + pct(Math.abs(m.crescLucro), 0) : 'sem comparação'} em 12 meses.${m.daAprox ? ' Depreciação estimada pelo último ano fiscal.' : ''}</p></article>`;
    const cards = ['valor', 'qualidade', 'saude'].map(k => {
      const p = pilares.find(x => x.chave === k); if (!p) return '';
      // critérios do setor e o DCF têm cartões próprios; aqui ficam os de balanço
      const crit = (p.criterios || []).filter(c => !c.setor && !c.extra);
      const linhas = crit.length ? crit.map(c => `<tr title="${esc((c.nota ? c.nota + '. ' : '') + (c.pontos == null ? 'Sem dado: fica fora da nota' : c.pontos + ' pontos · peso ' + c.peso))}"><td>${esc(c.nome)}</td><td class="num dir-t">${esc(c.valor)}</td><td class="dir-t ${corDe(c.pontos)} num">${c.pontos == null ? '—' : c.pontos}</td></tr>`).join('')
        : `<tr><td class="mut" colspan="3">${esc((fund.pilares[k] && fund.pilares[k].pendente) || 'Sem dados')}</td></tr>`;
      return `<article class="c fc"><header class="ch"><span class="ct">${esc(p.nome)}</span><span class="tag ${p.pontos == null ? 't-neutro' : p.pontos >= 65 ? 't-alta' : p.pontos <= 40 ? 't-baixa' : 't-neutro'}">${p.pontos == null ? 'Sem nota' : p.pontos + ' pts · peso ' + p.peso + '%'}</span></header>
        <table class="ftab"><tbody>${linhas}</tbody></table></article>`;
    }).join('');
    el.innerHTML = card1 + cards;
  }

  global.Fundamentos = { extrair, calcular, documentos, bi, render, Leitor, escala };
})(typeof window !== 'undefined' ? window : globalThis);
