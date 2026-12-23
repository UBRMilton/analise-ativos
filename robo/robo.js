// Robô simulado (dinheiro fictício) — Worker da Cloudflare, separado do Worker de dados.
//
// SÓ SIMULA: não tem chave de corretora, não tem código de envio de ordens e só lê dados públicos.
//
// Dois robôs independentes, cada um com seu saldo fictício. As regras vieram do backtest e ficam fixas na simulação:
//   PÂNICO (24 h): compra a moeda que caiu mais de 12% em 24 horas (vela de 1h fechada) e vende 24 horas depois.
//   QUEDA SÚBITA (day trade): mantém uma ordem de compra 5% abaixo do preço, refeita a cada 5 minutos;
//     vende com 2% de ganho ou a mercado depois de 4 horas; não recompra a mesma moeda por 4 horas.
//
// Configuração na Cloudflare:
//   Trigger (Cron) ... 1,11,21,31,41,51 * * * *   (pânico: age no minuto 1; os outros só repetem se ele falhar)
//   Trigger (Cron) ... 3-58/5 * * * *            (queda súbita: a cada 5 minutos)
//   KV ............... namespace ligado com o nome ROBO
//   ORIGEM ........... https://SEU-USUARIO.github.io
//
// Rotas: /estado (pânico) e /estado-dt (queda súbita)

export const MOEDAS = ['BTC', 'ETH', 'XRP', 'ADA', 'DOGE', 'DOT', 'UNI', 'LTC', 'BCH', 'LINK', 'SOL', 'ETC', 'XLM', 'FIL', 'TRX', 'AAVE', 'ATOM', 'ALGO', 'THETA', 'ICP'];
export const REGRA = {
  queda: 0.12,        // gatilho: queda em 24 horas
  horas: 24,          // tempo máximo na operação
  fracao: 0.05,       // parte do capital por operação
  maxPos: 10,         // operações abertas ao mesmo tempo (no máximo metade do capital exposta)
  stop: 0.25,         // vende se cair 25% abaixo da compra (0 = sem stop)
  perdaDia: 0,        // 0 = desligado; 0.03 = não abre nada novo depois de perder 3% no dia (UTC)
  custo: 0.0015,      // por lado: taxa 0,10% + 0,05% de deslize
  capital: 10000,     // US$ fictícios
};
const H = 3600;
export const REGRA_DT = {
  ordem: 0.05,        // ordem de compra 5% abaixo do último fechamento de 5 minutos
  alvo: 0.02,         // ordem de venda 2% acima da compra
  velas: 48,          // tempo máximo: 48 velas de 5 minutos (4 horas)
  pausa: 48,          // depois de vender, fica 48 velas sem recomprar a mesma moeda
  fracao: 0.05,       // parte do saldo por moeda (20 moedas: no máximo 100%)
  taxa: 0.001,        // ordem limitada
  custo: 0.0015,      // saída a mercado: taxa + deslize
  folga: 0.0005,      // o preço precisa atravessar a ordem para ela contar como executada
  capital: 10000,
};
const V = 300;

export function novoEstado(regra, t) {
  return { versao: 1, inicio: t, regra, caixa: regra.capital, pos: [], ops: [], dias: [], ultima: 0, diaRef: null, avisos: [], total: regra.capital };
}
export const patrimonio = (e, precos) => e.caixa + e.pos.reduce((a, p) => a + p.qtd * (precos[p.m] || p.ultimo || p.preco), 0);

/** Um passo por hora. `hora` = início da hora atual (s). `d[m]` = { queda, preco, min } onde
 *  queda = variação de 24h até o fechamento da última vela; preco = preço para negociar agora;
 *  min = mínima da última vela fechada (para o stop). Função pura: não consulta nem grava nada. */
