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

  // Resultado do teste histórico (fixo: foi medido antes de cada robô ser ligado)
  const ROBOS = {
    dt: {
      rota: '/estado-dt', nome: 'Queda súbita', ritmo: 'day trade, cerca de 1 hora por operação',
      parado: 'O robô deixa ordens de compra 5% abaixo do preço e espera uma queda súbita.',
      regra: r => [['Compra', `ordem ${n(r.ordem * 100, 0)}% abaixo do preço`], ['A ordem é refeita', 'a cada 5 min'], ['Vende com ganho de', n(r.alvo * 100, 0) + '%'], ['Ou, no máximo, depois de', n(r.velas / 12, 0) + ' h'], ['Pausa na mesma moeda', n(r.pausa / 12, 0) + ' h'], ['Por moeda', n(r.fracao * 100, 0) + '% do saldo'], ['Custo por lado', `${n(r.taxa * 100, 2)}% a ${n(r.custo * 100, 2)}%`]],
      provas: [['Período', 'jan/22 a jun/25', 'jul/25 a dez/26'], ['Resultado do robô', '+33%', '+3%'], ['Segurar as 20 moedas', '−11%', '−61%'], ['Maior queda do robô', '−9%', '−13%'], ['Operações', '594', '187'], ['Operações com lucro', '85%', '78%'], ['Em 24 moedas não usadas na escolha', '+41%', '+4%'], ['Com execução ruim', '+21%', '−6%'], ['Sem os 5 melhores dias', '+23%', '−2%']],
      situacao: 'A regra foi a única família que sobreviveu entre 294 versões de compra testadas em velas de 5 minutos a 1 hora. Mesmo assim, o ganho encolheu no período final e vira prejuízo se as ordens forem executadas com atraso e taxa maior. Ela não tem stop: em testes, o stop piorou o resultado.',
    },
    panico: {
      rota: '/estado', nome: 'Pânico', ritmo: 'até 24 horas por operação',
      parado: 'O robô fica parado até alguma moeda cair mais de 12% em 24 horas.',
      regra: r => [['Compra', `queda acima de ${n(r.queda * 100, 0)}% em 24 h`], ['Vende', r.horas + ' h depois'], ['Stop', r.stop ? `−${n(r.stop * 100, 0)}%` : 'sem stop'], ['Por operação', n(r.fracao * 100, 0) + '% do saldo'], ['Máximo aplicado', n(Math.min(1, r.fracao * r.maxPos) * 100, 0) + '% do saldo'], ['Custo por lado', n(r.custo * 100, 2) + '%']],
      provas: [['Período', 'fev/22 a jun/25', 'jul/25 a dez/26'], ['Resultado do robô', '+68%', '+6%'], ['Segurar as 20 moedas', '+14%', '−56%'], ['Maior queda do robô', '−15%', '−6%'], ['Operações', '568', '164'], ['Operações com lucro', '65%', '56%'], ['Com custo de 0,50% por lado', '+37%', '0%'], ['Sem os 2 melhores dias', '+46%', '+0,1%']],
      situacao: 'A regra foi a melhor de 90 testadas, e parte do resultado pode ser sorte. O ganho do período final veio quase todo de dois dias de pânico.',
    },
  };
  let atual = 'dt';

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
    const r = e.regra, res = e.total / r.capital - 1, ops = e.ops, ac = ops.filter(o => o.ret > 0).length;
    const dd = e.maiorQueda || 0;
    const atras = !e.replay && Date.now() / 1000 - (e.ultima || e.inicio) > (atual === 'dt' ? 1 : 3) * 3600;
    const kpi = (r, v, c = '', s = '') => `<div class="rk"><span class="mut">${r}</span><b class="num ${c}">${v}</b><span class="mut">${s}</span></div>`;
    const lin = (a, b) => `<tr><td>${a}</td><td class="num dir-t">${b}</td></tr>`;
    return `${e.replay ? `<p class="rav"><b>Isto é uma repetição do passado, não o robô ao vivo.</b> Preços reais de ${esc(e.replay)}, com dinheiro fictício.</p>` : atras ? '<p class="rav">O robô está sem atualizar há mais tempo que o normal.</p>' : ''}
    <div class="rks">${kpi('Saldo fictício', 'US$ ' + n(e.total, 0), '', 'começou com US$ ' + n(r.capital, 0))}${kpi('Resultado', sinal(res * 100) + '%', cor(res), 'custos já descontados')}${kpi('Maior queda', (dd > 0 ? '−' : '') + n(dd * 100, 1) + '%', '', atual === 'dt' ? 'medida a cada 5 min' : 'medida hora a hora')}${kpi('Operações', ops.length, '', ops.length ? n(100 * ac / ops.length, 0) + '% com lucro' : 'nenhuma ainda')}</div>
    <p class="ct rt">Resultado por mês <span class="mut">US$ fictícios</span></p><div class="rgr">${colunas(meses(e))}</div>
    <div class="r2"><div><p class="ct rt">Abertas agora</p>${e.pos.length ? `<table class="t"><thead><tr><th>Moeda</th><th class="dir-t">Compra</th><th class="dir-t">Agora</th><th class="dir-t">%</th></tr></thead><tbody>${e.pos.map(p => { const v = (p.ultimo / p.preco - 1) * 100; return `<tr><td>${esc(p.m)}</td><td class="num dir-t">${preco(p.preco)}</td><td class="num dir-t">${preco(p.ultimo)}</td><td class="num dir-t ${cor(v)}">${sinal(v)}</td></tr>`; }).join('')}</tbody></table>` : `<p class="mut rv">Nenhuma. ${R.parado}</p>`}
      <p class="ct rt">Últimas operações</p><table class="t"><thead><tr><th>Moeda</th><th>Compra</th><th class="dir-t">${atual === 'dt' ? 'Duração' : 'Queda antes'}</th><th class="dir-t">Resultado</th></tr></thead><tbody>${ops.slice(-8).reverse().map(o => `<tr><td>${esc(o.m)}</td><td class="num">${dt(o.abre, true).replace(',', '')}</td><td class="num dir-t">${atual === 'dt' ? dur(o.fecha - o.abre) : sinal(o.queda * 100) + '%'}</td><td class="num dir-t ${cor(o.ret)}">${sinal(o.ret * 100)}%${o.motivo === 'stop' ? ' stop' : ''}</td></tr>`).join('') || '<tr><td colspan="4" class="mut">Nenhuma ainda.</td></tr>'}</tbody></table></div>
    <div><p class="ct rt">Regra em teste</p><table class="t"><tbody>${R.regra(r).map(l => lin(...l)).join('')}</tbody></table>
      <p class="ct rt">Teste com dados históricos</p><table class="t"><thead><tr>${R.provas[0].map((x, i) => `<th${i ? ' class="dir-t"' : ''}>${x}</th>`).join('')}</tr></thead><tbody>${R.provas.slice(1).map(l => `<tr>${l.map((x, i) => `<td${i ? ' class="num dir-t"' : ''}>${x || '—'}</td>`).join('')}</tr>`).join('')}</tbody></table></div></div>
    <p class="mut cart-regras"><b>Situação: em teste, não aprovada para dinheiro real.</b> ${R.situacao} Simulação: nenhuma ordem é enviada e nenhuma conta de corretora está ligada.</p>`;
  }
  async function mostrar(qual) {
    atual = qual; const c = $('roboCorpo'), R = ROBOS[qual]; $('roboInfo').textContent = '';
    document.querySelectorAll('[data-robo]').forEach(b => b.setAttribute('aria-pressed', b.dataset.robo === qual));
    try {
      let e;
      if (window.SNAPSHOT) e = window.SNAPSHOT['/robo' + R.rota];
      else {
        const base = (window.CONFIG && window.CONFIG.ROBO_URL || '').replace(/\/$/, '');
        if (!base) { c.innerHTML = '<p class="mut">O robô simulado ainda não foi ligado.</p>'; return; }
        c.innerHTML = '<p class="mut">Carregando…</p>';
        const r = await fetch(base + R.rota); e = await r.json(); if (!r.ok) throw new Error(e.erro || 'sem resposta');
      }
      if (atual !== qual) return;
      c.innerHTML = tela(e, R); c.scrollTop = 0;
      $('roboInfo').textContent = e.replay ? R.ritmo : e.ultima ? 'preços de ' + dt(e.ultima + (qual === 'dt' ? 300 : 0), true) : 'aguardando a primeira leitura';
    } catch (x) { if (atual === qual) c.innerHTML = `<p class="mut">Não consegui ler o robô: ${esc(x.message)}</p>`; }
  }
  $('abrirRobo').addEventListener('click', () => { $('dlgRobo').showModal(); mostrar(atual); });
  document.querySelectorAll('[data-robo]').forEach(b => b.addEventListener('click', () => mostrar(b.dataset.robo)));
  $('roboFechar').addEventListener('click', () => $('dlgRobo').close());
})();
