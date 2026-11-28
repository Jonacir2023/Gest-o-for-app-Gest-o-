---
description: Revisa o último commit (ou um hash) procurando defeitos antes de testar no app
argument-hint: "[hash do commit, opcional]"
---
Revise o commit `$ARGUMENTS` (se vazio, use `HEAD`) do app Gestão GranSul. Não altere nenhum arquivo.

1. Rode `git show --stat` e `git show` do commit.
2. Rode `node scripts/verificar_sintaxe.js`.
3. Procure defeitos reais, nesta ordem de prioridade:
   - Telas que ficam presas em "Carregando…" ou não redesenham quando os dados chegam.
   - Função do servidor que devolve objeto `Date` à tela (o Google devolve vazio; usar `textoData_`/`isoData_`/`semDatas_`).
   - Leitura/gravação na planilha fora das funções `lerAba_`, `atualizarLinha_`, `excluirLinha_`, `ultimaLinha_`.
   - Regras do CLAUDE.md quebradas (RDO único por data+responsável+criador, motorista/operador, proibição CESBE).
   - Estilos CSS sem efeito por especificidade (ex.: `.grade-dados td` cobrindo a classe nova).
   - Casos de borda: lista vazia, data vazia, pessoa inativa, item com baixa.
4. Responda com uma tabela: Arquivo:linha | Defeito | Como reproduzir | Correção sugerida. Se não houver defeito, diga "Sem defeitos encontrados" e liste o que foi conferido.
