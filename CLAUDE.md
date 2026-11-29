# CLAUDE.md — Gestão GranSul

Regras do projeto para qualquer trabalho feito pelo Claude neste repositório.

## App

- O app Gestão GranSul é construído em Google Apps Script, com o código-fonte
  na pasta `apps-script/`.
- A publicação é automática: todo push no ramo `claude/gestao-base` que altera
  algo em `apps-script/**` dispara o GitHub Action
  `.github/workflows/publicar-apps-script.yml`, que envia o código ao projeto
  do Apps Script (`clasp push`) e cria uma nova versão na implantação existente
  (`clasp deploy`), sem trocar a URL `/exec`.
  - Não editar o código direto no editor do Apps Script — a próxima publicação
    sobrescreve.

## Proibições

- Nunca escrever "CESBE" em nenhuma parte do app: código, telas, textos fixos,
  marca, nomes de arquivo e relatórios (PDF). Este projeto é do GranSul.
  - Dados digitados pelos usuários nos cadastros (ex.: empresa "Cesbe" no
    Efetivo) não são alterados pelo Claude sem pedido expresso do usuário.
- Nunca usar endereços (URLs), IDs de projeto, chaves ou implantações do
  GitHub ou do Supabase de outros projetos. Usar somente os deste
  repositório.

## A planilha nunca perde linha — regra do usuário (29/11/2026)

- Nenhuma linha da planilha é apagada, por nenhum caminho. A planilha é a base de consulta
  do robô Claude que vai ficar na página inicial.
- "Excluir" = preencher `excluido_em` (coluna criada na hora se a aba não tiver), via
  `excluirLinha_` / `excluirLinhasOnde_` / `marcarOnde_`. `lerAba_` não devolve linhas marcadas.
- Nunca usar `deleteRow`, `clearContent` em dados ou reescrever blocos da aba.
- Para o robô: linha com `excluido_em` ou `substituido_por` preenchido é histórico, não dado vigente.

## Regra do RDO

- Um RDO por combinação de (local + data + responsável + criador).
- Ao reenviar um RDO com a mesma combinação, o mais antigo sai das telas: fica na planilha com
  `substituido_por` = id do novo e `excluido_em`; os filhos (efetivo, equipamentos, atividades,
  eventos, fotos) recebem `excluido_em`. A lixeira do RDO faz o mesmo com `substituido_por` = `excluido`.

## Regras de motorista/operador

- Veículo leve: qualquer pessoa do efetivo com CNH e direção defensiva em dia
  pode dirigir.
- Veículo pesado: exige função "Motorista" e CNH e direção defensiva em dia.
- Equipamento: exige função "Operador".

## Regra de edição

- Todo campo aberto para edição deve ser editável, sem exceção. Campo que vem de outro cadastro
  (ex.: "Direção defensiva até" em Equipamentos, que é do Efetivo) é editável e, ao salvar,
  grava de volta no cadastro de origem.

## Fluxo de trabalho

- Antes de começar: `git fetch origin claude/gestao-base` e `git pull --no-rebase` se estiver atrás
  (o ramo também recebe commits da sessão na nuvem).
- Antes de todo commit que mexa em `apps-script/`: `node scripts/verificar_sintaxe.js`.
  A publicação automática roda o mesmo verificador e NÃO publica se ele falhar.
- Comandos prontos: `/publicar [mensagem]`, `/revisar [hash]`, `/testar-tela [hash]`.
- Commits em português, um assunto por commit. Nunca `push --force`, nunca trocar de ramo.

## Mapa do código

| Arquivo | O que tem |
|---|---|
| `apps-script/Codigo.gs` | `TABELAS` (aba → colunas), catálogos de veículos (`CATALOGO_*`), `ESPECIFICACOES_PADRAO`, `VALORES_PERMITIDOS` (listas fechadas), `REGRAS`, `criarAbas` |
| `apps-script/Servidor.gs` | Todas as funções chamadas pela tela (`google.script.run`) e o acesso à planilha |
| `apps-script/Formatacao.gs` | `prepararPlanilha` (formatação das abas, roda à mão no editor) |
| `apps-script/Backup.gs` | `backupDiario` (cópia da planilha na pasta "Gestão GranSul - Backups", 30 mais recentes), `ativarBackup` (roda uma vez no editor: autoriza o Drive e agenda às 23h) |
| `apps-script/Fotos.gs` | Fotos do RDO no Drive ("Gestão GranSul - Fotos RDO"): `salvarFotoDrive_`, `fotoBase64_`, `limparFotosAntigas` (a cada 15 dias, fotos com mais de 15 dias vão para a lixeira do Drive e `rdo_fotos.removida_em` é preenchido; gatilho criado por `ativarBackup`) |
| `apps-script/Index.html` | A tela inteira: CSS, seções e JavaScript do navegador |
| `scripts/verificar_sintaxe.js` | Verificador usado antes de publicar |
| `index.html`, `pauta.html` (raiz) | Versão antiga em GitHub Pages; não é o app publicado |

