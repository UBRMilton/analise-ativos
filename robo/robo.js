// Robô simulado (dinheiro fictício) — Worker da Cloudflare, separado do Worker de dados.
//
// SÓ SIMULA: não tem chave de corretora, não tem código de envio de ordens e só lê dados públicos.
//
// Um grupo de robôs independentes, cada um com seu saldo fictício. As regras são conhecidas e ficam FIXAS na simulação:
//   panico ....... compra a moeda que caiu mais de 12% em 24 horas e vende 24 horas depois
//   subita ....... ordem de compra 5% abaixo do preço, refeita a cada 5 min; vende com +2% ou após 4 h; pausa de 4 h na moeda
//   curta ........ igual, com a ordem 3% abaixo
//   volateis ..... igual à subita, em 20 moedas mais voláteis
//   repique ...... IFR(14) de 1 h volta a subir de 30, com o BTC acima da média de 200 h; vende com IFR acima de 50
//   volume ....... vela de 1 h com volume 3x a média e alta forte, com o BTC em tendência; vende após 24 h
//   rompimento ... passa da abertura do dia + 70% da amplitude da véspera (Larry Williams); vende no fim do dia (UTC)
//   tendencia .... Ichimoku (9,26,52) de 1 h, com o BTC em tendência; vende quando o cruzamento se desfaz
//   sorteio ...... CONTROLE: compra moedas sorteadas e vende após 4 h. Um robô só tem mérito se bater este.
// Nenhum robô passa de 24 horas em uma operação.
//
// Configuração na Cloudflare:
//   Triggers (Cron) .. 1,11,21,31,41,51 * * * *   panico (age no minuto 1; os outros só repetem se ele falhar)
//                      3-58/5 * * * *             robôs das 20 moedas principais
//                      4-59/5 * * * *             robô das voláteis
//   KV ............... namespace ligado com o nome ROBO
//   ORIGEM ........... https://SEU-USUARIO.github.io
//
// Rotas: /liga (tudo), /estado (panico) e /estado-dt (subita)

export const MOEDAS = ['BTC', 'ETH', 'XRP', 'ADA', 'DOGE', 'DOT', 'UNI', 'LTC', 'BCH', 'LINK', 'SOL', 'ETC', 'XLM', 'FIL', 'TRX', 'AAVE', 'ATOM', 'ALGO', 'THETA', 'ICP'];
export const VOLATEIS = ['ZEC', 'NEAR', 'WLD', 'PEPE', 'STRK', 'INJ', 'AVAX', 'SUI', 'ENA', 'TAO', 'ARB', 'FET', 'OP', 'APT', 'SEI', 'TIA', 'WIF', 'RENDER', 'BONK', 'HBAR'];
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
const SINAL = { velas: 288, fracao: 0.05, custo: 0.0015, capital: 10000 };
export const LIGA = {
  subita: { ordem: true, regra: REGRA_DT },
  curta: { ordem: true, regra: { ...REGRA_DT, ordem: 0.03 } },
  repique: { regra: { ...SINAL } },
  volume: { regra: { ...SINAL } },
  rompimento: { regra: { ...SINAL, k: 0.7 } },
  tendencia: { regra: { ...SINAL } },
  sorteio: { regra: { ...SINAL, velas: 48, chance: 1 / 240 } },
};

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
    e.n = (e.n || 0) + 1; if (liquido > p.valor) e.ganhos = (e.ganhos || 0) + 1;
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
  return marcar(e, x, t);
}
function marcar(e, x, t) {
  for (const p of e.pos) if (x[p.m]) p.ultimo = x[p.m][3];
  e.total = e.caixa + e.pos.reduce((a, p) => a + p.qtd * p.ultimo, 0);
  const dia = Math.floor(t / 86400) * 86400;
  if (!e.dias.length || e.dias.at(-1)[0] !== dia) e.dias.push([dia, Math.round(e.total * 100) / 100]);
  e.pico = Math.max(e.pico, e.total); e.maiorQueda = Math.max(e.maiorQueda, 1 - e.total / e.pico);
  e.ultima = t;
  return e;
}

