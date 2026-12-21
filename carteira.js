// Minha carteira: compras registradas no próprio navegador (localStorage), sinais por posição
// e histórico das notas. Os sinais seguem regras fixas e explícitas; são alertas, não ordens.
(function (global) {
  'use strict';
  const DIA = 864e5;
  const CHAVE = 'carteira', CHAVE_HIST = 'histNotas';
  const ler = (k, p) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : p; } catch (e) { return p; } };
  const gravarLS = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* sem espaço */ } };
  const hojeISO = () => new Date().toISOString().slice(0, 10);
  const PADRAO = { limitePeso: 25, posicoes: [] };

  let memoria = null; // na prévia a carteira de exemplo fica só na memória
  function carregar(exemplo) {
    if (exemplo) { memoria = memoria || exemplo; return memoria; }
    return Object.assign({}, PADRAO, ler(CHAVE, PADRAO));
  }
  function salvar(c) { if (memoria) { memoria = c; return; } gravarLS(CHAVE, c); }
  const chave = (tipo, ticker) => tipo + ':' + ticker.toUpperCase();

  // Quantidade, preço médio (custo médio: vendas não mudam o preço médio) e custo da posição
  function resumo(pos) {
    let qtd = 0, custo = 0;
    for (const op of [...pos.ops].sort((a, b) => a.data < b.data ? -1 : 1)) {
      if (op.qtd > 0) { custo += op.qtd * op.preco; qtd += op.qtd; }
      else if (qtd > 0) { const pm = custo / qtd, v = Math.min(-op.qtd, qtd); custo -= v * pm; qtd -= v; }
    }
    return { qtd, pm: qtd > 0 ? custo / qtd : null, custo };
  }
  function registrar(c, op) {
    const id = chave(op.tipo, op.ticker) + ':' + op.perfil;
    let pos = c.posicoes.find(p => p.id === id);
    if (!pos) { pos = { id, tipo: op.tipo, ticker: op.ticker.toUpperCase(), perfil: op.perfil, ops: [], stop: null, alvo: null }; c.posicoes.push(pos); }
    pos.ops.push({ data: op.data, qtd: op.qtd, preco: op.preco });
    if (op.stop != null) pos.stop = op.stop;
    if (op.alvo != null) pos.alvo = op.alvo;
    if (resumo(pos).qtd <= 0) c.posicoes = c.posicoes.filter(p => p !== pos);
    salvar(c);
    return c;
  }
  function remover(c, id) { c.posicoes = c.posicoes.filter(p => p.id !== id); salvar(c); return c; }

  // ---------- Histórico das notas (uma leitura por dia, por ativo) ----------
  function anotarNota(tipo, ticker, hold, swing) {
    const h = ler(CHAVE_HIST, {}), k = chave(tipo, ticker), lst = h[k] || [], hoje = hojeISO();
    if (lst.length && lst[lst.length - 1][0] === hoje) lst[lst.length - 1] = [hoje, hold, swing];
    else lst.push([hoje, hold, swing]);
    h[k] = lst.slice(-180);
    gravarLS(CHAVE_HIST, h);
  }
  function historico(tipo, ticker) { return (ler(CHAVE_HIST, {})[chave(tipo, ticker)]) || []; }

  // ---------- Sinais ----------
  // av: avaliação do ativo { preco, hold, swing, travasHold, travasSwing, tecnico, max3m }
  // ctx: { peso (0–1) desta posição na carteira, limite (%) }
  const S = (sinal, classe, motivo) => ({ sinal, classe, motivo });
  function sinal(pos, av, ctx) {
    if (!av) return S('Sem dados', 't-neutro', 'Ainda não avaliado: use "Atualizar sinais".');
    const r = resumo(pos), preco = av.preco, f = (x, c = 2) => x.toLocaleString('pt-BR', { minimumFractionDigits: c, maximumFractionDigits: c });
    if (pos.perfil !== 'hold') {
      if (pos.stop && preco <= pos.stop) return S('Stop atingido', 't-baixa', `Preço ${f(preco)} chegou ao seu stop (${f(pos.stop)}).`);
      if (pos.alvo && preco >= pos.alvo) return S('Alvo atingido', 't-alta', `Preço ${f(preco)} chegou ao seu alvo (${f(pos.alvo)}). Considere realizar o lucro.`);
      const travaSwing = (av.travasSwing || []).find(t => t.acionada && /^Swing/.test(t.nome));
      if (travaSwing) return S('Sair', 't-baixa', 'Abaixo da MM200 com momento de 12 meses negativo: a trava do swing está acionada.');
      const tag = (pos.perfil === 'day' ? av.tecnicoIntra : av.tecnico) || av.tecnico || '';
      if (/^Venda/.test(tag) && !/contra/.test(tag)) return S('Sair', 't-baixa', `Veredito técnico ${pos.perfil === 'day' ? 'de 1 hora' : 'diário'}: ${tag}.`);
      if (/Venda/.test(tag)) return S('Atenção', 't-neutro', `Veredito técnico ${pos.perfil === 'day' ? 'de 1 hora' : 'diário'}: ${tag}. A tendência ainda sustenta a posição.`);
      return S('Manter', 't-alta', `Veredito técnico ${pos.perfil === 'day' ? 'de 1 hora' : 'diário'}: ${tag || 'neutro'}${pos.stop ? `; stop em ${f(pos.stop)}` : '; defina um stop'}.`);
    }
    // Buy and hold: a saída vem dos fundamentos e da nota, nunca da oscilação do preço
    const trava = (av.travasHold || []).find(t => t.acionada);
    if (trava) return S('Revisar a tese', 't-baixa', `Trava acionada: ${trava.nome} (${trava.situacao}).`);
    if (av.hold == null) return S('Sem nota', 't-neutro', 'Os dados cobrem menos da metade do peso do perfil B&H.');
    if (av.hold < 40) {
      const hist = historico(pos.tipo, pos.ticker), agora = Date.now();
      const antigas = hist.filter(h => (agora - Date.parse(h[0])) / DIA >= 60);
      const desde = antigas.length ? antigas[antigas.length - 1][0] : null;
      const sempreBaixa = desde && hist.filter(h => h[0] >= desde).every(h => h[1] != null && h[1] < 40);
      if (sempreBaixa) return S('Revisar a tese', 't-baixa', `Nota B&H abaixo de 40 desde ${new Date(desde).toLocaleDateString('pt-BR')}: a tese perdeu sustentação nos dados.`);
      return S('Atenção', 't-neutro', `Nota B&H caiu para ${av.hold}. Vira "Revisar a tese" se ficar abaixo de 40 por 2 meses.`);
    }
    if (ctx.peso != null && ctx.peso * 100 > ctx.limite) return S('Rebalancear', 't-neutro', `Pesa ${f(ctx.peso * 100, 0)}% da carteira, acima do seu limite de ${ctx.limite}%.`);
    const parcial = av.cobertura != null && av.cobertura < 75;
    if (av.hold >= 65 && parcial) return S('Manter', 't-alta', `Nota B&H ${av.hold}, mas parcial (dados cobrem ${av.cobertura}% do peso): sem base para sinal de reforço.`);
    if (av.hold >= 65 && ctx.peso == null) return S('Manter', 't-alta', `Nota B&H ${av.hold}; sem o câmbio do dia não dá para conferir o peso na carteira, então sem sinal de reforço.`);
    if (av.hold >= 65) {
      const abaixoPM = r.pm && preco <= r.pm, recuo = av.max3m && preco <= av.max3m * 0.92;
      if (abaixoPM || recuo) return S('Pode reforçar', 't-alta', `Nota B&H ${av.hold} e preço ${abaixoPM ? 'abaixo do seu preço médio' : f((1 - preco / av.max3m) * 100, 0) + '% abaixo da máxima de 3 meses'}, com peso dentro do limite.`);
    }
    return S('Manter', 't-alta', `Nota B&H ${av.hold}, sem travas acionadas: a tese segue de pé.`);
  }

  global.Carteira = { carregar, salvar, resumo, registrar, remover, anotarNota, historico, sinal, chave };
})(typeof window !== 'undefined' ? window : globalThis);