export function passo(e, d, hora) {
  if (hora <= e.ultima) return e; // a mesma hora nunca é processada duas vezes
  const r = e.regra, precos = {};
  for (const m in d) if (d[m] && d[m].preco > 0) precos[m] = d[m].preco;
  const fecha = (p, preco, motivo) => {
    const bruto = p.qtd * preco, liquido = bruto * (1 - r.custo);
    e.caixa += liquido;
    e.ops.push({ m: p.m, abre: p.t, fecha: hora, compra: p.preco, venda: preco, valor: p.valor, ret: liquido / p.valor - 1, lucro: liquido - p.valor, queda: p.queda, motivo });
  };
  // 1) Saídas primeiro
  e.pos = e.pos.filter(p => {
    const x = d[p.m]; if (!x || !(x.preco > 0)) return true; // sem preço: tenta na próxima hora
    p.ultimo = x.preco;
    if (r.stop && x.min != null && p.t < hora && x.min <= p.preco * (1 - r.stop)) { fecha(p, Math.min(p.preco * (1 - r.stop) * 0.995, x.abertura ?? Infinity), 'stop'); return false; }
    if (hora - p.t >= r.horas * H) { fecha(p, x.preco, 'tempo'); return false; }
    return true;
  });
  // 2) Trava diária
  const total = patrimonio(e, precos), dia = Math.floor(hora / 86400);
  if (!e.diaRef || e.diaRef.dia !== dia) { e.diaRef = { dia, valor: total }; e.dias.push([dia * 86400, Math.round(total * 100) / 100]); }
  const travado = r.perdaDia > 0 && total / e.diaRef.valor - 1 <= -r.perdaDia;
  // 3) Entradas: as maiores quedas primeiro
  if (!travado) {
    const abertas = new Set(e.pos.map(p => p.m)), saiuAgora = new Set(e.ops.filter(o => o.fecha === hora).map(o => o.m));
    const cand = Object.keys(d).filter(m => d[m] && d[m].queda < -r.queda && d[m].preco > 0 && !abertas.has(m) && !saiuAgora.has(m)).sort((a, b) => d[a].queda - d[b].queda);
    for (const m of cand) {
      if (e.pos.length >= r.maxPos) break;
      const valor = Math.min(total * r.fracao, e.caixa); if (valor < total * r.fracao * 0.5) break;
      e.caixa -= valor;
      e.pos.push({ m, t: hora, preco: d[m].preco, qtd: valor * (1 - r.custo) / d[m].preco, valor, queda: d[m].queda, ultimo: d[m].preco });
    }
  }
  e.ultima = hora; e.travado = travado; e.total = Math.round(patrimonio(e, precos) * 100) / 100;
  e.pico = Math.max(e.pico || r.capital, e.total); e.maiorQueda = Math.max(e.maiorQueda || 0, 1 - e.total / e.pico);
  return e;
}

// ---------- Queda súbita (day trade) ----------
export function novoEstadoDT(regra, t) {
  return { versao: 1, tipo: 'dt', inicio: t, regra, caixa: regra.capital, pos: [], ops: [], dias: [], saida: {}, ultima: 0, avisos: [], total: regra.capital, pico: regra.capital, maiorQueda: 0 };
}
/** Processa UMA vela de 5 minutos já fechada, que começou em t. x[m] = [abre, max, min, fecha]; ant[m] = fechamento da vela anterior.
 *  Usa só o que se sabia antes da vela para pôr a ordem; a vela diz se ela foi executada. Função pura. */
