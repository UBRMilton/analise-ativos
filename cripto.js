// Análises próprias do mercado cripto: derivativos (alavancagem), livro de ofertas (liquidez real para
// entrar e sair), sentimento (Fear & Greed), relação com o bitcoin e níveis para day trade.
// Nada disto existe nas ações; o que é comum aos dois mercados é só o ambiente macro.
(function (global) {
  'use strict';
  const f = (x, c = 1) => x == null || !isFinite(x) ? '—' : x.toLocaleString('pt-BR', { minimumFractionDigits: c, maximumFractionDigits: c });
  const pct = (x, c = 1) => x == null || !isFinite(x) ? '—' : (x > 0 ? '+' : x < 0 ? '−' : '') + f(Math.abs(x) * 100, c) + '%';
  const lim = (x, a = 0, b = 100) => Math.max(a, Math.min(b, x));
  const leit = p => p == null ? 'Sem dado' : p >= 65 ? 'Favorável' : p >= 40 ? 'Neutro' : 'Desfavorável';
  const crit = (nome, valor, leitura, pontos, peso = 1, nota) => ({ nome, valor, leitura: leitura || leit(pontos), pontos: pontos == null ? null : Math.round(lim(pontos)), peso, nota });
  const esc = t => String(t == null ? '' : t).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const usd = x => x == null ? '—' : x >= 1e9 ? 'US$ ' + f(x / 1e9, 2) + ' bi' : x >= 1e6 ? 'US$ ' + f(x / 1e6, 1) + ' mi' : 'US$ ' + f(x / 1e3, 0) + ' mil';
  const soma = (a, k) => a.reduce((s, x) => s + (x[k] || 0), 0);

  // ---------- Derivativos e alavancagem ----------
  // Funding (a cada 8h) comparado aos últimos 30 dias da própria moeda. Leitura contrária.
  // Cuidado: 0,01% a cada 8h é o valor de repouso dos contratos (o juro-base), não sinal de excesso. O BTC passa
  // boa parte do tempo parado nele, o que o deixa no topo do próprio percentil. Por isso "comprados demais" exige
  // as duas coisas: acima do juro-base e raro para a moeda. O mesmo vale para baixo: negativo e raro.
  function funding(dv) {
    const fr8 = dv.funding * 8 / dv.intervaloH, base = dv.juroBase8h > 0 ? dv.juroBase8h : 0.0001;
    const hist = (dv.fundingHist || []).map(x => x[1] * 8 / dv.intervaloH).filter(isFinite);
    const h = dv.horas || [], n = h.length, oi = n >= 25 && h[n - 25].oi ? h[n - 1].oi / h[n - 25].oi - 1 : null;
    const p = hist.length >= 60 ? hist.filter(x => x < fr8).length / hist.length : null; // parte dos 30 dias abaixo do atual
    const acima = fr8 > base * 1.2, sobeOi = oi != null && oi > 0.03;
    let r;
    if (fr8 > 0.0005) r = [25, 'Comprados muito alavancados: risco de queda em cascata'];
    else if (p == null) r = fr8 > 0.0002 ? [40, 'Comprados pagando acima do normal'] : fr8 < -0.0001 ? [65, 'Vendidos pagando: espaço para alta forçada (short squeeze)'] : [55, 'Alavancagem equilibrada'];
    else if (acima && p >= 0.95) r = sobeOi ? [30, 'Raro para a moeda e com posições crescendo: comprados demais'] : [40, 'Raro para a moeda: comprados pagando caro'];
    else if (fr8 > 0.0002) r = [42, 'Comprados pagando acima do juro-base'];
    else if (fr8 < 0 && p <= 0.05) r = sobeOi ? [68, 'Raro para a moeda e com posições crescendo: vendidos demais'] : [62, 'Raro para a moeda: vendidos pagando caro'];
    else r = [55, fr8 < 0 ? 'Negativo, mas comum para esta moeda' : fr8 > base * 0.8 ? 'No valor de repouso do contrato' : 'Dentro do normal da moeda'];
    const ord = hist.slice().sort((x, y) => x - y), q = k => ord[Math.round(k * (ord.length - 1))];
    const nota = `Leitura contrária: funding raro para a moeda mostra excesso de apostas alavancadas de um lado só. ${p == null ? 'Sem 30 dias de histórico: usa limites fixos.' : `Faixa comum em 30 dias (5% a 95%): ${f(q(0.05) * 100, 4)}% a ${f(q(0.95) * 100, 4)}%.`} O valor de repouso do contrato é ${f(base * 100, 2)}%.`;
    const c = crit('Funding (a cada 8h)', `${f(fr8 * 100, 4)}% · ${pct(fr8 * 3 * 365, 0)} a.a.`, r[1], r[0], 1, nota);
    if (p != null) c.faixa = `${f(q(0.05) * 100, 4)}% a ${f(q(0.95) * 100, 4)}%`;
    return c;
  }
  function derivativos(dv) {
    if (!dv || !dv.horas) return [crit('Derivativos', '—', 'Sem contrato perpétuo na Gate.io', null)];
    const h = dv.horas, n = h.length, out = [];
    out.push(funding(dv));
    if (n >= 25) {
      const oi = h[n - 1].oi / h[n - 25].oi - 1, pr = h[n - 1].preco / h[n - 25].preco - 1;
      const [p, l] = oi > 0.03 && pr > 0.005 ? [65, 'Dinheiro novo entrando na alta'] : oi > 0.03 && pr < -0.005 ? [35, 'Vendidos abrindo posição na queda']
        : oi < -0.03 && pr > 0.005 ? [50, 'Alta por recompra de vendidos: fôlego curto'] : oi < -0.03 && pr < -0.005 ? [45, 'Comprados saindo: queda por desalavancagem'] : [50, 'Posições estáveis'];
      out.push(crit('Open interest em 24h', `${pct(oi)} · preço ${pct(pr)}`, l, p, 1, 'Open interest é o total de contratos abertos: subindo junto com o preço confirma a alta com dinheiro novo'));
    }
    const u = h[n - 1];
    if (u.lsr) out.push(crit('Contas compradas/vendidas', f(u.lsr, 2) + '×', u.lsr > 2 ? 'Multidão comprada: leitura contrária' : u.lsr < 0.8 ? 'Multidão vendida: leitura contrária' : 'Equilibrado',
      u.lsr > 2 ? 38 : u.lsr < 0.8 ? 62 : 50, 0.5));
    if (u.lsrTop) out.push(crit('Maiores traders (comp./vend.)', f(u.lsrTop, 2) + '×', u.lsrTop > 1.2 ? 'Grandes posições compradas' : u.lsrTop < 0.8 ? 'Grandes posições vendidas' : 'Equilibrado',
      u.lsrTop > 1.2 ? 62 : u.lsrTop < 0.8 ? 38 : 50, 0.75, 'Tamanho das posições dos maiores contas da Gate.io: tende a ser mais informado que a multidão'));
    const ult = h.slice(-24), comp = soma(ult, 'compra'), vend = soma(ult, 'venda');
    if (comp + vend > 0) { const r = comp / vend; out.push(crit('Fluxo agressor em 24h', `compra/venda ${f(r, 2)}×`, r > 1.1 ? 'Compradores agredindo' : r < 0.9 ? 'Vendedores agredindo' : 'Equilibrado', r > 1.1 ? 62 : r < 0.9 ? 38 : 50, 0.75)); }
    const lL = soma(ult, 'liqLong'), lS = soma(ult, 'liqShort');
    if (lL + lS > 0) out.push(crit('Liquidações em 24h', `comp. ${usd(lL).replace('US$ ', '')} · vend. ${usd(lS).replace('US$ ', '')}`, lL > 3 * lS ? 'Comprados liquidados: possível capitulação' : lS > 3 * lL ? 'Vendidos liquidados: alta forçada já ocorreu' : 'Sem lado dominante',
      lL > 3 * lS ? 56 : lS > 3 * lL ? 45 : 50, 0.5));
    return out;
  }

  // ---------- Livro de ofertas: dá para entrar e sair sem pagar caro? ----------
  function livro(lv) {
    if (!lv) return [];
    // Profundidade nula: o livro recebido não chega a 1% do preço (o total seria subestimado)
    const ok = lv.compra1 != null && lv.venda1 != null;
    const prof = ok ? lv.compra1 + lv.venda1 : null, desb = ok ? (lv.compra1 - lv.venda1) / (prof || 1) : null;
    return [
      crit('Spread do livro', f(lv.spread * 1e4, 1) + ' pontos-base', lv.spread < 0.0005 ? 'Spread estreito' : lv.spread < 0.002 ? 'Spread aceitável' : 'Spread largo: custo alto por operação',
        lv.spread < 0.0005 ? 80 : lv.spread < 0.002 ? 60 : lv.spread < 0.005 ? 40 : 20, 1),
      !ok ? crit('Profundidade a 1% do preço', 'além do livro recebido', 'O livro de 1.000 ofertas não chega a 1% do preço', null, 1) :
      crit('Profundidade a 1% do preço', usd(prof), prof > 5e6 ? 'Livro profundo' : prof > 1e6 ? 'Profundidade razoável' : prof > 2e5 ? 'Livro raso: ordens grandes movem o preço' : 'Livro muito raso',
        prof > 5e6 ? 80 : prof > 1e6 ? 65 : prof > 2e5 ? 45 : 20, 1, 'Soma das ordens de compra e de venda até 1% de distância do preço, na Gate.io'),
      !ok ? crit('Pressão no livro (1%)', '—', '—', null, 0.5) :
      crit('Pressão no livro (1%)', `${pct(desb, 0)} ${desb >= 0 ? 'do lado comprador' : 'do lado vendedor'}`, Math.abs(desb) < 0.15 ? 'Equilibrado' : desb > 0 ? 'Mais ordens de compra' : 'Mais ordens de venda',
        50 + lim(desb * 40, -12, 12), 0.5, 'Muda a cada segundo: peso baixo'),
    ];
  }

  // ---------- Sentimento: Fear & Greed com teto (leitura contrária e prudente) ----------
  function sentimento(mc) {
    if (!mc || !mc.medo || !mc.medo.length) return [];
    const v = mc.medo[mc.medo.length - 1][1];
    return [crit('Fear & Greed do mercado cripto', `${v} · ${mc.medo[mc.medo.length - 1][2]}`, v <= 20 ? 'Medo extremo: historicamente perto de fundos' : v >= 80 ? 'Ganância extrema: historicamente perto de topos' : 'Sem extremo',
      50 + lim((50 - v) * 0.3, -15, 15), 1, 'Leitura contrária com teto de ±15 pontos: extremos de medo costumam marcar oportunidade, e de ganância, risco')];
  }

  // ---------- Relação com o bitcoin (altcoins) ----------
  function retornos(cd, n) { const c = cd.c, o = []; for (let i = c.length - n; i < c.length; i++) if (i > 0) o.push(c[i] / c[i - 1] - 1); return o; }
  function comBtc(cd, btc, t) {
    if (!btc || !cd || cd.c.length < 95 || btc.c.length < 95) return null;
    const mapa = new Map(btc.t.map((x, i) => [Math.floor(x / 86400), btc.c[i]]));
    const pares = []; for (let i = cd.t.length - 91; i < cd.t.length; i++) { const k = Math.floor(cd.t[i] / 86400), k0 = Math.floor(cd.t[i - 1] / 86400); if (mapa.has(k) && mapa.has(k0)) pares.push([cd.c[i] / cd.c[i - 1] - 1, mapa.get(k) / mapa.get(k0) - 1]); }
    if (pares.length < 60) return null;
    const ma = pares.reduce((s, p) => s + p[0], 0) / pares.length, mb = pares.reduce((s, p) => s + p[1], 0) / pares.length;
    let cov = 0, va = 0, vb = 0; for (const [a, b] of pares) { cov += (a - ma) * (b - mb); va += (a - ma) ** 2; vb += (b - mb) ** 2; }
    const n = cd.c.length, nb = btc.c.length;
    return { correl: cov / Math.sqrt(va * vb), beta: cov / vb, rs30: (cd.c[n - 1] / cd.c[n - 31] - 1) - (btc.c[nb - 1] / btc.c[nb - 31] - 1) };
  }
  function criteriosBtc(rel) {
    if (!rel) return [];
    return [crit('Força relativa contra o BTC (30 dias)', pct(rel.rs30, 0), rel.rs30 > 0.05 ? 'Vai melhor que o bitcoin' : rel.rs30 < -0.05 ? 'Vai pior que o bitcoin' : 'Acompanha o bitcoin',
      50 + lim(rel.rs30 * 100, -25, 25), 1, 'Altcoins que vêm ganhando do bitcoin tendem a manter a força por algumas semanas (momento relativo)')];
  }

  // ---------- Níveis para day trade (do gráfico de 1 hora) ----------
  function niveis(c1, cd) {
    if (!c1 || c1.c.length < 48) return null;
    const n = c1.c.length, ult = c1.c[n - 1];
    let pv = 0, v = 0; for (let i = n - 24; i < n; i++) { const tp = (c1.h[i] + c1.l[i] + c1.c[i]) / 3; pv += tp * c1.v[i]; v += c1.v[i]; }
    const vwap = v ? pv / v : null;
    // Pivôs clássicos do dia UTC anterior
    const dia = t => Math.floor(t / 86400), hoje = dia(c1.t[n - 1]);
    const ontem = c1.t.map((t, i) => i).filter(i => dia(c1.t[i]) === hoje - 1);
    let piv = null;
    if (ontem.length >= 20) {
      const H = Math.max(...ontem.map(i => c1.h[i])), L = Math.min(...ontem.map(i => c1.l[i])), C = c1.c[ontem[ontem.length - 1]], P = (H + L + C) / 3;
      piv = { P, R1: 2 * P - L, S1: 2 * P - H, R2: P + (H - L), S2: P - (H - L) };
    }
    const h24 = Math.max(...c1.h.slice(-24)), l24 = Math.min(...c1.l.slice(-24));
    const vol = (r) => { const m = r.reduce((a, b) => a + b, 0) / r.length; return Math.sqrt(r.reduce((a, b) => a + (b - m) ** 2, 0) / (r.length - 1)) * Math.sqrt(365); };
    return { ult, vwap, piv, h24, l24, vol7: cd && cd.c.length > 8 ? vol(retornos(cd, 7)) : null, vol30: cd && cd.c.length > 31 ? vol(retornos(cd, 30)) : null };
  }
  function criterioVwap(nv) {
    if (!nv || !nv.vwap) return null;
    const d = nv.ult / nv.vwap - 1;
    return crit('Preço contra o VWAP de 24h', pct(d, 2), d > 0 ? 'Acima do preço médio ponderado: compradores no controle' : 'Abaixo do preço médio ponderado: vendedores no controle', 50 + lim(d * 1500, -18, 18), 1,
      'VWAP é o preço médio de 24 horas ponderado pelo volume, referência dos operadores de curto prazo');
  }

  // ---------- Cartões ----------
  const W = 300, H = 60;
  function colunas(vals, cls) {
    const max = Math.max(...vals.map(Math.abs), 1e-12), bw = (W - 40) / vals.length, y0 = H / 2;
    return vals.map((v, i) => { const h = Math.abs(v) / max * (H / 2 - 2); return `<rect x="${(i * bw + bw * 0.15).toFixed(1)}" y="${(v >= 0 ? y0 - h : y0).toFixed(1)}" width="${(bw * 0.7).toFixed(1)}" height="${Math.max(h, 0.5).toFixed(1)}" class="${v >= 0 ? cls[0] : cls[1]}"/>`; }).join('') + `<line x1="0" x2="${W - 40}" y1="${y0}" y2="${y0}"/>`;
  }
  function linha(vals, extra) {
    const lo = Math.min(...vals), hi = Math.max(...vals), fo = (hi - lo || 1) * 0.08;
    const X = i => i / (vals.length - 1) * (W - 40), Y = v => H - (v - lo + fo) / (hi - lo + 2 * fo) * H;
    return { pol: vals.map((v, i) => `${X(i).toFixed(1)},${Y(v).toFixed(1)}`).join(' '), Y, lo, hi };
  }
  const tagDe = itens => { const v = itens.filter(c => c.pontos != null); if (!v.length) return ['t-neutro', 'Sem dado']; const m = v.reduce((a, c) => a + c.pontos * c.peso, 0) / v.reduce((a, c) => a + c.peso, 0); return m >= 60 ? ['t-alta', 'Favorável'] : m <= 40 ? ['t-baixa', 'Desfavorável'] : ['t-neutro', 'Neutro']; };
  const tabela = itens => `<table class="ftab"><tbody>${itens.map(c => `<tr title="${esc((c.nota ? c.nota + '. ' : '') + c.leitura)}"><td>${esc(c.nome)}</td><td class="num dir-t">${esc(c.valor)}</td><td class="dir-t num ${c.pontos == null ? 'mut' : c.pontos >= 60 ? 'c-alta' : c.pontos <= 40 ? 'c-baixa' : 'c-neutro'}">${c.pontos == null ? '—' : c.pontos}</td></tr>`).join('')}</tbody></table>`;

  function render(el, cab, a) {
    cab.innerHTML = `<span class="ct">Mercado cripto · ${esc(a.simbolo)}</span><span class="mut">alavancagem, liquidez real, sentimento e níveis de curto prazo · Gate.io, alternative.me e CoinGecko</span>`;
    let html = '';
    // Derivativos
    if (a.dv && a.dv.horas && a.dv.horas.length) {
      const t = tagDe(a.critDv), fh = a.dv.fundingHist.slice(-Math.round(720 / a.dv.intervaloH)).map(x => x[1] * 8 / a.dv.intervaloH), dias = Math.max(1, Math.round(fh.length * a.dv.intervaloH / 24)), oi = a.dv.horas.map(x => x.oi);
      const g = linha(oi);
      html += `<article class="c fc fc-larga"><header class="ch"><span class="ct">Derivativos e alavancagem</span><span class="mut" style="font-size:10.5px">open interest ${usd(a.dv.oiLado ?? a.dv.horas[a.dv.horas.length - 1].oi / 2)}</span><span class="tag ${t[0]}">${t[1]}</span></header>
        <div class="cri-dois"><div><span class="mut cri-leg">funding, últimos ${dias} dias</span><div class="mini msp"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">${colunas(fh, ['b-alta', 'b-baixa'])}</svg></div></div>
        <div><span class="mut cri-leg">open interest, 48h</span><div class="mini msp"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true"><polyline class="l-macro" points="${g.pol}"/></svg></div></div></div>
        ${tabela(a.critDv)}<p class="mut" style="font-size:10.5px;margin:2px 0 0">Funding: ${esc(a.critDv[0].leitura.toLowerCase())}${a.critDv[0].faixa ? ` · faixa comum em 30 dias: ${a.critDv[0].faixa}` : ''}</p></article>`;
    } else html += `<article class="c fc"><header class="ch"><span class="ct">Derivativos e alavancagem</span></header><p class="tx mtx">Sem contrato perpétuo deste token na Gate.io: sem dados de alavancagem.</p></article>`;
    // Livro
    if (a.lv) {
      const t = tagDe(a.critLv), lv = a.lv;
      const barras = [lv.compra2, lv.compra1, lv.compra05, lv.venda05, lv.venda1, lv.venda2], max = Math.max(...barras.map(v => v || 0)) || 1, bw = (W - 40) / 6;
      const svg = barras.map((v, i) => { const h = (v || 0) / max * (H - 12); return `<rect x="${(i * bw + bw * 0.2).toFixed(1)}" y="${(H - h).toFixed(1)}" width="${(bw * 0.6).toFixed(1)}" height="${h.toFixed(1)}" class="${i < 3 ? 'b-alta' : 'b-baixa'}"/>`; }).join('');
      html += `<article class="c fc"><header class="ch"><span class="ct">Livro de ofertas</span><span class="tag ${t[0]}">${t[1]}</span></header>
        <div class="mini msp" style="min-height:64px"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">${svg}</svg>
          <div class="e-x"><span style="left:7%">−2%</span><span style="left:20%">−1%</span><span style="left:33%">−0,5%</span><span style="left:47%">+0,5%</span><span style="left:60%">+1%</span><span style="left:74%">+2%</span></div></div>
        <p class="mut" style="font-size:10.5px;margin:12px 0 2px">ordens de compra (verde) e de venda (vermelho) por distância do preço${barras.some(v => v == null) ? '; colunas vazias: o livro recebido não chega a essa distância' : ''}</p>
        ${tabela(a.critLv)}</article>`;
    }
    // Sentimento e BTC
    if (a.mc && a.mc.medo && a.mc.medo.length) {
      const vals = a.mc.medo.map(x => x[1]), g = linha(vals.concat([0, 100]).slice(0, vals.length));
      const itens = a.critSent.concat(a.critBtc);
      const t = tagDe(itens);
      html += `<article class="c fc"><header class="ch"><span class="ct">Sentimento${a.rel ? ' e relação com o BTC' : ''}</span><span class="tag ${t[0]}">${t[1]}</span></header>
        <div class="mv"><span class="num">Fear & Greed ${vals[vals.length - 1]} · dominância BTC ${f(a.mc.dominanciaBtc, 1)}% · mercado ${pct((a.mc.capVar24h || 0) / 100)} em 24h</span></div>
        <div class="mini msp"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true"><line x1="0" x2="${W - 40}" y1="${(H * 0.8).toFixed(1)}" y2="${(H * 0.8).toFixed(1)}"/><line x1="0" x2="${W - 40}" y1="${(H * 0.2).toFixed(1)}" y2="${(H * 0.2).toFixed(1)}"/><polyline class="l-macro" points="${vals.map((v, i) => `${(i / (vals.length - 1) * (W - 40)).toFixed(1)},${(H - v / 100 * H).toFixed(1)}`).join(' ')}"/></svg>
          <span class="eixo e-sup">ganância</span><span class="eixo e-inf">medo</span></div>
        ${tabela(itens)}${a.rel ? `<p class="mut" style="font-size:10.5px;margin:2px 0 0">Correlação com o BTC em 90 dias: ${f(a.rel.correl, 2)} · beta ${f(a.rel.beta, 2)} (move ${f(a.rel.beta, 1)}× o bitcoin)</p>` : ''}</article>`;
    }
    // Níveis
    if (a.nv) {
      const nv = a.nv, casas = nv.ult < 1 ? 5 : nv.ult < 100 ? 3 : 0, p = x => x == null ? '—' : f(x, casas);
      const linhas = [['Máxima 24h', nv.h24], ...(nv.piv ? [['R2', nv.piv.R2], ['R1', nv.piv.R1], ['Pivô', nv.piv.P]] : []), ['VWAP 24h', nv.vwap], ['Preço', nv.ult], ...(nv.piv ? [['S1', nv.piv.S1], ['S2', nv.piv.S2]] : []), ['Mínima 24h', nv.l24]]
        .filter(x => x[1] != null).sort((x, y) => y[1] - x[1]);
      html += `<article class="c fc"><header class="ch"><span class="ct">Níveis para day trade</span><span class="mut" style="font-size:10.5px">pivôs do dia UTC anterior</span></header>
        <table class="ftab niveis"><tbody>${linhas.map(([n, v]) => `<tr${n === 'Preço' ? ' class="atual"' : ''}><td>${n}</td><td class="num dir-t">${p(v)}</td><td class="num dir-t mut">${n === 'Preço' ? '' : pct(v / nv.ult - 1, 2)}</td></tr>`).join('')}</tbody></table>
        <p class="tx" style="margin:4px 0 0;font-size:11px">Volatilidade anualizada: 7 dias ${pct(nv.vol7, 0).replace('+', '')} · 30 dias ${pct(nv.vol30, 0).replace('+', '')}${nv.vol7 && nv.vol30 ? (nv.vol7 > nv.vol30 * 1.3 ? ' — oscilação acelerando' : nv.vol7 < nv.vol30 * 0.7 ? ' — oscilação comprimida (costuma anteceder movimento forte)' : '') : ''}.</p></article>`;
    }
    el.innerHTML = html;
  }

  global.Cripto = { derivativos, livro, sentimento, comBtc, criteriosBtc, niveis, criterioVwap, render };
})(typeof window !== 'undefined' ? window : globalThis);
