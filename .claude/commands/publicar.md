---
description: Confere o código, faz commit e push no ramo claude/gestao-base (publica o app)
argument-hint: "[mensagem do commit, opcional]"
---
Publique as alterações atuais do app Gestão GranSul seguindo exatamente estes passos:

1. Rode `git fetch origin claude/gestao-base` e `git status`. Se o ramo local estiver atrás do remoto, rode `git pull --no-rebase origin claude/gestao-base` antes de continuar. Se houver conflito, PARE e me explique.
2. Rode `node scripts/verificar_sintaxe.js`. Se apontar qualquer erro, PARE: mostre o erro, corrija (pedindo autorização para editar) e rode de novo até dar OK.
3. Mostre `git status --short` e `git diff --stat`. Inclua no commit só os arquivos ligados à alteração. Nunca inclua `.omc/`, `.DS_Store` nem arquivos de credencial.
4. Faça o commit com mensagem em português, curta, dizendo o que mudou e por quê. Se eu passei uma mensagem, use-a: $ARGUMENTS
5. Rode `git push origin claude/gestao-base`.
6. Responda em até 5 linhas: o hash do commit, os arquivos enviados e se a alteração dispara a publicação automática (só dispara se mexeu em `apps-script/`). Se disparar, diga: "Aguarde o ✅ em https://github.com/Jonacir2023/Gest-o-for-app-Gest-o-/actions (1 a 2 min) e recarregue o app com ⌘R."