**Servidor.gs, por módulo**
- Acesso e sessão: `doGet`, `usuarioAtual_`, `exigirUsuario_` (aba `usuarios`: email, nome, perfil, ativo), `dadosSessao`, `carregarBase`.
- RDO: `listarRdos`, `detalheRdo`, `salvarRdo` (marca o anterior de mesmo local+data+responsável+criador como substituído via `apagarRdos_`), `validarRdo_`, `excluirRdo` (marca), trava `dentroJanelaTrava_`.
- Relatório do dia: `relatorioDiaPdf` → `montarHtmlRelatorio_` (layout do modelo RDO, nesta ordem: resumo geral, clima, lançamentos, atividades, efetivo por função/empresa, equipamentos, eventos, observações, registro fotográfico, resumo da semana, do mês e total da obra via `resumoPeriodo_`, check-in a fazer/fazendo, assinaturas) → PDF "RDO NN.pdf" (`nomeRdo_`) na pasta "Gestão GranSul - Relatórios RDO" (`pastaRelatorios_`; exige `ativarBackup` uma vez). Nº do RDO: `numeroRdo_` (26/11/2026 = 01, igual ao `numeroRdo` do Index.html).
- Check-in: `listarCheckin`, `salvarCheckin`. Pauta: `listarLideresPauta`, `entrarPauta`, `listarPauta`, `salvarPautaItem`, `espelharNoCheckin_`.
- Cadastros genéricos: config `CADASTROS` (obrig, unico, baixa, usos, renomeia) + `carregarCadastros`, `salvarCadastro`, `excluirCadastro`, `CAMPOS_NUMERICOS`, `ROTULOS`.
- Motorista/operador: `classeFuncao_`, `classeExigida_`, `motoristaApto_`, `condutorInvalido_`, `situacaoVencimento_`.
- Planilha (use SEMPRE estas): `lerAba_`, `anexarLinhas_`, `atualizarLinha_`, `atualizarCelula_`, `excluirLinha_` / `excluirLinhasOnde_` (marcam `excluido_em`, não apagam), `marcarOnde_`, `colunaGarantida_`, `ultimaLinha_`, `linhaDoId_`, `garantirAba_`, `cabecalho_`.
  - `lerAba_` lê cada aba uma vez por chamada ao servidor e devolve cópias. **Toda gravação feita fora dessas funções precisa chamar `esquecerAbas_()`**, senão uma leitura seguinte na mesma chamada vê o dado antigo.
- Datas: `isoData_` (→ 'aaaa-mm-dd'), `textoData_` (→ 'dd/mm/aaaa hh:mm'), `semDatas_` (limpa um registro), fuso `FUSO`.

**Index.html**
- Seções: `vInicio` (menu), `vLista` (lista de RDO), `vForm` (formulário do RDO), `vCheckin`, `vPauta`, `vCadastros`.
- Navegação: `mostra(rota)` + botões `data-rota`. Partida: `iniciar()`.
- RDO: `novoRdo`, `abrirRdo`, `preencheRdo`, `montaApontamento`, `montaEquipamentos`, `validar`, `montarPayload`, `carregaRdos`.
- Cadastros: objeto de configuração `CAD` (campos, listas, catálogos), `renderCad`, `linhaCadView`, `linhaCadForm`, `salvaCad`, `excluiCad`, `carregaCadastros` (guarda em `CADD`).
- Utilidades: `toast`, `opcoes`, `chip`, `esc`, `dataBR`.

## Armadilhas conhecidas (cada uma já custou retrabalho)

- **Nunca devolver `Date` à tela.** Se o retorno de uma função contiver um objeto `Date`, o Google entrega `null` e a tela fica vazia. Converter com `textoData_`/`isoData_`/`semDatas_`.
- **Linha fantasma na planilha:** `lerAba_` só considera linhas com a coluna A preenchida; `ultimaLinha_` mede pela coluna A. Não usar `getLastRow()` para gravar.
- **Sem caixas de seleção nas abas:** elas criam linhas com `FALSE` que viram registros fantasmas.
- **Tela presa em "Carregando…":** todo retorno assíncrono precisa redesenhar a seção que está visível (ex.: `carregaCadastros` chama `abrirInicio` se `vInicio` estiver aberta).
- **CSS sem efeito:** `.grade-dados td { background:#fff }` cobre classes simples; escrever `.grade-dados td.classe` / `.grade-dados tr.classe td`.
- **Acesso:** o app roda "como o dono"; `Session.getActiveUser()` só traz o e-mail do dono em contas Gmail. Outros usuários ainda dependem de login próprio (pendente).
- **Não editar no editor do Apps Script:** a próxima publicação sobrescreve.

## Configuração do Claude neste projeto

- `.claude/settings.json` desliga todos os ganchos (`disableAllHooks`): plugins instalados na conta
  (codedna, codeflash, code-modernization, claude-security etc.) não rodam aqui. Não reativar.
- `/publicar` acompanha a publicação até o fim se o GitHub CLI (`gh`) estiver instalado e logado no Mac.
