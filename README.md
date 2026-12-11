# Visualizador IFC

Visualizador de modelos BIM no formato **IFC** (IFC2x3, IFC4, IFC4.3), para **navegador e desktop**,
com foco em **cortes, medições, propriedades BIM e detecção de conflitos**.

> Proposta de arquitetura e plano de MVP: ver [docs/arquitetura.md](docs/arquitetura.md).

## Estado atual (Fase F0, fundação)

- Abre arquivos `.ifc` localmente (nada é enviado a servidores), por botão ou arrastando o arquivo.
- Navegação 3D (órbita, zoom, deslocamento) e grade de referência.
- Árvore espacial com nomes: Projeto → Terreno → Edifício → Pavimento.
- Seleção por duplo clique no modelo ou por clique na árvore, com destaque em laranja.
- Painel de propriedades: atributos, conjuntos de propriedades (Psets) e quantidades (Qtos).
- Fase larga da detecção de conflitos (`findCandidatePairs`), testada contra força bruta.
- Casca desktop em Electron que reaproveita 100% do build web.

Medido em 11/12/2026 com o modelo de exemplo `school_str.ifc` (8,2 MB, Revit): conversão em **3,3 s**
num Chrome headless com renderização por software.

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
```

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
| F1 | Cache `.frag` (reabertura rápida), filtros por classe IFC, busca, exportar propriedades, vários modelos |
| F2 | Planos e caixa de corte, medições de distância, área, ângulo e volume |
| F3 | Detecção de conflitos completa: fase fina, regras A×B, tolerância e folga, relatório e BCF |
| F4 | Instaladores desktop, abrir `.ifc` por duplo clique, atualização automática, PWA |
