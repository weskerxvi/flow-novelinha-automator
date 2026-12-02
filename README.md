# Flow Novelinha Automator

Extensão para Chrome que organiza e automatiza a geração de vídeos e imagens de histórias no Google Flow. O painel lateral envia prompts em sequência, acompanha as cenas e pode baixar os resultados para uma pasta da história.

**Criado por weskerxvi** · Primeira versão publicada: **3.16** · Manifest V3

![Flow Novelinha Automator aberto no Chrome junto ao Google Flow](docs/exemplo.png)

## Recursos

- Quatro modos: **Texto para Vídeo**, **Quadro para Vídeo**, **Ingredientes para Vídeo** e **Texto para Imagem**.
- Fila a partir de roteiros de novelinha, prompts livres, arquivos `.txt`/`.md` e JSON.
- Leitura de fichas de personagens, seleção de referências presentes na cena e inclusão opcional de descrições e falas em PT-BR.
- Geração em lote com atraso aleatório configurável, quantidade de saídas, teste de uma cena e controles para iniciar/parar.
- Download automático para uma subpasta de `Downloads`, com nomes organizados por cena e história.
- Progresso por pasta, detecção de cenas já baixadas, leitura de pasta local, backup e restauração em JSON.
- Modo em segundo plano, captura de mídia e painel de logs/diagnóstico.

> A extensão automatiza a interface do Google Flow no Chrome. É necessário ter acesso ao Flow e selecionar nele o modo/modelo apropriado. A interface e os limites do serviço podem mudar; confira os resultados e os logs durante o uso.

## Instalação no Chrome

Esta pasta já contém a extensão pronta para carregar como extensão não empacotada; não é necessário instalar dependências.

1. Baixe ou clone este projeto e extraia os arquivos, se necessário.
2. No Chrome, abra `chrome://extensions`.
3. Ative **Modo do desenvolvedor**.
4. Clique em **Carregar sem compactação** e selecione a pasta do projeto (a que contém `manifest.json`).
5. Abra o Google Flow e entre no projeto em que deseja trabalhar.
6. Clique no ícone da extensão para abrir o painel lateral. Se o painel indicar que não encontrou o Flow, use **Conectar nesta aba atual**.

Após alterações nos arquivos, volte a `chrome://extensions`, clique em **Recarregar** e atualize a página do Flow.

## Uso rápido

1. **Conecte o Flow.** Deixe aberta a aba do Google Flow com um projeto carregado.
2. **Escolha o modo.** Para imagens, selecione Texto para Imagem. Para vídeo, escolha Texto, Quadro ou Ingredientes conforme seu fluxo. A opção Ingredientes para Vídeo é a seleção inicial.
3. **Configure a geração.** Ajuste saídas por prompt, intervalo aleatório, proporção e modelo nas abas Controle e Configurações. Em modo vídeo, confira se o Flow está realmente em Vídeo; a trava anti-imagem pode interromper envios se o Flow estiver num modo de imagem.
4. **Defina a pasta.** O campo Pasta da História indica uma subpasta dentro de `Downloads` (por exemplo, `Novela_Fazenda`). Auto-renomear e download automático vêm ativados por padrão.
5. **Adicione o conteúdo.** Cole o roteiro e clique em **+ Adicionar à Fila**, ou altere para **Prompts Livres**. Também é possível importar um arquivo `.txt` ou `.md`.
6. **Confira a fila.** Revise prompts e personagens. Use **Testar 1** para executar apenas a próxima tarefa pendente e validar a configuração.
7. **Execute.** Clique em **Executar** e acompanhe o progresso. Use **Parar** para interromper a fila.
8. **Retome com segurança.** Use **Verificar Cenas** para reconciliar arquivos baixados e progresso. **Backup** exporta o progresso atual; **Restaurar** importa um backup. **Zerar** apaga o progresso salvo da pasta selecionada.

## Formatos de roteiro

### Roteiro em texto

O parser reconhece um bloco opcional de fichas e cenas iniciadas por `Cena 1`, `Cena 2` etc. Os rótulos abaixo devem ser mantidos para a extração automática:

```text
Character Sheets
1. Ana
Prompt: Character sheet of a Brazilian woman, 28 years old, long red hair, teal blouse, neutral background.
Executivo: Character sheet of Ana wearing a navy business suit, office background.

Roteiro Cena por Cena
Cena 1
Personagens na cena: Ana
Falas em Português:
Ana: Eu sei o que você fez.
Prompt em Inglês: A tense cinematic close-up of Ana confronting someone in a rural house at night.

Cena 2
Personagens: Ana
Fala em Português: Você precisa me contar a verdade.
Prompt em Inglês: Ana walks through a sunlit field, cinematic camera movement, realistic film look.
```

