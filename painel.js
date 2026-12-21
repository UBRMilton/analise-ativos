// Cartões de análise: mini-gráfico (acompanha o zoom e o cursor do gráfico principal), leitura e comentário.
(function (global) {
  'use strict';
  const W = 300, H = 100, NS = 'http://www.w3.org/2000/svg';
  const f = (x, c = 0) => x == null || isNaN(x) ? '—' : x.toLocaleString('pt-BR', { minimumFractionDigits: c, maximumFractionDigits: c });
  const fv = x => x == null ? '—' : Math.abs(x) >= 1e9 ? f(x / 1e9, 1) + ' bi' : Math.abs(x) >= 1e6 ? f(x / 1e6, 1) + ' mi' : Math.abs(x) >= 1e3 ? f(x / 1e3, 1) + ' mil' : f(x, 0);

  // Definição de cada cartão: título, camadas do mini-gráfico e valor mostrado no cabeçalho
  const CARTOES = [
    { id: 'ifr', titulo: 'IFR (14)', dominio: () => [0, 100], camadas: d => [{ tipo: 'faixa', sup: d.ind.ifr.map(() => 70), inf: d.ind.ifr.map(() => 30), cls: 'zona' }, { tipo: 'h', v: 70 }, { tipo: 'h', v: 30 }, { tipo: 'linha', s: d.ind.ifr, cls: 'l-ifr' }], valor: (d, i) => f(d.ind.ifr[i], 0) },
    { id: 'macd', titulo: 'MACD (12, 26, 9)', zero: true, camadas: d => [{ tipo: 'barras', s: d.ind.macd.hist, cls: v => v >= 0 ? 'b-alta' : 'b-baixa' }, { tipo: 'h', v: 0 }, { tipo: 'linha', s: d.ind.macd.linha, cls: 'l-macd' }, { tipo: 'linha', s: d.ind.macd.sinal, cls: 'l-sinal' }], valor: (d, i) => 'hist ' + f(d.ind.macd.hist[i], d.casas) },
    { id: 'medias', titulo: 'Médias móveis', camadas: d => [{ tipo: 'linha', s: d.c, cls: 'l-preco' }, { tipo: 'linha', s: d.ind.mm21, cls: 'l-mm21' }, { tipo: 'linha', s: d.ind.mm50, cls: 'l-mm50' }, { tipo: 'linha', s: d.ind.mm200, cls: 'l-mm200' }], valor: (d, i) => d.ind.mm200[i] != null ? 'MM200 ' + f(d.ind.mm200[i], d.casas) : 'MM50 ' + f(d.ind.mm50[i], d.casas), legenda: [['l-mm21', 'MM21'], ['l-mm50', 'MM50'], ['l-mm200', 'MM200']] },
    { id: 'bb', titulo: 'Bollinger (20, 2)', camadas: d => [{ tipo: 'faixa', sup: d.ind.bb.sup, inf: d.ind.bb.inf, cls: 'banda' }, { tipo: 'linha', s: d.ind.bb.media, cls: 'l-bbm' }, { tipo: 'linha', s: d.c, cls: 'l-preco' }], valor: (d, i) => { const { sup, inf } = d.ind.bb; return sup[i] == null ? '—' : f((d.c[i] - inf[i]) / (sup[i] - inf[i]) * 100, 0) + '% da faixa'; } },
    { id: 'esto', titulo: 'Estocástico (14, 3, 3)', dominio: () => [0, 100], camadas: d => [{ tipo: 'faixa', sup: d.c.map(() => 80), inf: d.c.map(() => 20), cls: 'zona' }, { tipo: 'h', v: 80 }, { tipo: 'h', v: 20 }, { tipo: 'linha', s: d.ind.esto.k, cls: 'l-macd' }, { tipo: 'linha', s: d.ind.esto.d, cls: 'l-sinal' }], valor: (d, i) => '%K ' + f(d.ind.esto.k[i], 0), legenda: [['l-macd', '%K'], ['l-sinal', '%D']] },
    { id: 'adx', titulo: 'ADX e DI (14)', dominio: (d, a, b) => [0, Math.max(40, ...[d.ind.adx.adx, d.ind.adx.pdi, d.ind.adx.mdi].flatMap(s => s.slice(a, b + 1)).filter(x => x != null))], camadas: d => [{ tipo: 'h', v: 25 }, { tipo: 'linha', s: d.ind.adx.pdi, cls: 'l-alta' }, { tipo: 'linha', s: d.ind.adx.mdi, cls: 'l-baixa' }, { tipo: 'linha', s: d.ind.adx.adx, cls: 'l-preco grossa' }], valor: (d, i) => 'ADX ' + f(d.ind.adx.adx[i], 0), legenda: [['l-preco', 'ADX'], ['l-alta', '+DI'], ['l-baixa', '−DI']] },
    { id: 'volume', titulo: 'Volume e OBV', piso: true, camadas: d => [{ tipo: 'barras', s: d.v, cls: (v, i) => d.c[i] >= d.o[i] ? 'b-alta' : 'b-baixa' }, { tipo: 'linha', s: d.ind.volMedia, cls: 'l-sinal' }, { tipo: 'linha', s: d.ind.obv, cls: 'l-macd', propria: true }], valor: (d, i) => fv(d.v[i]), legenda: [['l-sinal', 'Média 20'], ['l-macd', 'OBV']] },
    { id: 'retornos', titulo: 'Retornos (diário)', colunas: true },
    { id: 'niveis', titulo: 'Suportes e resistências', camadas: d => [{ tipo: 'linha', s: d.c, cls: 'l-preco' }, ...(d.leituras.niveis.niveis ? [{ tipo: 'h', v: d.leituras.niveis.niveis.suporte, cls: 'h-alta', inclui: true }, { tipo: 'h', v: d.leituras.niveis.niveis.resistencia, cls: 'h-baixa', inclui: true }] : [])], valor: (d, i) => 'ATR ' + (d.ind.atr[i] == null ? '—' : f(d.ind.atr[i] / d.c[i] * 100, 1) + '%') },
  ];

  const tagCls = s => s > 0 ? 'tag t-alta' : s < 0 ? 'tag t-baixa' : 'tag t-neutro';
  let dados = null, faixaAtual = null;
  const cartoes = new Map();

  function montar(el) {
    el.innerHTML = '';
    CARTOES.forEach(def => {
      const art = document.createElement('article');
      art.className = 'c analise';
      art.innerHTML = `<header class="ch"><span class="ct"></span><span></span></header>
        <div class="mini"><span class="cv"></span><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true"></svg><div class="cursor" hidden></div><span class="eixo e-sup"></span><span class="eixo e-inf"></span></div>
        <p class="tx"></p>`;
      art.querySelector('.ct').textContent = def.titulo;
      if (def.legenda) {
        const lg = document.createElement('div'); lg.className = 'lg';
        lg.innerHTML = def.legenda.map(([c, t]) => `<span><i class="${c}"></i>${t}</span>`).join('');
        art.querySelector('.mini').appendChild(lg);
      }
      el.appendChild(art);
      cartoes.set(def.id, { def, art, svg: art.querySelector('svg'), cursor: art.querySelector('.cursor'), cv: art.querySelector('.cv'), tag: art.querySelector('.ch span:last-child'), tx: art.querySelector('.tx'), sup: art.querySelector('.e-sup'), inf: art.querySelector('.e-inf') });
    });
  }

  // d = { o,h,l,c,v (série do período), ind, leituras, diario, casas, periodo }
  function atualizar(d) {
    dados = d;
    cartoes.forEach(({ def, tag, tx, art }) => {
      const l = d.leituras[def.id];
      tag.className = tagCls(l.sinal); tag.textContent = l.tag;
      tx.textContent = l.texto;
    });
    desenharRetornos();
    const n = d.c.length;
    desenhar(faixaAtual || { from: Math.max(0, n - 150), to: n - 1 });
  }

  function desenharRetornos() {
    const k = cartoes.get('retornos'); if (!k) return;
    const r = global.Tecnico.retornos(dados.diario);
    const m = Math.max(0.01, ...r.map(x => Math.abs(x.r || 0)));
    k.svg.innerHTML = '';
    const larg = W / r.length;
    const linhaZero = document.createElementNS(NS, 'line');
    Object.entries({ x1: 0, x2: W, y1: H / 2, y2: H / 2, class: 'h0', 'vector-effect': 'non-scaling-stroke' }).forEach(([a, v]) => linhaZero.setAttribute(a, v));
    r.forEach((x, i) => {
      if (x.r == null) return;
      const alt = Math.abs(x.r) / m * (H / 2 - 4), y = x.r >= 0 ? H / 2 - alt : H / 2;
      const rect = document.createElementNS(NS, 'rect');
      Object.entries({ x: i * larg + larg * 0.25, y, width: larg * 0.5, height: Math.max(alt, 0.5), class: x.r >= 0 ? 'b-alta forte' : 'b-baixa forte' }).forEach(([a, v]) => rect.setAttribute(a, v));
      k.svg.appendChild(rect);
    });
    k.svg.appendChild(linhaZero);
    k.sup.textContent = ''; k.inf.textContent = '';
    let rot = k.art.querySelector('.rot');
    if (!rot) { rot = document.createElement('div'); rot.className = 'rot'; k.art.querySelector('.mini').after(rot); }
    rot.innerHTML = r.map(x => `<span><b class="${x.r == null ? '' : x.r >= 0 ? 'c-alta' : 'c-baixa'}">${x.r == null ? '—' : (x.r > 0 ? '+' : '') + f(x.r * 100, 1) + '%'}</b>${x.rot}</span>`).join('');
    k.cv.textContent = '';
  }

  function desenhar(r) {
    if (!dados) return;
    const n = dados.c.length;
    const a = Math.max(0, Math.floor(r.from)), b = Math.min(n - 1, Math.ceil(r.to));
    if (b - a < 2) return;
    faixaAtual = r;
    cartoes.forEach(k => {
      if (k.def.colunas) return;
      const camadas = k.def.camadas(dados);
      let lo, hi;
      if (k.def.dominio) [lo, hi] = k.def.dominio(dados, a, b);
      else {
        lo = Infinity; hi = -Infinity;
        camadas.forEach(cm => {
          if (cm.propria) return;
          const vals = cm.tipo === 'faixa' ? [...cm.sup.slice(a, b + 1), ...cm.inf.slice(a, b + 1)] : cm.tipo === 'h' ? (cm.inclui || k.def.zero ? [cm.v] : []) : cm.s.slice(a, b + 1);
          vals.forEach(v => { if (v != null && isFinite(v)) { if (v < lo) lo = v; if (v > hi) hi = v; } });
        });
        if (k.def.zero) { const m = Math.max(Math.abs(lo), Math.abs(hi)); lo = -m; hi = m; }
        if (k.def.piso) lo = 0;
        if (!isFinite(lo)) { lo = 0; hi = 1; }
        const folga = (hi - lo || Math.abs(hi) || 1) * 0.08; if (!k.def.piso) lo -= folga; hi += folga;
      }
      const X = i => (i - a) / (b - a) * W;
      const Y = (v, l = lo, h = hi) => H - (v - l) / (h - l || 1) * H;
      const passo = Math.max(1, Math.ceil((b - a) / 320));
      let html = '';
      camadas.forEach(cm => {
        if (cm.tipo === 'h') { if (cm.v != null && cm.v >= lo && cm.v <= hi) html += `<line x1="0" x2="${W}" y1="${Y(cm.v)}" y2="${Y(cm.v)}" class="${cm.cls || 'h0'}" vector-effect="non-scaling-stroke"/>`; return; }
        if (cm.tipo === 'faixa') {
          const cima = [], baixo = [];
          for (let i = a; i <= b; i += passo) if (cm.sup[i] != null) { cima.push(`${X(i)},${Y(cm.sup[i])}`); baixo.unshift(`${X(i)},${Y(cm.inf[i])}`); }
          if (cima.length) html += `<polygon points="${cima.concat(baixo).join(' ')}" class="${cm.cls}"/>`;
          return;
        }
        if (cm.tipo === 'barras') {
          const larg = Math.max(W / (b - a + 1) * 0.7 * passo, 0.6), base = Y(Math.max(lo, 0));
          for (let i = a; i <= b; i += passo) {
            let v = cm.s[i]; if (v == null) continue;
            if (passo > 1) for (let j = i + 1; j < i + passo && j <= b; j++) if (cm.s[j] != null && Math.abs(cm.s[j]) > Math.abs(v)) v = cm.s[j];
            const y = Y(v), top = Math.min(y, base);
            html += `<rect x="${X(i) - larg / 2}" y="${top}" width="${larg}" height="${Math.max(Math.abs(base - y), 0.4)}" class="${cm.cls(v, i)}"/>`;
          }
          return;
        }
        // linha; "propria" usa escala própria (ex.: OBV sobre o volume)
        let l2 = lo, h2 = hi;
        if (cm.propria) { const vs = cm.s.slice(a, b + 1).filter(v => v != null); l2 = Math.min(...vs); h2 = Math.max(...vs); const fo = (h2 - l2 || 1) * 0.1; l2 -= fo; h2 += fo; }
        const pts = [];
        for (let i = a; i <= b; i += passo) if (cm.s[i] != null) pts.push(`${X(i).toFixed(1)},${Y(cm.s[i], l2, h2).toFixed(1)}`);
        if (b % passo && cm.s[b] != null) pts.push(`${X(b).toFixed(1)},${Y(cm.s[b], l2, h2).toFixed(1)}`);
        if (pts.length > 1) html += `<polyline points="${pts.join(' ')}" class="${cm.cls}" vector-effect="non-scaling-stroke"/>`;
      });
      k.svg.innerHTML = html;
      k.faixa = [a, b];
      const casas = k.def.dominio ? 0 : Math.abs(hi) >= 1000 ? 0 : dados.casas;
      k.sup.textContent = k.def.piso ? fv(hi) : f(hi, casas); k.inf.textContent = k.def.piso ? '' : f(lo, casas);
      if (k.def.valor) k.cv.textContent = k.def.valor(dados, n - 1);
    });
  }

  function cursor(i) {
    if (!dados) return;
    cartoes.forEach(k => {
      if (k.def.colunas || !k.faixa) return;
      const [a, b] = k.faixa;
      const dentro = i != null && i >= a && i <= b;
      k.cursor.hidden = !dentro;
      if (dentro) k.cursor.style.left = ((i - a) / (b - a) * 100) + '%';
      if (k.def.valor) k.cv.textContent = k.def.valor(dados, i == null ? dados.c.length - 1 : i);
    });
  }

  let pedido = null;
  function faixa(r) {
    if (!r) return;
    if (pedido) cancelAnimationFrame(pedido);
    pedido = requestAnimationFrame(() => { pedido = null; desenhar(r); });
  }
  function reiniciarFaixa() { faixaAtual = null; }

  global.Painel = { montar, atualizar, faixa, cursor, reiniciarFaixa };
})(window);
