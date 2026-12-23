# harness-dashboard

Panel local, de solo lectura, sobre el uso del harness de Claude Code.

- Ficha y decisiones: en el vault configurado en el bloque `claude-harness` de `~/.claude/CLAUDE.md`, carpeta `Proyectos/harness-dashboard/`.
- Stack: Vue 3, Vite, Tailwind, ECharts, Express y TypeScript (workspaces de npm).
- Nunca guardar mensajes, código ni resultados de herramientas en los resúmenes.
- Los tests usan registros inventados, nunca los de `~/.claude`.
