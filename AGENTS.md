# Agent notes

Astro 7 + Tailwind CSS v4 + Vite+ static blog.

- Use `vp run dev|build|preview` for Astro scripts (plain `vp dev|build|preview` runs Vite without Astro).
- Run `vp run check` first on a fresh checkout to generate Astro content types.
- Required gate: `vp run check && vp check && vp run lint && vp run i18n:check && vp run test:unit && vp run build`.
