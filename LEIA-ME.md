# Análise de ativos — versão 0.16

Site pessoal que dá a cada ação (B3 e EUA) ou criptomoeda uma nota de 0 a 100 por pilares,
com travas de risco, gráfico do TradingView e notícias. Custo zero: GitHub Pages + GitHub Actions + Cloudflare Workers.

## O que há nesta pasta

| Arquivo | Para que serve | Onde vai |
|---|---|---|
| `index.html` | A ficha do ativo | GitHub |
| `metodologia.html` | "Como a nota é calculada" | GitHub |
| `app.js` | Busca os dados e desenha a página | GitHub |
| `motor.js` | Indicadores, pontuação, travas e nota | GitHub |
| `tecnico.js` | Leituras comentadas de cada indicador | GitHub |
| `grafico.js` | Gráfico principal interativo | GitHub |
| `painel.js` | Cartões com mini-gráficos | GitHub |
| `macro.js` | Pilar Ambiente macro e seus cartões | GitHub |
| `fundamentos.js` | Balanços da SEC: pilares Valor, Qualidade e Saúde | GitHub |
| `resultados.js` | Pilar Resultados e notícias | GitHub |
| `tecnologia.js` | Ferramentas para empresas de tecnologia dos EUA | GitHub |
| `valuation.js` | DCF reverso e cenários de preço justo | GitHub |
| `tokenomics.js` | Oferta, diluição e calendário de desbloqueios | GitHub |
| `cripto.js` | Derivativos, livro de ofertas, sentimento, relação com o BTC e níveis de day trade | GitHub |
| `dados/desbloqueios.json` | Calendário de desbloqueios de tokens (editável) | GitHub |
| `carteira.js` | Minha carteira e sinais | GitHub |
| `macro/coletar.py` | Coleta diária dos dados macro | GitHub |
| `macro/coletar_cvm.py` | Coleta diária dos balanços da CVM | GitHub |
| `.github/workflows/cvm.yml` | Agenda a coleta da CVM (dias úteis) | GitHub |
| `dados/cvm/` | Balanços das empresas da B3 (o robô atualiza) | GitHub |
| `.github/workflows/macro.yml` | Agenda a coleta (2× por dia útil) | GitHub |
| `dados/macro.json` | Dados macro já coletados (o robô atualiza) | GitHub |
| `config.js` | Endereço do seu Worker (você edita) | GitHub |
| `worker/worker.js` | Busca os dados nas fontes e guarda as chaves | Cloudflare |

## Passo 1 — Worker na Cloudflare (uns 5 minutos)

1. Entre em dash.cloudflare.com → **Workers & Pages** → **Create** → **Create Worker**.
2. Dê o nome `analise-ativos` e clique em **Deploy**.
3. Clique em **Edit code**, apague o código de exemplo, cole todo o conteúdo de `worker/worker.js` e clique em **Deploy**.
4. Copie o endereço do Worker (algo como `https://analise-ativos.SEU-NOME.workers.dev`).
5. Teste no navegador: `ENDERECO/precos?simbolo=PETR4.SA` deve mostrar um texto longo com preços.
   Se aparecer erro do Yahoo, me avise: o Yahoo às vezes recusa servidores na nuvem e teremos de trocar a fonte.

## Passo 2 — Site no GitHub Pages (uns 5 minutos)

1. Em github.com, crie um repositório **público** chamado `analise-ativos`.
2. **Add file → Upload files**: arraste o conteúdo da pasta inteira (menos a pasta `worker` e a pasta `dev`), mantendo as subpastas `macro`, `dados` e `.github`.
   A pasta `.github` começa com ponto e pode ficar oculta: no Mac, aperte Cmd+Shift+. no Finder para vê-la.
3. Abra `config.js` no GitHub (ícone de lápis) e troque o endereço de exemplo pelo do seu Worker. Salve (**Commit changes**).
4. **Settings → Pages → Build and deployment**: Source = *Deploy from a branch*, Branch = `main`, pasta `/ (root)`. Salve.
5. Em um ou dois minutos o site abre em `https://SEU-USUARIO.github.io/analise-ativos/`.

## Passo 3 — Coleta automática dos dados macro

1. Não é preciso mudar as permissões do repositório: cada robô já declara a permissão de gravar só os próprios dados. Deixe *Workflow permissions* em **Read repository contents** (o padrão), que é mais seguro.
2. Abra a aba **Actions** e rode à mão, uma vez, **Dados macro** e **Balanços CVM** (botão **Run workflow**).
3. Daí em diante, os robôs rodam sozinhos de segunda a sexta: dados macro às 7h17 e 19h17, balanços da CVM às 8h43 (Brasília).

