# Arquitetura (resumo e decisões)

Documento completo, com a explicação para leigos, alternativas avaliadas, metas de desempenho e riscos:
<https://claude.ai/artifact/Ktvi67n8fcQTGPqbuBDCtu>

## ADR-001: Motor de visualização: That Open Engine

- **Decisão**: `@thatopen/components` + `@thatopen/fragments` + `web-ifc`.
- **Motivo**: licenças MIT/MPL compatíveis com produto comercial fechado; cortes, medições, árvore e
  propriedades prontos; formato Fragments reduz o IFC a ~1/7 para reabertura rápida.
- **Descartados**: xeokit (AGPL-3.0), motor próprio (custo de anos).
- **Consequência**: detecção de conflitos não vem pronta; será implementada por nós (ver ADR-003).

## ADR-002: Desktop: Electron

- **Decisão**: Electron, carregando o mesmo build da web por um protocolo interno `app://`.
- **Motivo**: Chromium embutido garante WebGL/WebGPU idênticos em Windows, macOS e Linux.
- **Alternativa**: Tauri 2 (instalador ~10x menor, mas usa o navegador do sistema; no Linux o
  desempenho 3D do WebKitGTK é irregular).

## ADR-003: Detecção de conflitos própria, em duas fases

1. **Fase larga** (`src/clash/broadphase.ts`): caixas envolventes + *sweep and prune*. Pronta.
2. **Fase fina** (F3): triângulo contra triângulo com `three-mesh-bvh`, num Web Worker.
3. **Fase 2 do produto**: IfcOpenShell/IfcClash (LGPL) como processo auxiliar para alta precisão.

Margem `m` em metros: `m > 0` folga mínima, `m = 0` conflito físico, `m < 0` tolerância.