export function passoDT(e, x, ant, t) {
  if (t <= e.ultima) return e;
  const r = e.regra;
  e.pos = e.pos.filter(p => {
    const v = x[p.m]; if (!v) return true; // sem preço: espera
    const alvo = p.preco * (1 + r.alvo); let venda = 0, motivo;
    if (t - p.t >= r.velas * V) { venda = v[0] * (1 - r.custo); motivo = 'tempo'; }
    else if (v[1] >= alvo * (1 + r.folga)) { venda = alvo * (1 - r.taxa); motivo = 'alvo'; } // sempre no alvo, mesmo que o preço abra acima
    if (!venda) return true;
    const liquido = p.qtd * venda; e.caixa += liquido; e.saida[p.m] = t;
    e.ops.push({ m: p.m, abre: p.t, fecha: t, compra: p.preco, venda: motivo === 'tempo' ? v[0] : alvo, valor: p.valor, ret: liquido / p.valor - 1, lucro: liquido - p.valor, queda: -r.ordem, motivo });
    return false;
  });
  const abertas = new Set(e.pos.map(p => p.m)), total0 = e.total;
  for (const m in x) {
    if (abertas.has(m) || !(ant[m] > 0) || (e.saida[m] && t - e.saida[m] < r.pausa * V)) continue;
    const ordem = ant[m] * (1 - r.ordem), v = x[m];
    if (!(v[2] < ordem * (1 - r.folga))) continue;
    const valor = Math.min(r.fracao * total0, e.caixa); if (!(valor > 0.2 * r.fracao * total0)) continue;
    const preco = Math.min(ordem, v[0]);
    e.caixa -= valor; e.pos.push({ m, t, preco, qtd: valor * (1 - r.taxa) / preco, valor, queda: -r.ordem, ultimo: v[3] });
  }
  for (const p of e.pos) if (x[p.m]) p.ultimo = x[p.m][3];
  e.total = e.caixa + e.pos.reduce((a, p) => a + p.qtd * p.ultimo, 0);
  const dia = Math.floor(t / 86400) * 86400;
  if (!e.dias.length || e.dias.at(-1)[0] !== dia) e.dias.push([dia, Math.round(e.total * 100) / 100]);
  e.pico = Math.max(e.pico, e.total); e.maiorQueda = Math.max(e.maiorQueda, 1 - e.total / e.pico);
  e.ultima = t;
  return e;
}

