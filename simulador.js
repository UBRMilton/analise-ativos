// Tela do robô simulado: só lê o estado do Worker do robô e desenha. Não envia ordens.
(function () {
  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const n = (x, c = 2) => x == null || !isFinite(x) ? '—' : x.toLocaleString('pt-BR', { minimumFractionDigits: c, maximumFractionDigits: c });
  const sinal = (x, c = 1) => (+x.toFixed(c) > 0 ? '+' : +x.toFixed(c) < 0 ? '−' : '') + n(Math.abs(x), c);
  const cor = x => x > 0 ? 'c-alta' : x < 0 ? 'c-baixa' : '';
  const dt = (t, hora) => new Date(t * 1000).toLocaleString('pt-BR', hora ? { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'America/Fortaleza' } : { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' });
  const preco = x => n(x, x >= 100 ? 2 : x >= 1 ? 3 : 5);
  const dur = s => s < 3600 ? Math.round(s / 60) + ' min' : Math.floor(s / 3600) + 'h' + String(Math.round(s % 3600 / 60)).padStart(2, '0');
  const MES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

  // Regras em palavras e resultado do teste histórico (fixo: medido antes de cada robô ser ligado)
  const P1 = 'jan/22 a jun/25', P2 = 'jul/25 a dez/26';
  const provas = (a, extra = []) => [['Período', P1, P2], ['Resultado do robô', a[0], a[1]], ['Segurar as moedas', a[2], a[3]], ['Maior queda do robô', a[4], a[5]], ['Operações', a[6], a[7]], ['Operações com lucro', a[8], a[9]], ...extra];
  const ordem = r => [['Compra', `ordem ${n(r.ordem * 100, 0)}% abaixo do preço`], ['A ordem é refeita', 'a cada 5 min'], ['Vende com ganho de', n(r.alvo * 100, 0) + '%'], ['Ou, no máximo, depois de', n(r.velas / 12, 0) + ' h'], ['Pausa na mesma moeda', n(r.pausa / 12, 0) + ' h'], ['Por moeda', n(r.fracao * 100, 0) + '% do saldo'], ['Custo por lado', `${n(r.taxa * 100, 2)}% a ${n(r.custo * 100, 2)}%`]];
  const sinalR = (...l) => r => [...l, ['No máximo', n(r.velas / 12, 0) + ' h'], ['Por moeda', n(r.fracao * 100, 0) + '% do saldo'], ['Custo por lado', n(r.custo * 100, 2) + '%']];
  const ROBOS = {
    subita: { nome: 'Queda súbita', curto: 'Súbita', parado: 'O robô deixa ordens de compra 5% abaixo do preço e espera uma queda súbita.', regra: ordem,
      provas: provas(['+33%', '+3%', '−11%', '−61%', '−9%', '−13%', '594', '187', '85%', '78%'], [['Em 24 moedas não usadas na escolha', '+41%', '+4%'], ['Com execução ruim', '+21%', '−6%'], ['Sem os 5 melhores dias', '+23%', '−2%']]),
      situacao: 'Única ideia que sobreviveu entre 294 versões de compra testadas. Mesmo assim, o ganho encolheu no período final e vira prejuízo com atraso e taxa maior. Não tem stop: em testes, o stop piorou o resultado.' },
    curta: { nome: 'Queda curta', curto: 'Curta', parado: 'Igual ao Queda súbita, com a ordem 3% abaixo do preço.', regra: ordem,
      provas: provas(['+32%', '−9%', '−11%', '−61%', '−13%', '−33%', '2.004', '519', '72%', '63%']), situacao: 'Opera quase o triplo do Queda súbita, com ganho menor em cada operação. Perdeu no período final.' },
    volateis: { nome: 'Queda nas voláteis', curto: 'Voláteis', parado: 'Mesma regra do Queda súbita, em 20 moedas mais agitadas (ZEC, NEAR, PEPE, SUI, WIF e outras).', regra: ordem,
      provas: provas(['+41%', '+2%', '—', '+8%', '−8%', '−50%', '784', '325', '87%', '81%'], [['Com execução ruim', '+23%', '−8%']]), situacao: 'Mais oportunidades e muito mais risco: em um dia de pânico, o saldo chegou a cair pela metade antes de se recuperar. A lista foi feita com as moedas líquidas de hoje, o que favorece o teste antigo.' },
    panico: { nome: 'Pânico', curto: 'Pânico', parado: 'O robô fica parado até alguma moeda cair mais de 12% em 24 horas.',
      regra: r => [['Compra', `queda acima de ${n(r.queda * 100, 0)}% em 24 h`], ['Vende', r.horas + ' h depois'], ['Stop', r.stop ? `−${n(r.stop * 100, 0)}%` : 'sem stop'], ['Por operação', n(r.fracao * 100, 0) + '% do saldo'], ['Máximo aplicado', n(Math.min(1, r.fracao * r.maxPos) * 100, 0) + '% do saldo'], ['Custo por lado', n(r.custo * 100, 2) + '%']],
      provas: [['Período', 'fev/22 a jun/25', P2], ['Resultado do robô', '+68%', '+6%'], ['Segurar as moedas', '+20%', '−61%'], ['Maior queda do robô', '−15%', '−6%'], ['Operações', '568', '164'], ['Operações com lucro', '65%', '56%'], ['Com custo de 0,50% por lado', '+37%', '0%'], ['Sem os 2 melhores dias', '+46%', '+0,1%']],
      situacao: 'Foi a melhor de 90 regras testadas, e parte do resultado pode ser sorte. O ganho do período final veio quase todo de dois dias de pânico.' },
    repique: { nome: 'Repique do IFR', curto: 'Repique', parado: 'Espera o IFR de 1 hora voltar a subir de 30, com o Bitcoin em tendência de alta.', regra: sinalR(['Compra', 'IFR(14) volta a subir de 30'], ['Só se', 'BTC acima da média de 200 h'], ['Vende', 'IFR acima de 50']),
      provas: provas(['+1%', '+1%', '−11%', '−61%', '−15%', '−5%', '1.039', '426', '60%', '61%']), situacao: 'A melhor das regras clássicas nos testes, mas empatou: ganhou só o suficiente para pagar as taxas.' },
    volume: { nome: 'Volume forte', curto: 'Volume', parado: 'Espera uma vela de 1 hora com volume três vezes maior que o normal e alta forte.', regra: sinalR(['Compra', 'volume 3x a média, com alta forte'], ['Só se', 'BTC acima da média de 200 h'], ['Vende', 'por tempo']),
      provas: provas(['−6%', '−16%', '−11%', '−61%', '−26%', '−28%', '2.328', '962', '44%', '42%']), situacao: 'Perdeu nos dois períodos do teste. Está aqui como experiência.' },
    rompimento: { nome: 'Rompimento do dia', curto: 'Rompim.', parado: 'Espera o preço passar da abertura do dia mais 70% da variação da véspera.', regra: sinalR(['Compra', 'abertura + 70% da amplitude da véspera'], ['Só se', 'abertura acima da média de 5 dias'], ['Vende', 'no fim do dia (21h)']),
      provas: provas(['−17%', '−5%', '−11%', '−61%', '−35%', '−14%', '3.382', '1.187', '43%', '44%']), situacao: 'Regra famosa, de Larry Williams. Perdeu nos dois períodos do teste. Está aqui como experiência.' },
    tendencia: { nome: 'Tendência (Ichimoku)', curto: 'Tendênc.', parado: 'Espera o cruzamento do Ichimoku acima da nuvem, com o Bitcoin em tendência de alta.', regra: sinalR(['Compra', 'cruzamento acima da nuvem (1 h)'], ['Só se', 'BTC acima da média de 200 h'], ['Vende', 'quando o cruzamento se desfaz']),
      provas: provas(['−4%', '−35%', '−11%', '−61%', '−28%', '−39%', '4.372', '1.473', '39%', '32%']), situacao: 'Perdeu nos dois períodos do teste. Está aqui como experiência.' },
    sorteio: { nome: 'Sorteio (controle)', curto: 'Sorteio', controle: true, parado: 'Compra moedas sorteadas, cerca de 2 por dia.', regra: sinalR(['Compra', 'sorteio, cerca de 2 por dia'], ['Vende', 'por tempo']),
      provas: provas(['−28%', '−11%', '−11%', '−61%', '−28%', '−11%', '2.497', '1.071', '38%', '38%']), situacao: 'Não é candidato. Serve de régua: um robô só tem mérito se for melhor que o sorteio.' },
  };
  let atual = null, dados = null;

  function meses(e) {
    const fim = new Map(); // último saldo conhecido de cada mês
    e.dias.forEach(([t, v], i) => { const prox = e.dias[i + 1]; const d = new Date(t * 1000); fim.set(d.getUTCFullYear() * 12 + d.getUTCMonth(), prox ? prox[1] : e.total); });
    let ant = e.regra.capital;
    return [...fim].map(([k, v]) => { const r = { m: k % 12, a: Math.floor(k / 12), v: v - ant }; ant = v; return r; });
  }
  function colunas(ms) {
    const L = window.innerWidth < 640 ? 330 : 760, A = 170, e = 46, b = 30, t = 14, h = A - b - t, w = (L - e) / Math.max(ms.length, 6);
    const mx = Math.max(50, ...ms.map(x => x.v)), mn = Math.min(0, ...ms.map(x => x.v)), y = v => t + h * (mx - v) / (mx - mn);
    const passo = [50, 100, 200, 500, 1000, 2000, 5000].find(p => (mx - mn) / p <= 5) || 10000;
    let s = '';
    for (let g = Math.ceil(mn / passo) * passo; g <= mx; g += passo) s += `<line x1="${e}" x2="${L}" y1="${y(g)}" y2="${y(g)}" class="${g === 0 ? 'rz' : 'rg'}"/><text x="${e - 6}" y="${y(g) + 4}" text-anchor="end">${g < 0 ? '−' : ''}${n(Math.abs(g), 0)}</text>`;
    ms.forEach((x, i) => {
      const x0 = e + i * w + w * .2, y0 = Math.min(y(x.v), y(0)), hh = Math.max(Math.abs(y(x.v) - y(0)), x.v ? 1.5 : 0), rot = `${MES[x.m]}/${String(x.a).slice(2)}`;
      s += `<g class="col"><rect x="${e + i * w}" y="${t}" width="${w}" height="${h}" fill="transparent"/><rect x="${x0}" y="${y0}" width="${w * .6}" height="${hh}" rx="1.5" class="${x.v >= 0 ? 'ca' : 'cb'}"/><title>${rot}: ${sinal(x.v, 0)} dólares fictícios</title></g>`;
      if (ms.length <= 9 || i % 3 === 0) s += `<text x="${e + (i + .5) * w}" y="${A - 9}" text-anchor="middle">${rot}</text>`;
    });
    return `<svg viewBox="0 0 ${L} ${A}" role="img" aria-label="Resultado por mês, em dólares fictícios">${s}</svg>`;
  }
  function tela(e, R) {
    const r = e.regra, res = e.total / r.capital - 1, ops = e.ops, qt = e.n ?? ops.length, ac = e.n != null ? e.ganhos || 0 : ops.filter(o => o.ret > 0).length;
    const dd = e.maiorQueda || 0;
    const atras = !e.replay && Date.now() / 1000 - (e.ultima || e.inicio) > (atual !== 'panico' ? 1 : 3) * 3600;
    const kpi = (r, v, c = '', s = '') => `<div class="rk"><span class="mut">${r}</span><b class="num ${c}">${v}</b><span class="mut">${s}</span></div>`;
    const lin = (a, b) => `<tr><td>${a}</td><td class="num dir-t">${b}</td></tr>`;
    return `${e.replay ? `<p class="rav"><b>Isto é uma repetição do passado, não o robô ao vivo.</b> Preços reais de ${esc(e.replay)}, com dinheiro fictício.</p>` : atras ? '<p class="rav">O robô está sem atualizar há mais tempo que o normal.</p>' : ''}
    <div class="rks">${kpi('Saldo fictício', 'US$ ' + n(e.total, 0), '', 'começou com US$ ' + n(r.capital, 0))}${kpi('Resultado', sinal(res * 100) + '%', cor(res), 'custos já descontados')}${kpi('Maior queda', (dd > 0 ? '−' : '') + n(dd * 100, 1) + '%', '', atual !== 'panico' ? 'medida a cada 5 min' : 'medida hora a hora')}${kpi('Operações', n(qt, 0), '', qt ? n(100 * ac / qt, 0) + '% com lucro' : 'nenhuma ainda')}</div>
    <p class="ct rt">Resultado por mês <span class="mut">US$ fictícios</span></p><div class="rgr">${colunas(meses(e))}</div>
    <div class="r2"><div><p class="ct rt">Abertas agora</p>${e.pos.length ? `<table class="t"><thead><tr><th>Moeda</th><th class="dir-t">Compra</th><th class="dir-t">Agora</th><th class="dir-t">%</th></tr></thead><tbody>${e.pos.map(p => { const v = (p.ultimo / p.preco - 1) * 100; return `<tr><td>${esc(p.m)}</td><td class="num dir-t">${preco(p.preco)}</td><td class="num dir-t">${preco(p.ultimo)}</td><td class="num dir-t ${cor(v)}">${sinal(v)}</td></tr>`; }).join('')}</tbody></table>` : `<p class="mut rv">Nenhuma. ${R.parado}</p>`}
      <p class="ct rt">Últimas operações</p><table class="t"><thead><tr><th>Moeda</th><th>Compra</th><th class="dir-t">${atual !== 'panico' ? 'Duração' : 'Queda antes'}</th><th class="dir-t">Resultado</th></tr></thead><tbody>${ops.slice(-8).reverse().map(o => `<tr><td>${esc(o.m)}</td><td class="num">${dt(o.abre, true).replace(',', '')}</td><td class="num dir-t">${atual !== 'panico' ? dur(o.fecha - o.abre) : sinal(o.queda * 100) + '%'}</td><td class="num dir-t ${cor(o.ret)}">${sinal(o.ret * 100)}%${o.motivo === 'stop' ? ' stop' : ''}</td></tr>`).join('') || '<tr><td colspan="4" class="mut">Nenhuma ainda.</td></tr>'}</tbody></table></div>
    <div><p class="ct rt">Regra em teste</p><table class="t"><tbody>${R.regra(r).map(l => lin(...l)).join('')}</tbody></table>
      <p class="ct rt">Teste com dados históricos</p><table class="t"><thead><tr>${R.provas[0].map((x, i) => `<th${i ? ' class="dir-t"' : ''}>${x}</th>`).join('')}</tr></thead><tbody>${R.provas.slice(1).map(l => `<tr>${l.map((x, i) => `<td${i ? ' class="num dir-t"' : ''}>${x || '—'}</td>`).join('')}</tr>`).join('')}</tbody></table></div></div>
    <p class="mut cart-regras"><b>Situação: em teste, não aprovada para dinheiro real.</b> ${R.situacao} Simulação: nenhuma ordem é enviada e nenhuma conta de corretora está ligada.</p>`;
  }
  const lista = d => Object.keys(ROBOS).map(id => ({ id, R: ROBOS[id], e: id === 'panico' ? d.panico : id === 'volateis' ? d.vol && d.vol.robos.volateis : d.liga && d.liga.robos[id] })).filter(x => x.e);
  function placar(d) {
    const L = lista(d).map(x => ({ ...x, res: 100 * (x.e.total / x.e.regra.capital - 1), qt: x.e.n ?? x.e.ops.length, ac: x.e.n != null ? x.e.ganhos || 0 : x.e.ops.filter(o => o.ret > 0).length }));
    const seg = d.liga && d.liga.ref ? d.liga.ref.total / 100 - 100 : null, ult = Math.max(...L.map(x => x.e.ultima)), atras = !d.replay && Date.now() / 1000 - ult > 3600;
    const cs = [...L.map(x => ({ r: x.R.curto, v: x.res, c: x.R.controle, t: x.R.nome })), ...(seg == null ? [] : [{ r: 'Segurar', v: seg, c: true, t: 'Segurar as 20 moedas' }])];
    const mob = window.innerWidth < 640, W = mob ? 330 : 760, A = mob ? 190 : 180, e = 40, b = mob ? 38 : 26, t = 16, h = A - b - t, w = (W - e - (mob ? 8 : 0)) / cs.length;
    const M = Math.max(1, ...cs.map(x => x.v)), m = Math.min(0, ...cs.map(x => x.v)), y = v => t + h * (M - v) / (M - m), ps = [0.5, 1, 2, 5, 10, 20, 50].find(p => (M - m) / p <= 5) || 100;
    let g = ''; for (let k = Math.ceil(m / ps) * ps; k <= M; k += ps) g += `<line x1="${e}" x2="${W}" y1="${y(k)}" y2="${y(k)}" class="${k === 0 ? 'rz' : 'rg'}"/><text x="${e - 6}" y="${y(k) + 4}" text-anchor="end">${k < 0 ? '−' : ''}${n(Math.abs(k), ps < 1 ? 1 : 0)}%</text>`;
    cs.forEach((x, i) => { const y0 = Math.min(y(x.v), y(0)), hh = Math.max(Math.abs(y(x.v) - y(0)), Math.abs(x.v) > 0.005 ? 1.5 : 0); g += `<g class="col"><rect x="${e + i * w}" y="${t}" width="${w}" height="${h}" fill="transparent"/><rect x="${e + (i + .22) * w}" y="${y0}" width="${w * .56}" height="${hh}" rx="1.5" class="${x.c ? 'cc' : x.v >= 0 ? 'ca' : 'cb'}"/><title>${esc(x.t)}: ${sinal(x.v)}%</title></g><text x="${e + (i + .5) * w}" y="${A - (mob ? (i % 2 ? 8 : 22) : 8)}" text-anchor="middle">${esc(x.r)}</text>`; });
    const lin = x => `<tr class="lk" data-robo="${x.id}" tabindex="0" role="button"><td>${esc(x.R.nome)}</td><td class="num dir-t ${cor(x.res)}">${sinal(x.res)}%</td><td class="num dir-t">${n(x.qt, 0)}</td><td class="num dir-t so-largo">${x.qt ? n(100 * x.ac / x.qt, 0) + '%' : '—'}</td><td class="num dir-t">${(x.e.maiorQueda || 0) > 0.0005 ? '−' : ''}${n(100 * (x.e.maiorQueda || 0), 1)}%</td><td class="num dir-t so-largo">${x.R.provas[1][1]}</td><td class="num dir-t so-largo">${x.R.provas[1][2]}</td></tr>`;
    return `${d.replay ? `<p class="rav"><b>Isto é uma repetição do passado, não os robôs ao vivo.</b> Preços reais de ${esc(d.replay)}, com dinheiro fictício.</p>` : atras ? '<p class="rav">Os robôs estão sem atualizar há mais de 1 hora.</p>' : ''}
    <p class="ct rt" style="margin-top:0">Resultado de cada robô <span class="mut">cada um começou com US$ 10.000 fictícios${d.replay ? '' : ', em ' + dt(d.liga ? d.liga.inicio : ult, false)}</span></p>
    <div class="rgr"><svg viewBox="0 0 ${W} ${A}" role="img" aria-label="Resultado de cada robô, em %">${g}</svg></div>
    <table class="t"><thead><tr><th>Robô</th><th class="dir-t">Resultado</th><th class="dir-t">Operações</th><th class="dir-t so-largo">Com lucro</th><th class="dir-t">Maior queda</th><th class="dir-t so-largo">Teste até jun/25</th><th class="dir-t so-largo">Teste depois</th></tr></thead><tbody>${[...L].sort((a, b) => b.res - a.res).map(lin).join('')}${seg == null ? '' : `<tr><td class="mut">Segurar as 20 moedas</td><td class="num dir-t ${cor(seg)}">${sinal(seg)}%</td><td class="num dir-t">—</td><td class="so-largo"></td><td></td><td class="so-largo"></td><td class="so-largo"></td></tr>`}</tbody></table>
    <p class="mut cart-regras"><b>Toque em um robô para ver a regra e as operações.</b> Com tantos robôs, algum vai liderar só por sorte. Por isso, o critério foi fixado antes: só vira candidato a dinheiro real quem tiver 3 meses e 100 operações, lucro já com os custos, lucro mesmo sem os 3 melhores dias e resultado melhor que o do Sorteio. Simulação: nenhuma ordem é enviada.</p>`;
  }
  function desenhar() {
    const c = $('roboCorpo'), d = dados, x = atual && lista(d).find(k => k.id === atual);
    $('roboVoltar').hidden = !x; $('roboNome').textContent = x ? x.R.nome : 'Robôs de cripto';
    if (x) c.innerHTML = tela(d.replay ? { ...x.e, replay: d.replay } : x.e, x.R); else c.innerHTML = placar(d);
    c.scrollTop = 0; $('roboInfo').textContent = d.replay ? '' : 'preços de ' + dt((x ? x.e : d.liga || d.panico).ultima + (x && x.id === 'panico' ? 0 : 300), true);
  }
  async function abrir() {
    const c = $('roboCorpo'); $('dlgRobo').showModal(); atual = null; $('roboVoltar').hidden = true; $('roboNome').textContent = 'Robôs de cripto';
    try {
      if (window.SNAPSHOT) dados = window.SNAPSHOT['/robo/liga'];
      else {
        const base = (window.CONFIG && window.CONFIG.ROBO_URL || '').replace(/\/$/, '');
        if (!base) { c.innerHTML = '<p class="mut">Os robôs simulados ainda não foram ligados.</p>'; return; }
        c.innerHTML = '<p class="mut">Carregando…</p>';
        const r = await fetch(base + '/liga'), j = await r.json(); if (!r.ok) throw new Error(j.erro || 'sem resposta');
        dados = j;
      }
      if (!lista(dados).length) { c.innerHTML = '<p class="mut">Os robôs ainda não fizeram a primeira leitura.</p>'; return; }
      desenhar();
    } catch (x) { c.innerHTML = `<p class="mut">Não consegui ler os robôs: ${esc(x.message)}</p>`; }
  }
  const escolhe = ev => { const l = ev.target.closest('[data-robo]'); if (l) { atual = l.dataset.robo; desenhar(); } };
  $('abrirRobo').addEventListener('click', abrir);
  $('roboCorpo').addEventListener('click', escolhe);
  $('roboCorpo').addEventListener('keydown', ev => { if (ev.key === 'Enter' || ev.key === ' ') { if (ev.target.closest('[data-robo]')) ev.preventDefault(); escolhe(ev); } });
  $('roboVoltar').addEventListener('click', () => { atual = null; desenhar(); });
  $('roboFechar').addEventListener('click', () => $('dlgRobo').close());
})();