// ---------- Robôs por sinal ----------
/** Vela de 5 min fechada: executa na ABERTURA dela o que foi decidido no fechamento da anterior. ped = { e: [entra], s: [sai] }. */
export function passoSinal(e, x, t, ped) {
  if (t <= e.ultima) return e;
  const r = e.regra, sai = new Set(ped?.s), total0 = e.total;
  e.pos = e.pos.filter(p => {
    const v = x[p.m]; if (!v) return true;
    if (!sai.has(p.m) && t - p.t < r.velas * V) return true;
    const liquido = p.qtd * v[0] * (1 - r.custo); e.caixa += liquido;
    e.n = (e.n || 0) + 1; if (liquido > p.valor) e.ganhos = (e.ganhos || 0) + 1;
    e.ops.push({ m: p.m, abre: p.t, fecha: t, compra: p.preco, venda: v[0], valor: p.valor, ret: liquido / p.valor - 1, lucro: liquido - p.valor, motivo: sai.has(p.m) ? 'sinal' : 'tempo' });
    return false;
  });
  const abertas = new Set(e.pos.map(p => p.m));
  for (const m of ped?.e || []) {
    const v = x[m]; if (!v || abertas.has(m)) continue;
    const valor = Math.min(r.fracao * total0, e.caixa); if (!(valor > 0.2 * r.fracao * total0)) continue;
    e.caixa -= valor; e.pos.push({ m, t, preco: v[0], qtd: valor * (1 - r.custo) / v[0], valor, ultimo: v[3] });
  }
  return marcar(e, x, t);
}
const p9 = v => Number(v.toPrecision(9));
const gira = (a, v, n) => { a.push(p9(v)); if (a.length > n) a.shift(); };
const mx = (a, n) => Math.max(...a.slice(-n)), mn = (a, n) => Math.min(...a.slice(-n));
/** Indicadores de uma moeda, atualizados a cada vela de 1 h fechada b = [t, abre, max, min, fecha, volume]. Devolve os sinais da hora. */
export function hora1(I, b, btc) {
  const [t, o, h, l, c, v] = b, s = {}, c0 = I.c;
  I.t = t;
  if (c0 > 0) { // IFR de Wilder
    const d = c - c0, r0 = I.r, u = Math.max(d, 0), w = Math.max(-d, 0);
    I.u = I.u == null ? u : I.u + (u - I.u) / 14; I.w = I.w == null ? w : I.w + (w - I.w) / 14;
    I.r = 100 - 100 / (1 + I.u / I.w);
    s.repique = { e: r0 != null && r0 <= 30 && I.r > 30, s: I.r > 50 };
    gira(I.rt, c / c0 - 1, 96);
  }
  gira(I.vol, v > 0 ? v : I.vol.length ? I.vol.reduce((a, k) => a + k, 0) / I.vol.length : 0, 20);
  if (I.rt.length === 96 && v > 0) {
    const m = I.rt.reduce((a, k) => a + k, 0) / 96, sd = Math.sqrt(I.rt.reduce((a, k) => a + (k - m) ** 2, 0) / 95);
    s.volume = { e: v > 3 * I.vol.reduce((a, k) => a + k, 0) / 20 && c / c0 - 1 > 2 * sd, s: false };
  }
  gira(I.h, h, 52); gira(I.l, l, 52);
  if (I.h.length >= 26) { // Ichimoku: nuvem deslocada 26 velas
    const ts = (mx(I.h, 9) + mn(I.l, 9)) / 2, kj = (mx(I.h, 26) + mn(I.l, 26)) / 2, sa = I.sa[0], sb = I.sb[0], cheia = I.sb.length === 26 && sb != null;
    s.tendencia = { e: cheia && ts > kj && I.ts <= I.kj && c > sa && c > sb, s: ts < kj };
    I.ts = ts; I.kj = kj; I.sa.push(p9((ts + kj) / 2)); I.sb.push(I.h.length === 52 ? p9((mx(I.h, 52) + mn(I.l, 52)) / 2) : null);
    if (I.sa.length > 26) { I.sa.shift(); I.sb.shift(); }
  }
  if (btc) I.e200 = I.e200 == null ? c : I.e200 + (c - I.e200) * 2 / 201;
  // dia (UTC), para o rompimento
  const dia = Math.floor(t / 86400);
  if (I.d !== dia) { I.d = dia; I.dop = o; I.dh = h; I.dl = l; I.dn = 0; }
  I.dh = Math.max(I.dh, h); I.dl = Math.min(I.dl, l); I.dn++;
  if ((t + H) % 86400 === 0) { I.amp = I.dn === 24 ? p9(I.dh - I.dl) : null; gira(I.f, c, 5); }
  I.c = c;
  return s;
}
export const novoInd = () => ({ c: 0, rt: [], vol: [], h: [], l: [], sa: [], sb: [], f: [] });
const sorteia = (t, i) => { let a = (t / 300 * 31 + i * 7919) | 0; a = a + 0x6D2B79F5 | 0; let z = Math.imul(a ^ a >>> 15, 1 | a); z = z + Math.imul(z ^ z >>> 7, 61 | z) ^ z; return ((z ^ z >>> 14) >>> 0) / 4294967296; };
export function novaLiga(t) {
  const L = { versao: 1, inicio: t, ultima: 0, robos: {}, ped: {}, dia: {}, ref: null, avisos: [] };
  for (const id in LIGA) L.robos[id] = novoEstadoDT(LIGA[id].regra, t);
  return L;
}
/** Referência: comprar todas as moedas no início e só segurar. */
export function segurar(L, x) {
  const R = L.ref || (L.ref = { p: {}, u: {}, total: 10000 }); let sm = 0, k = 0;
  for (const m in x) { if (!R.p[m]) R.p[m] = x[m][0]; R.u[m] = x[m][3]; }
  for (const m in R.p) { sm += R.u[m] / R.p[m]; k++; }
  if (k) R.total = 10000 * sm / k * (1 - 0.0015);
}
/** Abertura do dia, amplitude da véspera e 5 últimos fechamentos diários: o que o rompimento usa. */
export const doDia = I => ({ ab: I.dn < 24 ? I.dop : null, amp: I.amp ?? null, f: [...I.f] });
/** Um passo da liga: vela de 5 min que começou em t. barras[m] = vela de 1 h que fecha junto com ela, se houver. ind[m] = indicadores. */
export function passoLiga(L, ind, x, ant, t, barras) {
  if (t <= L.ultima) return L;
  for (const id in LIGA) { const e = L.robos[id]; if (LIGA[id].ordem) passoDT(e, x, ant, t); else passoSinal(e, x, t, L.ped[id]); }
  segurar(L, x);
  // decisões no fechamento, para a próxima vela
  const P = {}, dentro = {}; for (const id in LIGA) if (!LIGA[id].ordem) { P[id] = { e: [], s: [] }; dentro[id] = new Set(L.robos[id].pos.map(p => p.m)); }
  const min = (t % 86400) / 60, fim = min >= 1430, r = LIGA.rompimento.regra;
  for (const m in x) {
    const D = L.dia[m]; if (!D) continue;
    if (min === 0) D.ab = x[m][0];
    if (fim) { if (dentro.rompimento.has(m)) P.rompimento.s.push(m); }
    else if (D.ab && D.amp && D.f.length === 5) { const n = D.ab + r.k * D.amp; if (x[m][3] > n && ant[m] <= n && D.ab > D.f.reduce((a, q) => a + q, 0) / 5) P.rompimento.e.push(m); }
  }
  if (barras && ind) {
    const ordem = ['BTC', ...Object.keys(barras).filter(m => m !== 'BTC')]; let sobe = false;
    for (const m of ordem) {
      const I = ind[m], b = barras[m]; if (!I) continue;
      if (!b || I.t !== b[0] - H) { delete ind[m]; delete L.dia[m]; continue; } // faltou uma hora: reaquece
      const s = hora1(I, b, m === 'BTC'); if (I.dn === 24) L.dia[m] = doDia(I); if (m === 'BTC') sobe = I.e200 && b[4] > I.e200;
      for (const id in s) { if (s[id].e && sobe) P[id].e.push(m); if (s[id].s && dentro[id].has(m)) P[id].s.push(m); }
    }
  }
  if ((t + V) % H === 0) Object.keys(x).forEach((m, i) => { if (sorteia(t, MOEDAS.indexOf(m)) < LIGA.sorteio.regra.chance) P.sorteio.e.push(m); });
  L.ped = P; L.ultima = t;
  return L;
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
  if (falhas.length && agora - hora < 1800) { e.esperas = (e.esperas || 0) + 1; await env.ROBO.put('estado', JSON.stringify(e)); return e; } // tenta de novo em 10 min, até o minuto 31
  e.fontes = fontes; e.avisos = e.avisos.filter(a => a[0] !== hora); // um aviso por hora
  if (falhas.length) e.avisos = [...e.avisos, [hora, `sem dados: ${falhas.join(', ')} (${motivo})`.slice(0, 300)]].slice(-50);
  if (falhas.length <= MOEDAS.length / 2) passo(e, d, hora); // com metade das moedas fora do ar, não faz nada
  e.ops = e.ops.slice(-500); e.dias = e.dias.slice(-800);
  await env.ROBO.put('estado', JSON.stringify(e));
  return e;
}
/** Velas de 5 min ou 1 h: [t, abre, max, min, fecha, volume em US$ (só da Gate.io)]. orc.n conta os pedidos: o plano grátis permite 50 por execução. */
async function velas5(m, qtd, orc, iv = '5m') {
  let motivo; orc.n++;
  try {
    const v = await ler(`https://api.gateio.ws/api/v4/spot/candlesticks?currency_pair=${m}_USDT&interval=${iv}&limit=${qtd}`, 'Gate.io');
    return { fonte: 'Gate.io', v: v.map(k => [+k[0], +k[5], +k[3], +k[4], +k[2], +k[1]]) };
  } catch (x) { motivo = x.message; }
  if (iv !== '5m' || orc.n >= 48) throw new Error(motivo);
  orc.n++;
  const j = await ler(`https://www.okx.com/api/v5/market/candles?instId=${m}-USDT&bar=5m&limit=${qtd}`, `${motivo}; OKX`);
  return { fonte: 'OKX', v: (j.data || []).map(k => [k[0] / 1000, +k[1], +k[2], +k[3], +k[4], null]) };
}
export function barraHora(mapa, t) { // vela de 1 h que termina junto com a de 5 min que começou em t
  let h = -1, l = Infinity, v = 0, o = 0;
  for (let q = t - 11 * V; q <= t; q += V) { const k = mapa.get(q); if (!k) return null; if (!o) o = k[1]; h = Math.max(h, k[2]); l = Math.min(l, k[3]); v = v == null || k[5] == null ? null : v + k[5]; }
  return [t - 11 * V, o, h, l, mapa.get(t)[4], v];
}
/** A cada 5 minutos: processa, em ordem, todas as velas fechadas desde a última vez (recupera até 8 horas de atraso). */
async function rodarLiga(env, agora, vol) {
  const chave = vol ? 'liga-vol' : 'liga', lista = vol ? VOLATEIS : MOEDAS, fim = Math.floor(agora / V) * V - V; // fim = última vela fechada
  let L = JSON.parse(await env.ROBO.get(chave) || 'null'), desde = L && L.ultima;
  if (!L) {
    if (vol) L = { versao: 1, inicio: fim, ultima: 0, robos: { volateis: novoEstadoDT(REGRA_DT, fim) }, ref: null, avisos: [] };
    else {
      L = novaLiga(fim);
      const a = JSON.parse(await env.ROBO.get('estado-dt') || 'null'); // a subita já estava rodando sozinha: continua de onde parou
      if (a && a.ultima) { a.n = a.ops.length; a.ganhos = a.ops.filter(o => o.ret > 0).length; delete a.fontes; a.avisos = []; L.robos.subita = a; desde = a.ultima; }
    }
  }
  if (fim <= desde) return L;
  const de = desde ? Math.max(desde + V, fim - 95 * V) : fim, d = {}, falhas = [], fontes = {}, orc = { n: 0 }; let motivo = '';
  await Promise.all(lista.map(async m => {
    try { const x = await velas5(m, (fim - de) / V + 14, orc); d[m] = new Map(x.v.map(k => [k[0], k])); if (!d[m].has(fim)) throw new Error(`${x.fonte} sem a última vela`); fontes[x.fonte] = (fontes[x.fonte] || 0) + 1; }
    catch (x) { delete d[m]; falhas.push(m); motivo = x.message; }
  }));
  // Faltou alguma moeda: espera até 30 minutos e processa tudo junto, na ordem certa, em vez de seguir sem ela
  if (falhas.length && desde && fim - desde < 6 * V) { L.esperas = (L.esperas || 0) + 1; await env.ROBO.put(chave, JSON.stringify(L)); return L; }
  const hora = Math.floor(fim / H) * H; L.fontes = fontes; L.avisos = L.avisos.filter(a => a[0] !== hora);
  if (desde && de > desde + V) L.avisos.push([hora, `parado por ${Math.round((de - desde) / H)} h`]);
  if (falhas.length) L.avisos.push([hora, `sem dados: ${falhas.join(', ')} (${motivo})`.slice(0, 300)]);
  L.avisos = L.avisos.slice(-50);
  if (falhas.length <= lista.length / 2) {
    let fecha = false; for (let t = de; t <= fim; t += V) if ((t + V) % H === 0) fecha = true;
    const ind = !vol && (fecha || L.frias !== 0) ? JSON.parse(await env.ROBO.get('liga-ind') || '{}') : null;
    for (let t = de; t <= fim; t += V) {
      const x = {}, ant = {};
      for (const m in d) { const a = d[m].get(t), b = d[m].get(t - V); if (a) x[m] = a.slice(1, 5); if (b) ant[m] = b[4]; }
      if (vol) { passoDT(L.robos.volateis, x, ant, t); segurar(L, x); L.ultima = t; continue; }
      let B = null; if ((t + V) % H === 0) { B = {}; for (const m of lista) B[m] = d[m] ? barraHora(d[m], t) : null; }
      passoLiga(L, ind, x, ant, t, B);
    }
    if (ind) { // aquece até 4 moedas por vez com velas de 1 h já fechadas
      const alvo = Math.floor((fim + V) / H) * H - H, fria = lista.filter(m => !ind[m] || ind[m].t !== alvo);
      await Promise.all(fria.slice(0, 4).map(async m => {
        if (orc.n >= 49) return;
        try {
          const x = await velas5(m, m === 'BTC' ? 900 : 200, orc, '1h'), I = novoInd();
          for (const b of x.v) if (b[0] <= alvo) hora1(I, b, m === 'BTC');
          if (I.t === alvo) { ind[m] = I; L.dia[m] = doDia(I); }
        } catch (x) { /* tenta na próxima */ }
      }));
      L.frias = lista.filter(m => !ind[m] || ind[m].t !== alvo).length;
      await env.ROBO.put('liga-ind', JSON.stringify(ind));
    }
  }
  for (const id in L.robos) { const e = L.robos[id]; e.ops = e.ops.slice(-60); e.dias = e.dias.slice(-800); }
  await env.ROBO.put(chave, JSON.stringify(L));
  return L;
}
export default {
  async scheduled(ev, env, ctx) {
    const t = Math.floor(ev.scheduledTime / 1000);
    const c = ev.cron || '';
    ctx.waitUntil(c.startsWith('4-59/5') ? rodarLiga(env, t, true) : c.includes('/5') ? rodarLiga(env, t, false) : rodar(env, t));
  },
  async fetch(req, env) {
    const cors = { 'Access-Control-Allow-Origin': env.ORIGEM || '*', Vary: 'Origin' };
    const j = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=60', ...cors } });
    if (req.method !== 'GET') return j({ erro: 'Use GET' }, 405);
    const rota = new URL(req.url).pathname, ler1 = k => env.ROBO.get(k);
    if (rota === '/liga') {
      const [a, b, c] = await Promise.all(['liga', 'liga-vol', 'estado'].map(ler1));
      return new Response(`{"liga":${a || 'null'},"vol":${b || 'null'},"panico":${c || 'null'}}`, j({}));
    }
    if (rota === '/estado-dt') { const L = JSON.parse(await ler1('liga') || 'null'); if (L) return j(L.robos.subita); }
    if (rota !== '/estado' && rota !== '/estado-dt') return j({ erro: 'Rota desconhecida' }, 404);
    const e = await ler1(rota.slice(1));
    return e ? j(JSON.parse(e)) : j({ erro: 'O robô ainda não rodou' }, 404);
  },
};