// ---------- Execução na Cloudflare ----------
async function ler(u, nome) {
  const r = await fetch(u, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; PlataformaAnalise/1.0)', Accept: 'application/json' } });
  if (!r.ok) { if (r.body) await r.body.cancel(); throw new Error(`${nome} ${r.status}`); }
  return r.json();
}
/** Gate.io primeiro; OKX de reserva, convertida para o mesmo formato. */
async function velas(m, hora) {
  let motivo;
  try {
    const v = await ler(`https://api.gateio.ws/api/v4/spot/candlesticks?currency_pair=${m}_USDT&interval=1h&limit=27`, 'Gate.io');
    if (lerVelas(v, hora)) return { v, fonte: 'Gate.io' };
    motivo = 'Gate.io sem as velas da hora';
  } catch (x) { motivo = x.message; }
  try {
    const j = await ler(`https://www.okx.com/api/v5/market/candles?instId=${m}-USDT&bar=1H&limit=27`, 'OKX');
    const v = (j.data || []).map(k => [k[0] / 1000, k[7], k[4], k[2], k[3], k[1]]);
    if (lerVelas(v, hora)) return { v, fonte: 'OKX' };
    throw new Error('OKX sem as velas da hora');
  } catch (x) { throw new Error(`${motivo}; ${x.message}`); }
}
/** Velas da Gate.io ([t, volUSDT, fecha, max, min, abre, vol, fechada]) para o formato do passo. */
export function lerVelas(vs, hora) {
  const mapa = new Map(vs.map(v => [+v[0], v])), ult = mapa.get(hora - H), ant = mapa.get(hora - 25 * H), agora = mapa.get(hora);
  if (!ult || !ant) return null;
  return { queda: +ult[2] / +ant[2] - 1, preco: agora ? +agora[2] : +ult[2], min: +ult[4], abertura: +ult[5] };
}
async function rodar(env, agora) {
  const hora = Math.floor(agora / H) * H;
  const e = JSON.parse(await env.ROBO.get('estado') || 'null') || novoEstado(REGRA, hora);
  if (hora <= e.ultima) return e;
  const d = {}, falhas = [], fontes = {}; let motivo = '';
  await Promise.all(MOEDAS.map(async m => {
    try { const x = await velas(m, hora); d[m] = lerVelas(x.v, hora); fontes[x.fonte] = (fontes[x.fonte] || 0) + 1; } catch (x) { falhas.push(m); motivo = x.message; }
  }));
  e.fontes = fontes; e.avisos = e.avisos.filter(a => a[0] !== hora); // um aviso por hora
  if (falhas.length) e.avisos = [...e.avisos, [hora, `sem dados: ${falhas.join(', ')} (${motivo})`.slice(0, 300)]].slice(-50);
  if (falhas.length <= MOEDAS.length / 2) passo(e, d, hora); // com metade das moedas fora do ar, não faz nada
  e.ops = e.ops.slice(-500); e.dias = e.dias.slice(-800);
  await env.ROBO.put('estado', JSON.stringify(e));
  return e;
}
async function velas5(m, qtd) {
  let motivo;
  try {
    const v = await ler(`https://api.gateio.ws/api/v4/spot/candlesticks?currency_pair=${m}_USDT&interval=5m&limit=${qtd}`, 'Gate.io');
    return { fonte: 'Gate.io', v: v.map(k => [+k[0], +k[5], +k[3], +k[4], +k[2]]) };
  } catch (x) { motivo = x.message; }
  const j = await ler(`https://www.okx.com/api/v5/market/candles?instId=${m}-USDT&bar=5m&limit=${qtd}`, `${motivo}; OKX`);
  return { fonte: 'OKX', v: (j.data || []).map(k => [k[0] / 1000, +k[1], +k[2], +k[3], +k[4]]) };
}
/** A cada 5 minutos: processa, em ordem, todas as velas fechadas desde a última vez (recupera até 8 horas de atraso). */
async function rodarDT(env, agora) {
  const fim = Math.floor(agora / V) * V - V; // última vela fechada
  const e = JSON.parse(await env.ROBO.get('estado-dt') || 'null') || novoEstadoDT(REGRA_DT, fim);
  if (fim <= e.ultima) return e;
  const de = e.ultima ? Math.max(e.ultima + V, fim - 95 * V) : fim, qtd = (fim - de) / V + 4, d = {}, falhas = [], fontes = {}; let motivo = '';
  await Promise.all(MOEDAS.map(async m => {
    try { const x = await velas5(m, qtd); d[m] = new Map(x.v.map(k => [k[0], k])); if (!d[m].has(fim)) throw new Error(`${x.fonte} sem a última vela`); fontes[x.fonte] = (fontes[x.fonte] || 0) + 1; }
    catch (x) { delete d[m]; falhas.push(m); motivo = x.message; }
  }));
  const hora = Math.floor(fim / H) * H; e.fontes = fontes; e.avisos = e.avisos.filter(a => a[0] !== hora);
  if (e.ultima && de > e.ultima + V) e.avisos.push([hora, `parado por ${Math.round((de - e.ultima) / H)} h`]);
  if (falhas.length) e.avisos.push([hora, `sem dados: ${falhas.join(', ')} (${motivo})`.slice(0, 300)]);
  e.avisos = e.avisos.slice(-50);
  if (falhas.length <= MOEDAS.length / 2) for (let t = de; t <= fim; t += V) {
    const x = {}, ant = {};
    for (const m in d) { const a = d[m].get(t), b = d[m].get(t - V); if (a) x[m] = a.slice(1); if (b) ant[m] = b[4]; }
    passoDT(e, x, ant, t);
  }
  e.ops = e.ops.slice(-500); e.dias = e.dias.slice(-800);
  await env.ROBO.put('estado-dt', JSON.stringify(e));
  return e;
}
export default {
  async scheduled(ev, env, ctx) {
    const t = Math.floor(ev.scheduledTime / 1000);
    ctx.waitUntil(ev.cron && ev.cron.includes('/5') ? rodarDT(env, t) : rodar(env, t));
  },
  async fetch(req, env) {
    const cors = { 'Access-Control-Allow-Origin': env.ORIGEM || '*', Vary: 'Origin' };
    const j = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=60', ...cors } });
    if (req.method !== 'GET') return j({ erro: 'Use GET' }, 405);
    const chave = { '/estado': 'estado', '/estado-dt': 'estado-dt' }[new URL(req.url).pathname];
    if (!chave) return j({ erro: 'Rota desconhecida' }, 404);
    const e = await env.ROBO.get(chave);
    return e ? j(JSON.parse(e)) : j({ erro: 'O robô ainda não rodou' }, 404);
  },
};
