// Pilar "Resultados e notícias": o que pesa é o último resultado trimestral (comparado com o mesmo
// trimestre do ano anterior) e a reação do mercado a ele. O tom das notícias entra com peso pequeno
// e teto de ±15 pontos, de propósito: notícia do dia não deve mover uma decisão de investimento.
(function (global) {
  'use strict';
  const DIA = 864e5, ANO = 365 * DIA;
  const F = global.Fundamentos;
  const f = (x, c = 1) => x == null || !isFinite(x) ? '—' : x.toLocaleString('pt-BR', { minimumFractionDigits: c, maximumFractionDigits: c });
  const pct = (x, c = 1) => x == null || !isFinite(x) ? '—' : (x > 0 ? '+' : x < 0 ? '−' : '') + f(Math.abs(x) * 100, c) + '%';
  const pp = x => x == null || !isFinite(x) ? '—' : (x > 0 ? '+' : x < 0 ? '−' : '') + f(Math.abs(x) * 100, 1) + ' p.p.';
  const lim = (x, a = 0, b = 100) => Math.max(a, Math.min(b, x));
  const leituraDe = p => p == null ? 'Sem dado' : p >= 65 ? 'Favorável' : p >= 40 ? 'Neutro' : 'Desfavorável';
  const crit = (nome, valor, pontos, peso, nota) => { const p = pontos == null ? null : Math.round(lim(pontos)); return { nome, valor, pontos: p, peso, leitura: leituraDe(p), nota }; };
  const iso = ms => new Date(ms).toISOString().slice(0, 10);
  // Trimestre-calendário (3T26) quando fecha no fim de março, junho, setembro ou dezembro; senão, o mês de fechamento (ano fiscal próprio, como a NVIDIA)
  const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
  const nomeTri = ms => {
    const d = new Date(ms), m = d.getUTCMonth(), aa = String(d.getUTCFullYear()).slice(2);
    return m % 3 === 2 && d.getUTCDate() >= 28 ? `${m / 3 + 1 | 0}T${aa}` : `trim. até ${MESES[m]}/${aa}`;
  };

  // ---------- 1. Último trimestre contra o mesmo trimestre do ano anterior ----------
  function trimestral(slim) {
    const L = F.Leitor(slim), E = L.fim(); if (!E) return null;
    const E1 = E - ANO, Ea = L.fimAnterior(E), Ea1 = Ea - ANO;
    const q = (g, e) => L.trimestre(g, e, e === E ? 12 : 16);
    const t = {
      fim: E, nome: nomeTri(E),
      rec: q('receita', E), rec1: q('receita', E1), luc: q('lucro', E), luc1: q('lucro', E1),
      ebit: q('ebit', E), ebit1: q('ebit', E1), recA: q('receita', Ea), recA1: q('receita', Ea1),
    };
    t.crescRec = t.rec != null && t.rec1 > 0 ? t.rec / t.rec1 - 1 : null;
    t.crescRecAnt = t.recA != null && t.recA1 > 0 ? t.recA / t.recA1 - 1 : null;
    t.acel = t.crescRec != null && t.crescRecAnt != null ? t.crescRec - t.crescRecAnt : null;
    t.margem = t.ebit != null && t.rec > 0 ? t.ebit / t.rec : null;
    t.margem1 = t.ebit1 != null && t.rec1 > 0 ? t.ebit1 / t.rec1 : null;
    t.crescLuc = t.luc != null && t.luc1 > 0 ? t.luc / t.luc1 - 1 : null;
    return t;
  }

  // ---------- 2. Reação do preço ao resultado, descontado o índice (3 pregões depois) ----------
  // Começa no fechamento anterior à divulgação; em `folga` pregões antes, quando a data é a de entrega do documento.
  function reacao(cd, idx, dataISO, folga = 0) {
    if (!cd || !idx || !dataISO) return null;
    const alvo = Date.parse(dataISO + 'T00:00:00Z') / 1000;
    let i0 = -1; for (let i = 0; i < cd.t.length; i++) { if (cd.t[i] < alvo) i0 = i; else break; }
    i0 -= folga;
    const i1 = i0 + 4 + folga;
    if (i0 < 0 || i1 >= cd.t.length) return null;
    const dia = t => iso(t * 1000);
    const pos = t => { const k = dia(t); for (let j = idx.t.length - 1; j >= 0; j--) if (dia(idx.t[j]) <= k) return j; return -1; };
    const j0 = pos(cd.t[i0]), j1 = pos(cd.t[i1]);
    if (j0 < 0 || j1 <= j0) return null;
    const r = cd.c[i1] / cd.c[i0] - 1, ri = idx.c[j1] / idx.c[j0] - 1;
    return { retorno: r, indice: ri, anormal: r - ri, de: dia(cd.t[i0]), ate: dia(cd.t[i1]) };
  }

  // ---------- 3. Tom das manchetes (léxico simples, transparente) ----------
  const POS = ['beat', 'beats', 'surge', 'surges', 'soar', 'soars', 'jump', 'jumps', 'record', 'upgrade', 'upgrades', 'upgraded', 'raises', 'raised', 'rally', 'rallies', 'gain', 'gains', 'strong', 'stronger', 'outperform', 'bullish', 'rises', 'rise', 'boost', 'boosts', 'tops', 'expands', 'wins', 'approval', 'approved',
    'alta', 'sobe', 'sobem', 'dispara', 'disparam', 'recorde', 'supera', 'superam', 'eleva', 'elevam', 'avanca', 'avancam', 'valoriza', 'valorizam', 'ganha', 'ganham', 'forte', 'cresce', 'crescem', 'aprova', 'aprovado', 'positivo'];
  const NEG = ['miss', 'misses', 'missed', 'plunge', 'plunges', 'fall', 'falls', 'drop', 'drops', 'slump', 'slumps', 'downgrade', 'downgrades', 'downgraded', 'cut', 'cuts', 'lawsuit', 'probe', 'investigation', 'fraud', 'weak', 'weaker', 'bearish', 'warning', 'warns', 'recall', 'crash', 'crashes', 'slides', 'sliding', 'tumble', 'tumbles', 'sinks', 'loss', 'losses', 'layoffs', 'ban', 'fine', 'fined',
    'queda', 'cai', 'caem', 'despenca', 'despencam', 'prejuizo', 'rebaixa', 'rebaixado', 'corta', 'cortes', 'investigacao', 'processo', 'fraude', 'fraco', 'fraca', 'recua', 'recuam', 'desaba', 'perde', 'perdem', 'multa', 'negativo', 'crise', 'risco'];
  const semAcento = t => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  function sentimento(noticias) {
    if (!noticias || !noticias.itens) return null;
    let pos = 0, neg = 0, n = 0;
    for (const x of noticias.itens) {
      const pal = semAcento(x.titulo || '').split(/[^a-z]+/);
      const p = pal.filter(w => POS.includes(w)).length, q = pal.filter(w => NEG.includes(w)).length;
      n++; if (p > q) pos++; else if (q > p) neg++;
    }
    return { n, pos, neg, s: pos + neg ? (pos - neg) / (pos + neg) : 0 };
  }
  function criterioTom(noticias, peso) {
    const st = sentimento(noticias);
    if (!st || st.n < 8) return crit('Tom das notícias (30 dias)', st ? `${st.n} manchetes` : '—', null, peso, 'Poucas manchetes para medir o tom');
    return crit('Tom das notícias (30 dias)', `${st.pos} positivas · ${st.neg} negativas de ${st.n}`, 50 + 15 * st.s, peso,
      'Contagem de palavras nas manchetes, com teto de ±15 pontos: notícia do momento não deve mover a nota');
  }

  // ---------- 4. Critérios ----------
  function criteriosAcao(slim, cd, idx, release, noticias) {
    const out = [], t = slim ? trimestral(slim) : null;
    if (t) {
      const sufixo = ` (${t.nome} contra ${nomeTri(t.fim - ANO)})`;
      out.push(crit('Receita do trimestre' + sufixo, pct(t.crescRec), F.escala(t.crescRec, [[-0.2, 10], [-0.05, 30], [0, 45], [0.05, 55], [0.15, 70], [0.3, 85]]), 1.25));
      let pl = null, vl = pct(t.crescLuc);
      if (t.luc != null && t.luc1 != null) {
        if (t.luc1 <= 0) { pl = t.luc > 0 ? 70 : 25; vl = t.luc > 0 ? 'voltou ao lucro' : 'prejuízo nos dois'; }
        else if (t.luc <= 0) { pl = 10; vl = 'passou a prejuízo'; }
        else pl = F.escala(t.crescLuc, [[-0.5, 10], [-0.15, 30], [0, 45], [0.1, 58], [0.25, 72], [0.5, 85]]);
      }
      out.push(crit('Lucro do trimestre' + sufixo, vl, pl, 1.25));
      out.push(crit('Aceleração da receita', t.acel == null ? '—' : `${pct(t.crescRec, 0)} contra ${pct(t.crescRecAnt, 0)} no trimestre anterior`, F.escala(t.acel, [[-0.15, 25], [-0.05, 40], [0, 50], [0.05, 60], [0.15, 75]]), 0.75));
      out.push(crit('Margem operacional do trimestre', t.margem == null ? '—' : `${f(t.margem * 100)}% (${pp(t.margem1 != null ? t.margem - t.margem1 : null)})`, t.margem1 == null ? null : F.escala(t.margem - t.margem1, [[-0.08, 20], [-0.02, 40], [0, 50], [0.02, 60], [0.08, 78]]), 0.75));
    }
    // Reação ao resultado: só conta até 90 dias depois da divulgação (a deriva pós-resultado se concentra nesse prazo)
    if (release && release.data) {
      const dias = (Date.now() - Date.parse(release.data)) / DIA;
      const r = dias <= 90 ? reacao(cd, idx, release.data, release.folga || 0) : null;
      out.push(crit('Reação do mercado ao resultado', r ? `${pct(r.anormal)} contra o índice (${pct(r.retorno)} a ação, ${pct(r.indice)} o índice)` : dias > 90 ? 'resultado com mais de 90 dias' : '—',
        r ? F.escala(r.anormal, [[-0.12, 15], [-0.04, 35], [0, 50], [0.04, 65], [0.12, 85]]) : null, 1,
        'Retorno da ação nos pregões em torno da divulgação, descontado o índice. Ações que reagem bem tendem a continuar subindo nas semanas seguintes (deriva pós-resultado)'));
      if (r) out[out.length - 1].janela = r;
    }
    out.push(criterioTom(noticias, 0.5));
    return { criterios: out, trimestre: t };
  }
  function criteriosCripto(noticias) {
    const out = [];
    if (noticias && noticias.total30d >= 10) {
      const satur = noticias.total30d >= 100;
      const r = satur ? 1 : noticias.ultimos7d / (noticias.total30d * 7 / 30);
      out.push(crit('Atenção (notícias em 7 dias contra o ritmo de 30)', satur ? 'cobertura alta e constante' : `${f(r, 2)}× o ritmo do mês`, 50 + lim((r - 1) * 20, -10, 10), 1,
        'A atenção dos investidores ajuda a prever retornos de cripto, mas o efeito é contido aqui: no máximo ±10 pontos'));
    } else out.push(crit('Atenção (notícias em 7 dias contra o ritmo de 30)', noticias ? `${noticias.total30d} notícias em 30 dias` : '—', null, 1));
    out.push(criterioTom(noticias, 1));
    return out;
  }

  // ---------- 5. Cartão "Último resultado" ----------
  const esc = t => String(t == null ? '' : t).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  function cartao(res, moeda, release, pilar) {
    const t = res && res.trimestre; if (!t) return '';
    const cor = p => p == null ? 'mut' : p >= 65 ? 'c-alta' : p <= 40 ? 'c-baixa' : 'c-neutro';
    const linhas = res.criterios.map(c => `<tr title="${esc((c.nota ? c.nota + '. ' : '') + (c.pontos == null ? 'Fora da nota' : c.pontos + ' pontos · peso ' + c.peso))}"><td>${esc(c.nome.replace(/ \(.*\)$/, ''))}</td><td class="num dir-t">${esc(c.valor)}</td><td class="dir-t num ${cor(c.pontos)}">${c.pontos == null ? '—' : c.pontos}</td></tr>`).join('');
    const link = release && release.link && /^https:\/\/(www\.sec\.gov|www\.rad\.cvm\.gov\.br)\//.test(release.link) ? ` · <a href="${esc(release.link)}" target="_blank" rel="noopener">documento</a>` : '';
    return `<article class="c fc fc-larga"><header class="ch"><span class="ct">Último resultado · ${esc(t.nome)}</span><span class="tag ${pilar && pilar.pontos != null ? (pilar.pontos >= 65 ? 't-alta' : pilar.pontos <= 40 ? 't-baixa' : 't-neutro') : 't-neutro'}">${pilar && pilar.pontos != null ? pilar.pontos + ' pts · peso ' + pilar.peso + '%' : 'Sem nota'}</span></header>
      <div class="mv"><span class="num">receita ${moeda} ${F.bi(t.rec)} · lucro ${moeda} ${F.bi(t.luc)}</span><span class="mut" style="margin-left:auto;font-weight:400;font-size:10.5px">${release && release.data ? (release.folga ? 'entregue à CVM em ' : 'divulgado em ') + new Date(release.data + 'T12:00:00').toLocaleDateString('pt-BR') : ''}${link}</span></div>
      <table class="ftab"><tbody>${linhas}</tbody></table></article>`;
  }

  global.Resultados = { trimestral, reacao, sentimento, criteriosAcao, criteriosCripto, cartao };
})(typeof window !== 'undefined' ? window : globalThis);
