// Leituras técnicas comentadas: para cada indicador, o sinal pela leitura clássica e um comentário curto.
// sinal: +1 leitura compradora, 0 neutra, -1 vendedora. Diagnóstico, não recomendação.
(function (global) {
  'use strict';
  const M = global.Motor;
  const f = (x, c = 0) => x == null || isNaN(x) ? '—' : x.toLocaleString('pt-BR', { minimumFractionDigits: c, maximumFractionDigits: c });
  const pct = (x, c = 1) => x == null || isNaN(x) ? '—' : (x > 0 ? '+' : '') + f(x * 100, c) + '%';
  const vela = k => k + (k === 1 ? ' candle' : ' candles');

  function calcular(cd) {
    const { h, l, c, v } = cd;
    return {
      mm9: M.sma(c, 9), mm21: M.sma(c, 21), mm50: M.sma(c, 50), mm200: M.sma(c, 200),
      bb: M.bollingerSerie(c), ifr: M.ifr(c), macd: M.macd(c), esto: M.estocastico(h, l, c),
      adx: M.adx(h, l, c), atr: M.atrSerie(h, l, c), obv: M.obv(c, v), volMedia: M.sma(v, 20),
    };
  }

  // Há quantos candles a série a cruzou para cima (dir=1) ou para baixo (dir=-1) do nível b (número ou série), até k candles atrás
  function cruzou(a, b, dir, k = 3) {
    const n = a.length - 1;
    const val = (s, i) => typeof s === 'number' ? s : s[i];
    for (let j = 0; j < k; j++) {
      const i = n - j, a0 = a[i - 1], a1 = a[i], b0 = val(b, i - 1), b1 = val(b, i);
      if ([a0, a1, b0, b1].some(x => x == null)) continue;
      if (dir > 0 && a0 <= b0 && a1 > b1) return j + 1;
      if (dir < 0 && a0 >= b0 && a1 < b1) return j + 1;
    }
    return 0;
  }
  // Divergência entre preço e oscilador nos últimos 30 candles
  function divergencia(c, o) {
    const n = c.length - 1;
    if (n < 35 || o[n - 30] == null) return 0;
    const rec = [n - 5, n], ant = [n - 30, n - 6];
    const max = (s, [a, b]) => Math.max(...s.slice(a, b + 1)), min = (s, [a, b]) => Math.min(...s.slice(a, b + 1));
    if (max(c, rec) > max(c, ant) && max(o, rec) < max(o, ant) - 2 && max(o, ant) > 60) return -1;
    if (min(c, rec) < min(c, ant) && min(o, rec) > min(o, ant) + 2 && min(o, ant) < 40) return 1;
    return 0;
  }
  const semDados = { sinal: 0, tag: 'Sem dados', texto: 'Histórico curto neste período para calcular o indicador.' };

  function lerIfr(cd, ind) {
    const r = ind.ifr, n = r.length - 1, v = r[n];
    if (v == null || r[n - 5] == null) return semDados;
    const sub = cruzou(r, 30, 1), desc = cruzou(r, 70, -1), tend = v - r[n - 5];
    let o;
    if (sub) o = { sinal: 1, tag: 'Compra', texto: `IFR em ${f(v)} saiu da sobrevenda há ${vela(sub)}: sinal clássico de compra.` };
    else if (desc) o = { sinal: -1, tag: 'Venda', texto: `IFR em ${f(v)} saiu da sobrecompra há ${vela(desc)}: sinal clássico de venda.` };
    else if (v < 30) o = { sinal: 1, tag: 'Sobrevenda', texto: `IFR em ${f(v)}, abaixo de 30: vendedores esticados. A compra clássica se confirma quando ele volta acima de 30.` };
    else if (v > 70) o = { sinal: -1, tag: 'Sobrecompra', texto: `IFR em ${f(v)}, acima de 70: compradores esticados e risco de correção. A venda clássica vem quando volta abaixo de 70.` };
    else if (v >= 55 && tend > 0) o = { sinal: 1, tag: 'Compra', texto: `IFR em ${f(v)} e subindo: força compradora, ainda longe da sobrecompra.` };
    else if (v <= 45 && tend < 0) o = { sinal: -1, tag: 'Venda', texto: `IFR em ${f(v)} e caindo: força vendedora, ainda sem sobrevenda.` };
    else o = { sinal: 0, tag: 'Neutro', texto: `IFR em ${f(v)}, zona neutra (30 a 70), ${tend >= 0 ? 'virando para cima' : 'virando para baixo'}.` };
    const d = divergencia(cd.c, r);
    if (d > 0) { o.texto += ' Divergência de alta: o preço fez fundo menor e o IFR não.'; if (o.sinal === 0) Object.assign(o, { sinal: 1, tag: 'Divergência' }); }
    if (d < 0) { o.texto += ' Divergência de baixa: o preço fez topo maior e o IFR não.'; if (o.sinal === 0) Object.assign(o, { sinal: -1, tag: 'Divergência' }); }
    return o;
  }

  function lerMacd(cd, ind) {
    const { linha: L, hist: H } = ind.macd, n = H.length - 1;
    if (H[n] == null || H[n - 1] == null) return semDados;
    const up = cruzou(H, 0, 1), dn = cruzou(H, 0, -1), acima = L[n] > 0;
    let seq = 1; while (n - seq > 0 && H[n - seq] != null && Math.abs(H[n - seq + 1]) < Math.abs(H[n - seq]) && Math.sign(H[n - seq]) === Math.sign(H[n])) seq++;
    seq--;
    if (up) return { sinal: 1, tag: 'Compra', texto: `MACD cruzou a linha de sinal para cima há ${vela(up)}, ${acima ? 'acima de zero: continuação de alta' : 'abaixo de zero: início de reversão, sinal mais arriscado'}.` };
    if (dn) return { sinal: -1, tag: 'Venda', texto: `MACD cruzou a linha de sinal para baixo há ${vela(dn)}, ${acima ? 'acima de zero: correção dentro da alta' : 'abaixo de zero: continuação de baixa'}.` };
    if (H[n] > 0 && H[n] > H[n - 1]) return { sinal: 1, tag: 'Compra', texto: `MACD acima da linha de sinal e ganhando força; linha ${acima ? 'acima' : 'abaixo'} de zero.` };
    if (H[n] > 0) return { sinal: 0, tag: 'Perdendo força', texto: `MACD ainda acima da linha de sinal, mas o histograma encolhe há ${vela(Math.max(seq, 1))}: compradores perdendo fôlego.` };
    if (H[n] < H[n - 1]) return { sinal: -1, tag: 'Venda', texto: `MACD abaixo da linha de sinal e se afastando dela: momento vendedor; linha ${acima ? 'acima' : 'abaixo'} de zero.` };
    return { sinal: 0, tag: 'Perdendo força', texto: `MACD abaixo da linha de sinal, mas o histograma encolhe há ${vela(Math.max(seq, 1))}: vendedores perdendo fôlego.` };
  }

  function lerMedias(cd, ind) {
    const n = cd.c.length - 1, p = cd.c[n];
    const mm = { MM21: ind.mm21[n], MM50: ind.mm50[n], MM200: ind.mm200[n] };
    const disp = Object.entries(mm).filter(([, v]) => v != null);
    if (disp.length < 2) return semDados;
    const acima = disp.filter(([, v]) => p > v).map(([k]) => k), abaixo = disp.filter(([, v]) => p <= v).map(([k]) => k);
    const vals = disp.map(([, v]) => v);
    const alta = vals.every((v, i) => i === 0 || vals[i - 1] > v), baixa = vals.every((v, i) => i === 0 || vals[i - 1] < v);
    let t = acima.length === disp.length ? 'Preço acima de todas as médias' : !acima.length ? 'Preço abaixo de todas as médias' : `Preço acima da ${acima.join(' e ')}, abaixo da ${abaixo.join(' e ')}`;
    t += alta ? '; médias alinhadas para alta.' : baixa ? '; médias alinhadas para baixa.' : '; médias sem alinhamento.';
    if (mm.MM200 != null) t += ` Está ${pct(p / mm.MM200 - 1)} da MM200.`;
    let cz = cruzou(ind.mm50, ind.mm200, 1, 20), cb = cruzou(ind.mm50, ind.mm200, -1, 20);
    if (cz) t = `Cruz dourada (MM50 passou a MM200) há ${vela(cz)}. ` + t;
    if (cb) t = `Cruz da morte (MM50 perdeu a MM200) há ${vela(cb)}. ` + t;
    if (alta && p > vals[0]) return { sinal: 1, tag: 'Alta', texto: t };
    if (baixa && p < vals[0]) return { sinal: -1, tag: 'Baixa', texto: t };
    return { sinal: 0, tag: 'Mista', texto: t };
  }

  function lerBollinger(cd, ind) {
    const { sup, inf, media } = ind.bb, c = cd.c, n = c.length - 1;
    if (sup[n] == null) return semDados;
    const pb = (c[n] - inf[n]) / (sup[n] - inf[n]);
    const larg = [];
    for (let i = Math.max(0, n - 119); i <= n; i++) if (sup[i] != null) larg.push((sup[i] - inf[i]) / media[i]);
    const atual = larg[larg.length - 1], abaixoDe = larg.filter(x => x < atual).length / larg.length;
    const aperto = larg.length >= 60 && abaixoDe <= 0.15 ? (abaixoDe === 0 ? ` Bandas no ponto mais estreito dos últimos ${larg.length} candles` : ` Bandas mais estreitas que em ${f((1 - abaixoDe) * 100)}% dos últimos ${larg.length} candles`) + ': costuma anteceder movimento forte.' : '';
    const volta = (nivel, dir) => { for (let j = 0; j < 3; j++) { const i = n - j; if (nivel[i - 1] == null) continue; if (dir > 0 && c[i - 1] < nivel[i - 1] && c[i] >= nivel[i]) return j + 1; if (dir < 0 && c[i - 1] > nivel[i - 1] && c[i] <= nivel[i]) return j + 1; } return 0; };
    const vi = volta(inf, 1), vs = volta(sup, -1);
    if (vi) return { sinal: 1, tag: 'Compra', texto: `Preço voltou para dentro das bandas por baixo há ${vela(vi)}: sinal clássico de repique.` + aperto };
    if (vs) return { sinal: -1, tag: 'Venda', texto: `Preço voltou para dentro das bandas por cima há ${vela(vs)}: sinal clássico de correção.` + aperto };
    if (pb > 1) return { sinal: 0, tag: 'Esticado', texto: 'Fechou acima da banda superior: movimento forte, mas esticado.' + aperto };
    if (pb < 0) return { sinal: 0, tag: 'Esticado', texto: 'Fechou abaixo da banda inferior: queda forte e esticada; o repique clássico vem quando o preço volta às bandas.' + aperto };
    return { sinal: 0, tag: aperto ? 'Aperto' : 'Neutro', texto: `Preço em ${f(pb * 100)}% da faixa (0% é a banda inferior, 100% a superior), ${pb >= 0.5 ? 'na metade de cima' : 'na metade de baixo'}.` + aperto };
  }

  function lerEsto(cd, ind) {
    const { k: K, d: D } = ind.esto, n = K.length - 1;
    if (K[n] == null || D[n] == null) return semDados;
    const up = cruzou(K, D, 1), dn = cruzou(K, D, -1);
    if (up && K[n - up] < 25) return { sinal: 1, tag: 'Compra', texto: `%K cruzou %D para cima em zona de sobrevenda há ${vela(up)}: sinal clássico de compra.` };
    if (dn && K[n - dn] > 75) return { sinal: -1, tag: 'Venda', texto: `%K cruzou %D para baixo em zona de sobrecompra há ${vela(dn)}: sinal clássico de venda.` };
    if (K[n] < 20) return { sinal: 1, tag: 'Sobrevenda', texto: `%K em ${f(K[n])}: sobrevenda. A compra clássica vem quando %K cruza %D para cima.` };
    if (K[n] > 80) return { sinal: -1, tag: 'Sobrecompra', texto: `%K em ${f(K[n])}: sobrecompra. A venda clássica vem quando %K cruza %D para baixo.` };
    return { sinal: 0, tag: 'Neutro', texto: `%K em ${f(K[n])} e %D em ${f(D[n])}: zona neutra, com %K ${K[n] > D[n] ? 'acima' : 'abaixo'} de %D.` };
  }

  function lerAdx(cd, ind) {
    const { adx: A, pdi, mdi } = ind.adx, n = A.length - 1;
    if (A[n] == null || A[n - 5] == null) return semDados;
    const a = A[n], comp = pdi[n] > mdi[n], sobe = a > A[n - 5];
    const di = `+DI ${f(pdi[n])} ${comp ? '>' : '<'} −DI ${f(mdi[n])}`;
    if (a < 20) return { sinal: 0, tag: 'Sem tendência', texto: `ADX em ${f(a)}: sem tendência definida (${di}). Médias erram mais; IFR e estocástico funcionam melhor.` };
    if (a >= 25) return { sinal: comp ? 1 : -1, tag: comp ? 'Alta forte' : 'Baixa forte', texto: `ADX em ${f(a)} ${sobe ? 'e subindo' : 'mas caindo'}: tendência forte, comandada pelos ${comp ? 'compradores' : 'vendedores'} (${di}).` };
    return { sinal: 0, tag: 'Fraca', texto: `ADX em ${f(a)}: tendência fraca, em formação, com ${comp ? 'compradores' : 'vendedores'} à frente (${di}).` };
  }

  function lerVolume(cd, ind) {
    const n = cd.c.length - 1, vm = ind.volMedia[n];
    if (vm == null || n < 21) return semDados;
    const v5 = cd.v.slice(n - 4, n + 1).reduce((a, b) => a + b, 0) / 5;
    const vr = v5 / vm - 1, ob = ind.obv[n] - ind.obv[n - 20], pr = cd.c[n] - cd.c[n - 20];
    const ini = `Volume dos últimos 5 candles ${pct(vr, 0)} em relação à média de 20. `;
    if (ob > 0 && pr > 0) return { sinal: 1, tag: 'Confirma alta', texto: ini + 'OBV e preço sobem juntos em 20 candles: o volume confirma a alta.' };
    if (ob < 0 && pr < 0) return { sinal: -1, tag: 'Confirma baixa', texto: ini + 'OBV e preço caem juntos em 20 candles: o volume confirma a baixa.' };
    if (ob > 0) return { sinal: 1, tag: 'Divergência', texto: ini + 'O preço caiu, mas o OBV subiu: sinal de acumulação (compra discreta).' };
    return { sinal: -1, tag: 'Divergência', texto: ini + 'O preço subiu sem apoio do volume (OBV caindo): alta frágil.' };
  }

  // Pregões em ações; dias corridos em cripto (negocia todos os dias: 12 meses são 365 candles, não 252)
  const PERIODOS = [['1 sem.', 5, 7], ['1 mês', 21, 30], ['3 m', 63, 91], ['6 m', 126, 182], ['12 m', 252, 365]];
  const todoDia = d => !!d.t && d.t.slice(-15).some(t => [0, 6].includes(new Date(t * 1000).getUTCDay()));
  function retornos(diario) {
    const c = diario.c, n = c.length - 1, cal = todoDia(diario);
    return PERIODOS.map(([rot, k, kc]) => { const j = cal ? kc : k; return { rot, r: n - j >= 0 ? c[n] / c[n - j] - 1 : null }; });
  }
  function lerRetornos(diario) {
    const r = Object.fromEntries(retornos(diario).map(x => [x.rot, x.r]));
    const longo = r['12 m'] != null ? r['12 m'] : r['6 m'], rotLongo = r['12 m'] != null ? '12 meses' : '6 meses', curto = r['3 m'];
    if (longo == null || curto == null) return semDados;
    let t = `${rotLongo[0].toUpperCase() + rotLongo.slice(1)}: ${pct(longo)}; 3 meses: ${pct(curto)}; semana: ${pct(r['1 sem.'])}.`;
    if (longo > 0 && curto > 0) return { sinal: 1, tag: 'Positivo', texto: t + ' Alta no longo e no curto prazo.' };
    if (longo < 0 && curto < 0) return { sinal: -1, tag: 'Negativo', texto: t + ' Queda no longo e no curto prazo.' };
    if (longo > 0) return { sinal: 0, tag: 'Correção', texto: t + ' Tendência longa positiva, em correção recente.' };
    return { sinal: 0, tag: 'Repique', texto: t + ' Repique recente dentro de uma queda longa.' };
  }

  // Suportes e resistências por topos e fundos (janela de 5 candles de cada lado) nos últimos 150 candles
  function niveis(cd) {
    const { h, l, c } = cd, n = c.length - 1, w = 5, ini = Math.max(w, n - 150);
    const topos = [], fundos = [];
    for (let i = ini; i <= n - w; i++) {
      let t = true, b = true;
      for (let j = i - w; j <= i + w; j++) { if (h[j] > h[i]) t = false; if (l[j] < l[i]) b = false; }
      if (t) topos.push({ i, v: h[i] }); if (b) fundos.push({ i, v: l[i] });
    }
    return { topos, fundos };
  }
  function lerNiveis(cd, ind, ctx) {
    const n = cd.c.length - 1, p = cd.c[n], { topos, fundos } = niveis(cd);
    const todos = [...topos, ...fundos].map(x => x.v);
    const folga = (ind.atr[n] || p * 0.01) * 0.5; // ignora níveis colados no preço
    const res = todos.filter(v => v > p + folga).sort((a, b) => a - b)[0], sup = todos.filter(v => v < p - folga).sort((a, b) => b - a)[0];
    const atrP = ind.atr[n] != null ? ind.atr[n] / p : null;
    const m = v => `${ctx.moeda} ${f(v, ctx.casas)}`;
    let t = (sup != null ? `Suporte em ${m(sup)} (${pct(sup / p - 1)})` : 'Sem suporte recente abaixo') + (res != null ? `; resistência em ${m(res)} (${pct(res / p - 1)}).` : '; preço na máxima recente, sem resistência acima.');
    if (atrP != null) t += ` Oscilação média de ${f(atrP * 100, 1)}% por candle (ATR 14).`;
    const rompeu = topos.filter(x => x.i < n - 3 && cd.c[n - 3] < x.v && p > x.v + folga).length, perdeu = fundos.filter(x => x.i < n - 3 && cd.c[n - 3] > x.v && p < x.v - folga).length;
    const lv = { suporte: sup, resistencia: res };
    if (rompeu) return { sinal: 1, tag: 'Rompimento', texto: 'Rompeu resistência nos últimos 3 candles. ' + t, niveis: lv };
    if (perdeu) return { sinal: -1, tag: 'Perdeu suporte', texto: 'Perdeu suporte nos últimos 3 candles. ' + t, niveis: lv };
    return { sinal: 0, tag: 'Entre níveis', texto: t, niveis: lv };
  }


  // Motivo curto de cada leitura com sinal, para o resumo
  const MOTIVOS = {
    ifr: { Compra: x => /saiu/.test(x.texto) ? 'IFR saiu da sobrevenda' : 'IFR subindo, sem sobrecompra', Venda: x => /saiu/.test(x.texto) ? 'IFR saiu da sobrecompra' : 'IFR caindo, sem sobrevenda', Sobrevenda: 'IFR em sobrevenda', Sobrecompra: 'IFR em sobrecompra', 'Divergência': x => x.sinal > 0 ? 'divergência de alta no IFR' : 'divergência de baixa no IFR' },
    macd: { Compra: x => /cruzou/.test(x.texto) ? 'MACD cruzou a linha de sinal para cima' : 'MACD acima do sinal e ganhando força', Venda: x => /cruzou/.test(x.texto) ? 'MACD cruzou a linha de sinal para baixo' : 'MACD abaixo do sinal e se afastando' },
    medias: { Alta: 'preço acima das médias, alinhadas para alta', Baixa: 'preço abaixo das médias, alinhadas para baixa' },
    bb: { Compra: 'preço voltou às bandas de Bollinger por baixo', Venda: 'preço voltou às bandas de Bollinger por cima' },
    esto: { Compra: 'estocástico cruzou para cima na sobrevenda', Venda: 'estocástico cruzou para baixo na sobrecompra', Sobrevenda: 'estocástico em sobrevenda', Sobrecompra: 'estocástico em sobrecompra' },
    adx: { 'Alta forte': x => `tendência de alta forte (ADX ${(x.texto.match(/ADX em (\d+)/) || [])[1]})`, 'Baixa forte': x => `tendência de baixa forte (ADX ${(x.texto.match(/ADX em (\d+)/) || [])[1]})` },
    volume: { 'Confirma alta': 'volume confirma a alta', 'Confirma baixa': 'volume confirma a baixa', 'Divergência': x => x.sinal > 0 ? 'OBV indica acumulação' : 'alta sem apoio do volume' },
    retornos: { Positivo: x => 'alta em 12 e em 3 meses', Negativo: x => 'queda em 12 e em 3 meses' },
    niveis: { Rompimento: 'rompeu resistência recente', 'Perdeu suporte': 'perdeu suporte recente' },
  };
  const PESO = { medias: 2, adx: 1.5, retornos: 1, volume: 1, macd: 1, ifr: 1, niveis: 1, esto: 0.75, bb: 0.75 };
  function resumo(l, ctx) {
    const pro = [], contra = [];
    let soma = 0, total = 0;
    Object.keys(PESO).forEach(k => {
      const x = l[k]; if (!x || x.tag === 'Sem dados' || (k === 'retornos' && ctx.intradiario)) return;
      total += PESO[k]; soma += PESO[k] * x.sinal;
      if (!x.sinal) return;
      const m = MOTIVOS[k] && MOTIVOS[k][x.tag];
      const txt = typeof m === 'function' ? m(x) : m || x.tag;
      (x.sinal > 0 ? pro : contra).push({ txt, peso: PESO[k] });
    });
    const r = total ? soma / total : 0;
    const grupo = ks => ks.reduce((a, k) => a + (l[k] && l[k].tag !== 'Sem dados' && !(k === 'retornos' && ctx.intradiario) ? l[k].sinal * PESO[k] : 0), 0);
    const osc = grupo(['ifr', 'esto', 'bb', 'macd']), tend = grupo(['medias', 'adx', 'volume', 'retornos']);
    let frase;
    if (tend < 0 && osc > 0) frase = 'Repique de curto prazo dentro de tendência de baixa: osciladores apontam compra, mas a tendência segue negativa. Comprar contra a tendência é a entrada de maior risco.';
    else if (tend > 0 && osc < 0) frase = 'Correção de curto prazo dentro de tendência de alta: a tendência segue positiva, mas os osciladores perdem fôlego.';
    else if (tend > 0) frase = 'Tendência e momento alinhados para alta.';
    else if (tend < 0) frase = 'Tendência e momento alinhados para baixa.';
    else if (osc > 0) frase = 'Sem tendência definida; os osciladores apontam alta de curto prazo.';
    else if (osc < 0) frase = 'Sem tendência definida; os osciladores apontam queda de curto prazo.';
    else frase = 'Sinais sem direção clara.';
    const ord = a => a.sort((x, y) => y.peso - x.peso).slice(0, 3).map(x => x.txt);
    const sinal = r >= 0.2 ? 1 : r <= -0.2 ? -1 : 0;
    const tag = sinal > 0 ? (tend < 0 ? 'Compra contra a tendência' : 'Compra') : sinal < 0 ? (tend > 0 ? 'Venda contra a tendência' : 'Venda') : 'Neutro';
    return { sinal, tag, forca: Math.round(Math.abs(r) * 100), frase, pro: ord(pro), contra: ord(contra) };
  }

  function leituras(cd, ind, diario, ctx) {
    const l = {
      ifr: lerIfr(cd, ind), macd: lerMacd(cd, ind), medias: lerMedias(cd, ind), bb: lerBollinger(cd, ind),
      esto: lerEsto(cd, ind), adx: lerAdx(cd, ind), volume: lerVolume(cd, ind), retornos: lerRetornos(diario), niveis: lerNiveis(cd, ind, ctx),
    };
    const v = Object.values(l).filter(x => x.tag !== 'Sem dados');
    const comp = v.filter(x => x.sinal > 0).length, vend = v.filter(x => x.sinal < 0).length, neu = v.length - comp - vend;
    const saldo = comp - vend;
    l.consenso = {
      sinal: saldo >= 3 ? 1 : saldo <= -3 ? -1 : 0, tag: saldo >= 3 ? 'Compradora' : saldo <= -3 ? 'Vendedora' : 'Dividida',
      comp, neu, vend, total: v.length,
      texto: `${comp} de ${v.length} leituras compradoras e ${vend} vendedoras no ${ctx.periodo}. Medem o momento do preço, não o valor do ativo.`,
    };
    l.resumo = resumo(l, ctx);
    return l;
  }

  global.Tecnico = { calcular, leituras, retornos };
})(typeof window !== 'undefined' ? window : globalThis);
