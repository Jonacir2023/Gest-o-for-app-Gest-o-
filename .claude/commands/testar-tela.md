---
description: Gera o roteiro de teste no app para o que mudou no último commit (ou num hash)
argument-hint: "[hash do commit, opcional]"
---
Leia `git show` do commit `$ARGUMENTS` (se vazio, use `HEAD`) do app Gestão GranSul e escreva um roteiro de teste para eu fazer no app aberto no Chrome. Não altere nenhum arquivo.

Formato (no máximo 10 passos):
- Antes: "Aguarde o ✅ do GitHub Actions e recarregue com ⌘R."
- Passos numerados: onde clicar (menu da esquerda → aba → botão), o que digitar e o **resultado esperado** de cada passo.
- Inclua pelo menos um caso de borda (campo vazio, data vencida, item inativo, lista vazia).
- No fim: "Se algo não bater, tire um print (⌘⇧4), cole aqui (⌘V) e diga o número do passo."
