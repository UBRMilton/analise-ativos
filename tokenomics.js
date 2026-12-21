// Tokenomics das criptos: valor de mercado, valor totalmente diluído, oferta ainda por emitir e
// calendário de desbloqueios. As fontes automáticas de desbloqueio são pagas, então o calendário
// junta o arquivo dados/desbloqueios.json (mantido no repositório, por você ou por uma tarefa agendada
// do Claude) com o que você cadastrar neste navegador.
(function (global) {
  'use strict';
  const DIA = 864e5;
  const f = (x, c = 1) => x == null || !isFinite(x) ? '—' : x.toLocaleString('pt-BR', { minimumFractionDigits: c, maximumFractionDigits: c });
  const pct = (x, c = 1) => x == null || !isFinite(x) ? '—' : f(x * 100, c) + '%';
  const esc = t => String(t == null ? '' : t).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const bi = x => x == null ? '—' : Math.abs(x) >= 1e12 ? f(x / 1e12, 2) + ' tri' : Math.abs(x) >= 1e9 ? f(x / 1e9, 1) + ' bi' : f(x / 1e6, 0) + ' mi';
  const qtdTxt = x => x == null ? '—' : x >= 1e9 ? f(x / 1e9, 2) + ' bi' : x >= 1e6 ? f(x / 1e6, 1) + ' mi' : f(x, 0);
  const CHAVE = 'desbloqueios';
  const lerLocal = () => { try { return JSON.parse(localStorage.getItem(CHAVE) || '{}'); } catch (e) { return {}; } };
  const gravarLocal = v => { try { localStorage.setItem(CHAVE, JSON.stringify(v)); } catch (e) { /* sem espaço */ } };

  let arquivo = null;
  async function carregar(simbolo, buscarArquivo) {
    if (arquivo === null) arquivo = await buscarArquivo().catch(() => ({}));
    const sym = simbolo.toUpperCase();
    const doArq = ((arquivo.tokens || arquivo)[sym] || []).map(x => ({ ...x, origem: 'arquivo' }));
    const local = (lerLocal()[sym] || []).map((x, i) => ({ ...x, origem: 'local', i }));
    return [...doArq, ...local].sort((a, b) => a.data < b.data ? -1 : 1);
  }
  function adicionar(simbolo, item) { const t = lerLocal(), k = simbolo.toUpperCase(); (t[k] = t[k] || []).push(item); gravarLocal(t); }
  function remover(simbolo, i) { const t = lerLocal(), k = simbolo.toUpperCase(); if (t[k]) { t[k].splice(i, 1); gravarLocal(t); } }

  // Percentual da oferta circulante que entra no mercado em cada desbloqueio
  const fracao = (u, info) => u.pct != null ? u.pct / 100 : u.qtd != null && info.ofertaCirculante ? u.qtd / info.ofertaCirculante : null;
  function proximos(lista, info, dias) {
    const hoje = Date.now(), lim = hoje + dias * DIA;
    return lista.filter(u => { const t = Date.parse(u.data + 'T12:00:00Z'); return t >= hoje - DIA && t <= lim; })
      .reduce((a, u) => a + (fracao(u, info) || 0), 0);
  }

  function criterio(info, lista) {
    const leit = p => p == null ? 'Sem dado' : p >= 65 ? 'Favorável' : p >= 40 ? 'Neutro' : 'Desfavorável';
    if (!lista.length) {
      const semEmissao = info.ofertaMaxima && info.ofertaCirculante && info.ofertaCirculante / info.ofertaMaxima > 0.97;
      return { nome: 'Desbloqueios em 30 dias', valor: semEmissao ? 'oferta praticamente toda emitida' : 'sem calendário cadastrado',
        pontos: semEmissao ? 75 : null, peso: 1, leitura: semEmissao ? 'Favorável' : 'Sem dado' };
    }
    const p30 = proximos(lista, info, 30), p = p30 === 0 ? 75 : p30 < 0.01 ? 62 : p30 < 0.05 ? 42 : 15;
    return { nome: 'Desbloqueios em 30 dias', valor: p30 === 0 ? 'nenhum previsto' : pct(p30) + ' da oferta circulante', pontos: p, peso: 1, leitura: leit(p) };
  }
  function trava(info, lista) {
    if (!lista.length) return [];
    const p30 = proximos(lista, info, 30);
    return [{ nome: 'Desbloqueio de até 5% da oferta em 30 dias', situacao: pct(p30), acionada: p30 >= 0.05 }];
  }

  function cartao(info, lista, simbolo) {
    const fdvMc = info.fdv && info.marketCap ? info.fdv / info.marketCap : null;
    const total = info.ofertaMaxima || info.ofertaTotal;
    const circ = info.ofertaCirculante && total ? info.ofertaCirculante / total : null;
    const restante = info.ofertaCirculante && total ? total / info.ofertaCirculante - 1 : null;
    const hoje = Date.now();
    const linhas = lista.filter(u => Date.parse(u.data) >= hoje - 30 * DIA).slice(0, 12).map(u => {
      const fr = fracao(u, info), futuro = Date.parse(u.data) >= hoje - DIA;
      return `<tr${futuro ? '' : ' class="mut"'}><td class="num">${new Date(u.data + 'T12:00:00').toLocaleDateString('pt-BR')}</td><td>${esc(u.descricao || '—')}</td>
        <td class="num dir-t">${u.qtd != null ? qtdTxt(u.qtd) + ' ' + esc(simbolo) : '—'}</td><td class="num dir-t ${fr >= 0.05 ? 'c-baixa' : ''}">${fr == null ? '—' : pct(fr, 2)}</td>
        <td class="dir-t">${u.origem === 'local' ? `<button type="button" class="lnk-rm" data-desb-rm="${u.i}">remover</button>` : u.fonte && /^https:\/\//.test(u.fonte) ? `<a href="${esc(u.fonte)}" target="_blank" rel="noopener">fonte</a>` : '<span class="mut">arquivo</span>'}</td></tr>`;
    }).join('');
    return `<article class="c fc"><header class="ch"><span class="ct">Oferta e diluição</span><span class="tag ${fdvMc > 5 ? 't-baixa' : fdvMc > 2 ? 't-neutro' : 't-alta'}">${fdvMc == null ? 'Sem FDV' : fdvMc > 5 ? 'Diluição muito alta' : fdvMc > 2 ? 'Diluição relevante' : 'Diluição baixa'}</span></header>
        <table class="ftab"><tbody>
          <tr><td>Valor de mercado</td><td class="num dir-t">US$ ${bi(info.marketCap)}</td></tr>
          <tr><td>Valor totalmente diluído (FDV)</td><td class="num dir-t">US$ ${bi(info.fdv)}${fdvMc ? ` · ${f(fdvMc, 2)}×` : ''}</td></tr>
          <tr><td>Oferta em circulação</td><td class="num dir-t">${qtdTxt(info.ofertaCirculante)}${circ != null ? ` · ${pct(circ, 0)} do total` : ''}</td></tr>
          <tr><td>Oferta máxima</td><td class="num dir-t">${info.ofertaMaxima ? qtdTxt(info.ofertaMaxima) : 'sem teto definido'}</td></tr>
          <tr><td>Ainda por emitir</td><td class="num dir-t ${restante > 1 ? 'c-baixa' : ''}">${restante == null ? '—' : '+' + pct(restante, 0) + ' sobre a circulação'}</td></tr>
        </tbody></table>
        <p class="tx mtx">${restante == null ? 'Sem dados de oferta total.' : restante < 0.03 ? 'Quase toda a oferta já circula: pouca diluição pela frente.' : `Se tudo for emitido, cada token passa a representar ${pct(1 / (1 + restante), 0)} do que representa hoje.`}</p></article>
      <article class="c fc fc-larga"><header class="ch"><span class="ct">Calendário de desbloqueios</span><span class="mut" style="font-size:10.5px">trava com 5% ou mais da oferta circulante em 30 dias</span></header>
        ${linhas ? `<table class="ftab"><thead><tr><th>Data</th><th>Evento</th><th class="dir-t">Quantidade</th><th class="dir-t">% circulante</th><th></th></tr></thead><tbody>${linhas}</tbody></table>`
          : '<p class="tx" style="margin:4px 0">Nenhum desbloqueio cadastrado para este token. As fontes automáticas são pagas; cadastre abaixo a partir do documento do projeto, ou peça ao Claude para pesquisar e manter o arquivo do repositório.</p>'}
        <form class="desb-form" id="desbForm" autocomplete="off">
          <label>Data<input name="data" type="date" required></label>
          <label>% da circulação<input name="pct" type="number" step="any" min="0" inputmode="decimal" placeholder="ou quantidade"></label>
          <label>Quantidade<input name="qtd" type="number" step="any" min="0" inputmode="decimal"></label>
          <label class="larga">Evento<input name="descricao" maxlength="80" placeholder="Ex.: equipe e investidores (cliff)"></label>
          <button class="btn" type="submit">Cadastrar</button>
        </form></article>`;
  }

  global.Tokenomics = { carregar, adicionar, remover, criterio, trava, cartao };
})(typeof window !== 'undefined' ? window : globalThis);
