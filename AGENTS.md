# Agent notes

Astro 7 + Tailwind CSS v4 + Vite+ static blog.

- Use `vp run dev|build|preview` for Astro scripts (plain `vp dev|build|preview` runs Vite without Astro).
- Run `vp run check` first on a fresh checkout to generate Astro content types.
- Required gate: `vp run check && vp check && vp run lint && vp run i18n:check && vp run test:unit && vp run build`.
- End-to-end and visual verification use `e2e`; read `.agents/skills/e2e/SKILL.md` and `.agents/skills/verify-sionrbot-blog/SKILL.md` before writing or running browser checks.