As descrições de personagem podem conter variantes, como `Executivo:`. A extensão pode associar nomes mencionados na cena às fichas, anexar até três referências e acrescentar descrições e diálogos, conforme as opções ativadas.

### Prompts livres

No modo **Prompts Livres**, separe cada prompt por uma linha em branco. Cada bloco vira um item da fila.

```text
A cinematic vertical shot of a woman entering a farmhouse at dawn.

Close-up of a mysterious letter on a wooden table, dramatic lighting.
```

### JSON

O formato JSON aceita um array `cenas`; cada item deve ter `prompt` ou `prompt_en`. Campos opcionais incluem `numero`, `tipo`, `personagens` e `fala_pt`. Use `tipo: "personagem"` para itens de ficha/imagem.

```json
{
  "cenas": [
    {
      "numero": 1,
      "tipo": "video",
      "personagens": ["Ana"],
      "fala_pt": "Eu sei o que você fez.",
      "prompt_en": "A tense cinematic close-up of Ana in a farmhouse at night."
    },
    {
      "numero": 2,
      "tipo": "personagem",
      "personagens": "Ana",
      "prompt_en": "Character sheet of a Brazilian woman, 28 years old, long red hair, teal blouse."
    }
  ]
}
```

## Configurações importantes

- **Modelo de Vídeo Alvo:** `Manter modo Vídeo atual do Flow` é a opção mais conservadora; também há opções Veo e Omniflash.
- **Proporção:** Retrato 9:16 é o padrão para novelinhas; Paisagem 16:9 também está disponível.
- **Tempo limite:** define quanto aguardar por uma mídia antes de considerar que houve demora/erro.
- **Trava Anti-Imagem:** evita enviar tarefa de vídeo quando a interface do Flow parece estar em modo de imagem.
- **Parar fila se ocorrer erro:** interrompe o lote após uma cena falhar.
- **Segundo plano:** tenta manter o processamento ativo quando você alterna de janela. O navegador e o próprio Flow ainda podem afetar a execução.
- **Pular cenas já geradas:** usa progresso salvo e verificações disponíveis para evitar gerar a mesma cena novamente.
- **Regras do roteiro:** controlam anexos de personagens, reforço das descrições e inclusão de falas em PT-BR.

## Dados e downloads

As preferências, fila e progresso são armazenados localmente pelo Chrome usando `chrome.storage.local`. Os arquivos baixados vão para a pasta de Downloads do Chrome, dentro da subpasta informada. Para trocar de máquina ou perfil, exporte o progresso e restaure o arquivo JSON no outro perfil. O projeto não inclui servidor próprio nem envia roteiros para um backend deste repositório; prompts e mídias são processados pelo Google Flow conforme a sessão aberta no navegador.

## Estrutura do projeto

| Arquivo/pasta | Função |
| --- | --- |
| `manifest.json` | Configuração da extensão, permissões e pontos de entrada MV3. |
| `sidepanel.html`, `sidepanel.css`, `sidepanel.js` | Interface lateral, estilos, configurações e controle da fila. |
| `parser.js` | Leitura de roteiros, JSON, fichas de personagens e prompts livres. |
| `content.js` | Integração com a página do Flow: prompts, anexos, estado e mídia. |
| `background.js` | Coordenação, downloads, progresso e comunicação com o painel. |
| `bg_keepalive.js` | Suporte ao modo em segundo plano na página do Flow. |
| `icons/` | Ícones da extensão. |
| `docs/exemplo.png` | Captura da extensão aberta no Chrome junto ao Flow. |

## Solução de problemas

- **Flow não detectado:** abra a página do Flow, atualize-a e use **Conectar nesta aba atual**.
- **Prompt ou botão não encontrado:** confirme que o projeto do Flow terminou de carregar; abra **Logs de Depuração** e use **Inspecionar UI**.
- **Geração interrompida:** confira o modo selecionado no Flow, o tempo limite e a opção de parar a fila em caso de erro. O botão **Testar 1** ajuda a validar sem iniciar o lote inteiro.
- **Cena duplicada ou progresso incorreto:** use **Verificar Cenas** ou **Ler Pasta PC** para atualizar o estado. O nome da pasta selecionada identifica o progresso salvo.
- **Mudanças no Flow:** atualize a aba e a extensão. Se a integração continuar falhando, consulte os logs; alterações no site podem exigir ajuste no código da extensão.

## Licença

Este projeto está licenciado sob a licença MIT. Consulte o arquivo [LICENSE](LICENSE) para ver o texto completo.