## Passo 4 — Variáveis do Worker

Em **Settings → Variables and Secrets** do Worker:

- `SEC_CONTATO` = seu e-mail (**obrigatória**) → a SEC exige um contato em cada consulta; sem ela, os balanços das ações americanas não carregam.
- `ORIGEM` = `https://SEU-USUARIO.github.io` (**recomendada**) → impede outros sites de usar o seu Worker pelo navegador.

Observação: no endereço gratuito `*.workers.dev` a Cloudflare não guarda respostas em cache, então cada consulta vai às fontes. Para uso pessoal isso cabe com folga no limite gratuito de 100 mil consultas por dia.
- `COINGECKO_KEY` (tipo *Secret*) = chave gratuita "Demo" criada em coingecko.com/en/api → mais estabilidade nas consultas de cripto.

## O que esta versão já faz

- Ações B3 e EUA: histórico diário completo desde a listagem, pilar Tendência e momento completo, trava de liquidez e trava de swing.
- Cripto: tendência, liquidez e oferta (CoinGecko + Binance/Gate), com quatro travas.
- Gráfico interativo do TradingView (períodos de 1 minuto a 1 mês) e notícias dos últimos 30 dias.
- Nota parcial quando faltam pilares; sem veredito se os dados cobrirem menos de 50% do peso do perfil.
- Ambiente macro: Brasil (juros longos, curva DI da B3, juro real, dívida pública, IPCA, M2, IBC-Br, câmbio), EUA (Treasuries, curva, juro real, Fed, M2, dívida federal, DXY, VIX) e cripto (stablecoins, M2, DXY, juro real, Fed, VIX).
- Ações da B3: balanços da CVM (DFP e ITR) com os mesmos pilares e travas.
- Ações americanas: balanços da SEC com Valor, Qualidade, Saúde financeira, F-score, travas de dívida e links do último resultado.
- Perfis: ações em swing longo ou buy and hold; cripto em swing curto ou day trade (gráfico de 1 hora).
- Valuation (EUA): DCF reverso, três cenários de preço justo e P/L projetado pelo consenso.
- Ranking por valor de mercado dos EUA (geral, tecnologia e tecnologia em crescimento), com próximo resultado.
- Mercado cripto: funding, open interest, long/short, liquidações e livro de ofertas (Gate.io), Fear & Greed, força contra o BTC, VWAP e pivôs.
- Tokenomics: valor de mercado, FDV, oferta por emitir e calendário de desbloqueios com trava.
- Tecnologia (EUA): ciclo do setor, valuation contra o próprio histórico, Regra dos 40, estoques, P&D, diluição e comparação com pares.
- Resultados: último trimestre contra o mesmo trimestre do ano anterior, reação do preço ao resultado e tom das notícias com peso mínimo.
- Carteira: registre compras e vendas; cada posição recebe sinal (Manter, Pode reforçar, Atenção, Revisar a tese, Rebalancear; no swing, stop e alvo).
- Botão que copia um resumo para você colar no Claude e pedir a análise de contexto.

## Próximas etapas

1. Fundamentos de protocolos cripto (DefiLlama).
2. Backtest para calibrar pesos e travas.

Diagnóstico por critérios, não recomendação de investimento.

## Robô simulado (dinheiro fictício)

`robo/robo.js` é um segundo Worker, separado do Worker de dados. Ele acorda de hora em hora, lê preços públicos da
Gate.io e registra compras e vendas fictícias. Não tem chave de corretora nem código para enviar ordens.

1. Na Cloudflare, crie outro Worker (ex.: `robo-simulado`) e cole o conteúdo de `robo/robo.js`.
2. Crie um namespace em **Storage & Databases → KV** e ligue-o ao Worker em **Settings → Bindings** com o nome `ROBO`.
3. Em **Settings → Trigger Events**, adicione dois Crons: `1,11,21,31,41,51 * * * *` (robô Pânico: age no minuto 1; os outros só repetem se esse falhar) e `3-58/5 * * * *` (robô Queda súbita: a cada 5 minutos).
4. Em **Variables**, crie `ORIGEM` com o endereço do seu site.
5. Coloque o endereço do Worker em `ROBO_URL`, no `config.js`.
