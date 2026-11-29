---
description: Confere o código, faz commit e push no ramo claude/gestao-base e espera a publicação terminar
argument-hint: "[mensagem do commit, opcional]"
---
Publique as alterações atuais do app Gestão GranSul seguindo exatamente estes passos:

1. Rode `git fetch origin claude/gestao-base` e `git status`. Se o ramo local estiver atrás do remoto, rode `git pull --no-rebase origin claude/gestao-base` antes de continuar. Se houver conflito, PARE e me explique.
2. Rode `command -v node`. Se o Node não estiver instalado, PARE e diga: "Instale o Node no Terminal do Mac: `brew install node`". Se estiver, rode `node scripts/verificar_sintaxe.js`. Se apontar qualquer erro, PARE: mostre o erro, corrija (pedindo autorização para editar) e rode de novo até dar OK.
3. Mostre `git status --short` e `git diff --stat`. Inclua no commit só os arquivos ligados à alteração. Nunca inclua `.omc/`, `.DS_Store` nem arquivos de credencial.
4. Faça o commit com mensagem em português, curta, dizendo o que mudou e por quê. Se eu passei uma mensagem, use-a: $ARGUMENTS
5. Rode `git push origin claude/gestao-base`.
6. Se o commit NÃO mexeu em `apps-script/`, `scripts/verificar_sintaxe.js` nem no workflow, responda "Enviado; não dispara publicação do app" com o hash e termine.
7. Se mexeu, acompanhe a publicação:
   - Rode `command -v gh`. Se o `gh` não estiver instalado, diga: "Aguarde o ✅ em https://github.com/Jonacir2023/Gest-o-for-app-Gest-o-/actions (1 a 2 min) e recarregue o app com ⌘R. Para eu acompanhar sozinho, instale: `brew install gh` e depois `gh auth login`." e termine.
   - Pegue o hash com `git rev-parse HEAD` e rode `gh run list --workflow publicar-apps-script.yml --commit <hash> --limit 1 --json databaseId,status,conclusion`. Se vier vazio, a publicação ainda não apareceu: rode de novo até 5 vezes.
   - Rode `gh run watch <databaseId> --exit-status` e espere terminar.
   - Se terminar com sucesso, responda: "✅ Publicado. Recarregue o app com ⌘R." com o hash e os arquivos enviados.
   - Se falhar, rode `gh run view <databaseId> --log-failed` e mostre as últimas 30 linhas, diga em qual etapa falhou (a etapa "Conferir código antes de publicar" significa erro no código; o app continua na versão anterior) e proponha a correção.
