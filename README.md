# Visualizador IFC

Visualizador de modelos BIM no formato **IFC** (IFC2x3, IFC4, IFC4.3), para **navegador e desktop**,
com foco em **cortes, medições, propriedades BIM e detecção de conflitos**.

> Proposta de arquitetura e plano de MVP: ver [docs/arquitetura.md](docs/arquitetura.md).

## Estado atual (v0.3)

### Novidades da v0.3: rastreabilidade e armaduras

- **Rastreabilidade de cada elemento**: GlobalId, Tag de origem, tipo, material, pavimento e
  disciplina, sempre com o critério usado. O material vem do próprio elemento ou, se ele não tiver,
  do seu tipo (`IfcRelDefinesByType`), percorrendo camadas, perfis, constituintes e listas.
- **Disciplina** por regras explícitas, nesta ordem: `LoadBearing` verdadeiro, classe IFC
  estrutural, "Structural/Estrutural" no nome ou tipo, classe de instalações, classe arquitetônica.
- **Aba Armaduras** (`IfcReinforcingBar`): quantidade, comprimento total e massa de aço; tabelas por
  bitola, por pavimento e por elemento hospedeiro; 3D colorido por bitola; armaduras dentro dos
  hospedeiros transparentes.
- Diâmetro lido de `NominalDiameter` ou, na falta dele, do raio do `IfcSweptDiskSolid` na
  geometria. Comprimento de `BarLength` ou do parâmetro de comprimento (ex.: `Longitud`). Massa =
  π·r²·L·7.850 kg/m³. Cada barra registra a origem de cada número.
- **Elemento hospedeiro** inferido pela geometria (o menor elemento estrutural cuja caixa
  envolvente contém a barra), com o grau de confiança, quando o IFC não declara a relação.
- **Relatórios de rastreabilidade e de armaduras** em HTML (com gráficos, imprimível em PDF) e CSV
  (uma linha por elemento ou por barra).

Conferido contra uma leitura independente do IFC (script Python que não usa o motor do app), no
`school_str.ifc`: 619 barras, 6.432,41 m e 14.279,64 kg, idênticos por bitola (19M, 16M, 13M) e por
pavimento; materiais idênticos classe a classe.

### Recursos anteriores

- Abre arquivos `.ifc` localmente (nada é enviado a servidores), por botão ou arrastando o arquivo.
- Navegação 3D (órbita, zoom, deslocamento) e grade de referência.
- Árvore espacial com nomes: Projeto → Terreno → Edifício → Pavimento.
- Seleção precisa por clique simples (raio exatamente no pixel do cursor), pré-seleção ao passar o mouse, Ctrl+clique para somar, Esc para limpar.
- Renderização com contornos de arestas, oclusão de ambiente, antisserrilhamento e luz de céu.
- **Pavimentos**: designação, cota (atributo `Elevation`) e altura piso a piso, com isolamento por pavimento.
- **Relatórios** na tela e em arquivo: HTML autocontido (imprime em PDF) com gráficos, quantitativos por classe (volume, área, comprimento, com a origem de cada número) e CSVs.
- Painel de propriedades: atributos, conjuntos de propriedades (Psets) e quantidades (Qtos).
- Fase larga da detecção de conflitos (`findCandidatePairs`), testada contra força bruta.
- Casca desktop em Electron que reaproveita 100% do build web.
- **Cache local** (`.frag` no armazenamento privado do navegador): a reabertura do mesmo arquivo pula a conversão.
- **Vários modelos** ao mesmo tempo, cada um com mostrar/ocultar e fechar.
- **Filtros por classe IFC** (vigas, lajes, pilares…) com contagem de elementos.
- **Busca** por nome ou classe, sem diferenciar acentos, com enquadramento automático da câmera.
- **Isolar** o elemento selecionado e **Mostrar tudo**.
- **Exportar para Excel (CSV)** as propriedades de um elemento ou de uma classe inteira (padrão brasileiro: `;` e vírgula decimal).

Medido com o modelo de exemplo `school_str.ifc` (8,2 MB, Revit) num Chrome headless com renderização
por software: primeira abertura em **3,7 s**, reabertura pelo cache em **1,4 s**; exportação das
375 vigas com todas as propriedades em CSV.

## Estrutura

```
packages/viewer-core   Motor: fachada sobre That Open Components, propriedades, árvore, conflitos
apps/web               Interface React + Vite (também usada pelo desktop)
apps/desktop           Casca Electron (protocolo app:// servindo o build web)
```

A interface conversa apenas com `IfcViewer` (`packages/viewer-core/src/viewer.ts`). Se a biblioteca
de base mudar de versão, ajustamos um único lugar.

## Como rodar

Requisitos: Node.js 22+ e pnpm 10+.

```bash
pnpm install
pnpm dev          # abre http://localhost:5173
pnpm test         # testes de unidade
pnpm typecheck    # verificação de tipos
pnpm build        # build de produção (apps/web/dist)
pnpm desktop      # build web + abre o app desktop
pnpm --filter @vifc/desktop dist:win   # gera o .exe portátil para Windows
```

### Executável para Windows

`dist:win` gera `apps/desktop/release/VisualizadorIFC-<versão>-portatil.exe`: um arquivo único,
sem instalação e sem dependências (o Chromium e o motor de visualização vão dentro). Basta copiar
para a área de trabalho e dar duplo clique. Pode ser gerado a partir do Linux.

Como o executável ainda não tem assinatura digital (certificado pago), o Windows SmartScreen pode
avisar na primeira execução: clique em **Mais informações → Executar assim mesmo**.

## Pilha e licenças

| Componente | Versão | Licença |
|---|---|---|
| @thatopen/components | 3.6.1 | MIT |
| @thatopen/fragments | 3.6.2 | MIT |
| web-ifc | 0.0.81 | MPL-2.0 |
| three | 0.187.0 | MIT |
| React | 19 | MIT |
| Electron | 45.7.0 | MIT |

## Próximas fases

| Fase | Entrega |
|---|---|
| F2 | Planos e caixa de corte, medições de distância, área, ângulo e volume |
| F3 | Detecção de conflitos completa: fase fina, regras A×B, tolerância e folga, relatório e BCF |
| F4 | Instaladores desktop, abrir `.ifc` por duplo clique, atualização automática, PWA |
