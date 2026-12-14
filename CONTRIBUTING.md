# Contribuindo

Obrigado pelo interesse em contribuir! Este projeto faz parte das bibliotecas
[mosconautas](https://github.com/mosconautas) e é licenciado sob a GPL-3.0.

## Como contribuir

1. Abra uma *issue* descrevendo o problema ou a proposta antes de começar a
   trabalhar em algo grande. Isso evita esforço duplicado.
2. Faça um *fork* e crie um *branch* a partir de `development`.
3. Garanta que os testes passam: `npm test`.
4. Garanta que o *lint* passa: `npm run lint`.
5. Abra um *pull request* para `development` explicando o que mudou e por quê.

## Padrões de código

O projeto usa [Biome](https://biomejs.dev) para *lint* e formatação:

```bash
npm run lint      # verifica
npm run lint:fix  # corrige o que for automático
npm run format    # formata
```

Escreva testes para qualquer comportamento novo. Os testes ficam em `tests/`
e rodam com Jest.

## Licença das contribuições

Ao enviar um *pull request*, você concorda que sua contribuição será
licenciada sob a GPL-3.0, a mesma licença do projeto.
