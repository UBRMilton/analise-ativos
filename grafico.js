// Gráfico principal: candles, volume, médias, Bollinger e, se ligados, painéis de IFR e MACD.
// Biblioteca gratuita TradingView Lightweight Charts (licença Apache 2.0).
(function (global) {
  'use strict';
  const LWC = global.LightweightCharts;
  const FUSO = -3 * 3600; // horário de Brasília nos gráficos intradiários
  const TEMAS = {
    claro: { fundo: '#FFFFFF', texto: '#3D4350', grade: '#F0F2F5', borda: '#E3E6EA', mm50: '#1F4E79', macd: '#1F4E79', legenda: 'rgba(255,255,255,.88)' },
    escuro: { fundo: '#161B22', texto: '#C9D1D9', grade: '#1F252D', borda: '#2A313B', mm50: '#5B9BD5', macd: '#5B9BD5', legenda: 'rgba(22,27,34,.88)' },
  };
  const COR = { alta: '#26A69A', baixa: '#EF5350', mm9: '#E0A100', mm21: '#8E5CC9', mm200: '#8A919C', bb: '#9AA1AC', ifr: '#8E5CC9', sinal: '#E0A100' };
  const fmtN = (x, c = 2) => x == null || isNaN(x) ? '—' : x.toLocaleString('pt-BR', { minimumFractionDigits: c, maximumFractionDigits: c });
  const fmtV = x => x >= 1e9 ? fmtN(x / 1e9, 1) + ' bi' : x >= 1e6 ? fmtN(x / 1e6, 1) + ' mi' : x >= 1e3 ? fmtN(x / 1e3, 1) + ' mil' : fmtN(x, 0);

  // ---------- Agrupamento de candles (4 horas, semanal, mensal) ----------
  function agrupar(cd, chave) {
    const out = { t: [], o: [], h: [], l: [], c: [], v: [] };
    let atual = null;
    for (let i = 0; i < cd.t.length; i++) {
      const k = chave(cd.t[i]);
      if (k !== atual) {
        atual = k;
        out.t.push(cd.t[i]); out.o.push(cd.o[i]); out.h.push(cd.h[i]); out.l.push(cd.l[i]); out.c.push(cd.c[i]); out.v.push(cd.v[i]);
      } else {
        const j = out.t.length - 1;
        out.h[j] = Math.max(out.h[j], cd.h[i]); out.l[j] = Math.min(out.l[j], cd.l[i]); out.c[j] = cd.c[i]; out.v[j] += cd.v[i];
      }
    }
    return out;
  }
  const semana = t => Math.floor((t / 86400 + 3) / 7);                    // semanas começando na segunda-feira
  const mes = t => { const d = new Date(t * 1000); return d.getUTCFullYear() * 12 + d.getUTCMonth(); };
  const quatroHorasAcao = t => Math.floor((t + FUSO - 2 * 3600) / 14400); // pregão da B3: 10h–14h e 14h–18h
  const quatroHorasCripto = t => Math.floor(t / 14400);
  // Pregão dos EUA (9h30–16h em Nova York, com horário de verão): blocos 9h30–13h30 e 13h30–16h, como no TradingView
  const fmtNY = typeof Intl !== 'undefined' ? new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }) : null;
  const quatroHorasEUA = t => {
    const p = Object.fromEntries(fmtNY.formatToParts(new Date(t * 1000)).map(x => [x.type, x.value]));
    return `${p.year}${p.month}${p.day}:${+p.hour * 60 + +p.minute >= 13 * 60 + 30 ? 1 : 0}`;
  };

  function criar(els) {
    const estado = { casas: 2, intradiario: false, opcoes: {}, rotulo: '', tema: TEMAS.claro };
    const base = {
      autoSize: true,
      layout: { background: { color: estado.tema.fundo }, textColor: estado.tema.texto, fontFamily: 'Inter, system-ui, sans-serif', fontSize: 11 },
      grid: { vertLines: { color: estado.tema.grade }, horzLines: { color: estado.tema.grade } },
      rightPriceScale: { borderColor: estado.tema.borda, minimumWidth: 70 },
      timeScale: { borderColor: estado.tema.borda, rightOffset: 4, minBarSpacing: 0.02 },
      crosshair: { mode: LWC.CrosshairMode.Normal },
      localization: { locale: 'pt-BR', priceFormatter: p => fmtN(p, estado.casas) },
    };
    const principal = LWC.createChart(els.principal, base);
    const ifrC = LWC.createChart(els.ifr, { ...base, timeScale: { ...base.timeScale, visible: false } });
    const macdC = LWC.createChart(els.macd, base);
    const charts = [principal, ifrC, macdC];

    const linha = (c, cor, extra = {}) => c.addLineSeries({ color: cor, lineWidth: 1.5, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, ...extra });
    const s = {
      velas: principal.addCandlestickSeries({ upColor: COR.alta, downColor: COR.baixa, borderVisible: false, wickUpColor: COR.alta, wickDownColor: COR.baixa }),
      volume: principal.addHistogramSeries({ priceFormat: { type: 'volume' }, priceScaleId: 'vol', lastValueVisible: false, priceLineVisible: false }),
      mm9: linha(principal, COR.mm9), mm21: linha(principal, COR.mm21), mm50: linha(principal, estado.tema.mm50, { lineWidth: 2 }), mm200: linha(principal, COR.mm200, { lineWidth: 2 }),
      bbSup: linha(principal, COR.bb, { lineStyle: 2, lineWidth: 1 }), bbMed: linha(principal, COR.bb, { lineWidth: 1 }), bbInf: linha(principal, COR.bb, { lineStyle: 2, lineWidth: 1 }),
      ifr: linha(ifrC, COR.ifr, { lastValueVisible: true }),
      hist: macdC.addHistogramSeries({ priceLineVisible: false, lastValueVisible: false }),
      macd: linha(macdC, estado.tema.macd, { lastValueVisible: true }), sinal: linha(macdC, COR.sinal),
    };
    principal.priceScale('vol').applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
    principal.priceScale('right').applyOptions({ scaleMargins: { top: 0.06, bottom: 0.2 } });
    [70, 30].forEach(p => s.ifr.createPriceLine({ price: p, color: '#9AA1AC', lineStyle: 2, lineWidth: 1, axisLabelVisible: false, title: '' }));
    s.ifr.applyOptions({ autoscaleInfoProvider: () => ({ priceRange: { minValue: 0, maxValue: 100 } }) });

    // Ouvintes externos: faixa visível e posição do cursor (para os mini-gráficos)
    const ouvRange = [], ouvCursor = [];
    let ultimaFaixa = null;
    let travado = false;
    charts.forEach(c => c.timeScale().subscribeVisibleLogicalRangeChange(r => {
      if (!r || travado) return;
      travado = true;
      charts.forEach(o => { if (o !== c) o.timeScale().setVisibleLogicalRange(r); });
      travado = false;
      ultimaFaixa = r;
      ouvRange.forEach(cb => cb(r));
    }));

    let serieAtual = null;
    function legenda(i) {
      const d = serieAtual; if (!d) return;
      if (i == null || i < 0 || i >= d.c.length) i = d.c.length - 1;
      const ant = i > 0 ? d.c[i - 1] : d.o[i];
      const varP = ant ? (d.c[i] / ant - 1) * 100 : 0;
      const cor = varP >= 0 ? COR.alta : COR.baixa;
      const mm = (k, c2) => estado.opcoes[k] && d.ind[k][i] != null ? `<span style="color:${c2}">${k.toUpperCase()} ${fmtN(d.ind[k][i], estado.casas)}</span>` : '';
      const data = new Date((d.tempos[i]) * 1000).toLocaleString('pt-BR', estado.intradiario ? { timeZone: 'UTC', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' } : { timeZone: 'UTC', day: '2-digit', month: '2-digit', year: 'numeric' });
      els.legenda.innerHTML =
        `<b>${String(estado.rotulo).replace(/[&<>"']/g, ch => '&#' + ch.charCodeAt(0) + ';')}</b> <span class="mut">${data}</span> <span>A ${fmtN(d.o[i], estado.casas)}</span> <span>Máx ${fmtN(d.h[i], estado.casas)}</span> <span>Mín ${fmtN(d.l[i], estado.casas)}</span> <span>F ${fmtN(d.c[i], estado.casas)}</span> <span style="color:${cor}">${varP >= 0 ? '+' : ''}${fmtN(varP)}%</span> <span>Vol ${fmtV(d.v[i])}</span> ` +
        `${mm('mm9', COR.mm9)}${mm('mm21', COR.mm21)}${mm('mm50', estado.tema.mm50)}${mm('mm200', COR.mm200)}`;
      if (els.legIfr) els.legIfr.textContent = 'IFR (14) ' + fmtN(d.ind.ifr[i], 1);
      if (els.legMacd) els.legMacd.textContent = 'MACD (12, 26, 9) ' + fmtN(d.ind.macd.linha[i], estado.casas) + ' · sinal ' + fmtN(d.ind.macd.sinal[i], estado.casas);
    }
    let cruzando = false;
    charts.forEach(c => c.subscribeCrosshairMove(p => {
      if (cruzando || !serieAtual) return;
      cruzando = true;
      if (!p || p.time == null) {
        charts.forEach(o => o !== c && o.clearCrosshairPosition());
        legenda(null); ouvCursor.forEach(cb => cb(null)); cruzando = false; return;
      }
      const i = serieAtual.indice.get(p.time);
      legenda(i); ouvCursor.forEach(cb => cb(i == null ? null : i));
      if (i != null) {
        if (c !== principal) principal.setCrosshairPosition(serieAtual.c[i], p.time, s.velas);
        if (c !== ifrC && !els.caixaIfr.hidden && serieAtual.ind.ifr[i] != null) ifrC.setCrosshairPosition(serieAtual.ind.ifr[i], p.time, s.ifr);
        if (c !== macdC && !els.caixaMacd.hidden && serieAtual.ind.macd.linha[i] != null) macdC.setCrosshairPosition(serieAtual.ind.macd.linha[i], p.time, s.macd);
      }
      cruzando = false;
    }));

    function carregar(cd, cfg, ind) {
      estado.intradiario = cfg.intradiario; estado.casas = cfg.casas; estado.rotulo = cfg.rotulo;
      const tempos = cd.t.map(t => estado.intradiario ? t + FUSO : t);
      serieAtual = { ...cd, tempos, ind, indice: new Map(tempos.map((t, i) => [t, i])) };
      const serie = arr => arr.map((v, i) => v == null ? { time: tempos[i] } : { time: tempos[i], value: v });
      s.velas.setData(tempos.map((t, i) => ({ time: t, open: cd.o[i], high: cd.h[i], low: cd.l[i], close: cd.c[i] })));
      s.volume.setData(tempos.map((t, i) => ({ time: t, value: cd.v[i], color: cd.c[i] >= cd.o[i] ? 'rgba(38,166,154,.35)' : 'rgba(239,83,80,.35)' })));
      s.mm9.setData(serie(ind.mm9)); s.mm21.setData(serie(ind.mm21)); s.mm50.setData(serie(ind.mm50)); s.mm200.setData(serie(ind.mm200));
      s.bbSup.setData(serie(ind.bb.sup)); s.bbMed.setData(serie(ind.bb.media)); s.bbInf.setData(serie(ind.bb.inf));
      s.ifr.setData(serie(ind.ifr));
      s.macd.setData(serie(ind.macd.linha)); s.sinal.setData(serie(ind.macd.sinal));
      s.hist.setData(ind.macd.hist.map((v, i) => v == null ? { time: tempos[i] } : { time: tempos[i], value: v, color: v >= 0 ? 'rgba(38,166,154,.6)' : 'rgba(239,83,80,.6)' }));
      const fmt = { type: 'price', precision: cfg.casas, minMove: 1 / 10 ** cfg.casas };
      [s.velas, s.mm9, s.mm21, s.mm50, s.mm200, s.bbSup, s.bbMed, s.bbInf, s.macd, s.sinal, s.hist].forEach(x => x.applyOptions({ priceFormat: fmt }));
      charts.forEach(ch => ch.applyOptions({ timeScale: { timeVisible: estado.intradiario, secondsVisible: false } }));
      marcadores();
      aplicar();
      const n = tempos.length;
      principal.timeScale().setVisibleLogicalRange({ from: Math.max(0, n - (estado.intradiario ? 120 : 150)), to: n + 3 });
      legenda(null);
    }

    // Sinais marcados: cruzamentos MM50 × MM200 e do MACD, saídas das zonas do IFR
    function marcadores() {
      const d = serieAtual, m = [];
      if (estado.opcoes.sinais) {
        for (let i = 1; i < d.c.length; i++) {
          const a50 = d.ind.mm50[i - 1], a200 = d.ind.mm200[i - 1], b50 = d.ind.mm50[i], b200 = d.ind.mm200[i];
          if (a50 != null && a200 != null && b50 != null && b200 != null) {
            if (a50 <= a200 && b50 > b200) m.push({ time: d.tempos[i], position: 'belowBar', color: '#2E7D4F', shape: 'arrowUp', text: 'Cruz dourada' });
            if (a50 >= a200 && b50 < b200) m.push({ time: d.tempos[i], position: 'aboveBar', color: '#C8423F', shape: 'arrowDown', text: 'Cruz da morte' });
          }
          const h0 = d.ind.macd.hist[i - 1], h1 = d.ind.macd.hist[i];
          if (h0 != null && h1 != null) {
            if (h0 <= 0 && h1 > 0) m.push({ time: d.tempos[i], position: 'belowBar', color: estado.tema.macd, shape: 'circle', text: '' });
            if (h0 >= 0 && h1 < 0) m.push({ time: d.tempos[i], position: 'aboveBar', color: COR.sinal, shape: 'circle', text: '' });
          }
          const r0 = d.ind.ifr[i - 1], r1 = d.ind.ifr[i];
          if (r0 != null && r1 != null) {
            if (r0 < 30 && r1 >= 30) m.push({ time: d.tempos[i], position: 'belowBar', color: COR.ifr, shape: 'arrowUp', text: '' });
            if (r0 > 70 && r1 <= 70) m.push({ time: d.tempos[i], position: 'aboveBar', color: COR.ifr, shape: 'arrowDown', text: '' });
          }
        }
      }
      s.velas.setMarkers(m);
    }

    function aplicar() {
      const o = estado.opcoes;
      s.mm9.applyOptions({ visible: !!o.mm9 }); s.mm21.applyOptions({ visible: !!o.mm21 });
      s.mm50.applyOptions({ visible: !!o.mm50 }); s.mm200.applyOptions({ visible: !!o.mm200 });
      [s.bbSup, s.bbMed, s.bbInf].forEach(x => x.applyOptions({ visible: !!o.bb }));
      s.volume.applyOptions({ visible: !!o.volume });
      principal.priceScale('right').applyOptions({ mode: o.log ? 1 : 0 });
      els.caixaIfr.hidden = !o.ifr; els.caixaMacd.hidden = !o.macd;
      principal.applyOptions({ timeScale: { visible: !o.ifr && !o.macd } });
      ifrC.applyOptions({ timeScale: { visible: o.ifr && !o.macd } });
      legenda(null);
    }
    function opcoes(o) {
      const antes = estado.opcoes.sinais;
      estado.opcoes = { ...o };
      if (serieAtual && antes !== o.sinais) marcadores();
      aplicar();
    }
    function tema(nome) {
      const t = estado.tema = TEMAS[nome] || TEMAS.claro;
      const op = { layout: { background: { color: t.fundo }, textColor: t.texto }, grid: { vertLines: { color: t.grade }, horzLines: { color: t.grade } }, rightPriceScale: { borderColor: t.borda }, timeScale: { borderColor: t.borda } };
      charts.forEach(c => c.applyOptions(op));
      s.mm50.applyOptions({ color: t.mm50 }); s.macd.applyOptions({ color: t.macd });
      els.legenda.style.background = t.legenda;
      if (serieAtual) { marcadores(); legenda(null); }
    }
    return {
      carregar, opcoes, tema,
      ajustar: () => principal.timeScale().fitContent(),
      aoMudarFaixa: cb => ouvRange.push(cb), aoMoverCursor: cb => ouvCursor.push(cb),
      faixa: () => ultimaFaixa,
    };
  }

  global.Grafico = { criar, agrupar, semana, mes, quatroHorasAcao, quatroHorasCripto, quatroHorasEUA };
})(window);
