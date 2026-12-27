# Guía de Contribución

¡Gracias por tu interés en contribuir al sitio web de GDG ICA! Esta guía explica cómo participar en el proyecto.

## Antes de empezar

- Lee el [Código de Conducta](CODE_OF_CONDUCT.md).
- Revisa los [issues](https://github.com/GDGXICA/gdgxica.github.io/issues) y [pull requests](https://github.com/GDGXICA/gdgxica.github.io/pulls) abiertos para no duplicar trabajo.
- Para cambios grandes, abre un issue primero y acordemos el enfoque.
- Consulta con el equipo antes de agregar dependencias.
- Si encontraste una vulnerabilidad, no abras un issue: sigue la [Política de Seguridad](SECURITY.md).

El contenido público (eventos, speakers, equipo, sponsors, galería, foro) no vive aquí, sino en [`GDGXICA/gdg-ica-data`](https://github.com/GDGXICA/gdg-ica-data).

## Configuración local

Los requisitos y todos los comandos están en el [README](../README.md).

```bash
pnpm install
pnpm dev
```

Las imágenes de eventos, speakers y equipo tampoco están en este repositorio. Para verlas en local, clona `gdg-ica-data` junto a este proyecto y cópialas (git las ignora):

```bash
git clone --depth 1 https://github.com/GDGXICA/gdg-ica-data.git ../gdg-ica-data
cp -r ../gdg-ica-data/images/* public/
```

## Flujo de trabajo

1. Haz un fork y crea tu rama desde `main`: `feature/…`, `fix/…`, `docs/…` o `chore/…`.
2. Haz tus cambios y comprueba que pasan `pnpm lint`, `pnpm test` y `pnpm build`. Si tocaste `functions/`, corre también `pnpm test:functions`; si tocaste las reglas de Firebase o los permisos, `pnpm test:rules`.
3. Haz commit con el formato de abajo. `main` exige [commits firmados](https://docs.github.com/es/authentication/managing-commit-signature-verification).
4. Abre un pull request pequeño y enfocado hacia `main`, con capturas si hay cambios visuales.

Para fusionarlo hacen falta una aprobación, los checks de CI en verde y las conversaciones resueltas.

## Formato de commits

Usamos [Conventional Commits](https://www.conventionalcommits.org/es): `feat:`, `fix:`, `docs:`, `style:`, `refactor:`, `test:` y `chore:`.

Ejemplo: `feat: add sponsors section to the homepage`

## Reglas de código

- Sin `console.log` en código de producción.
- Sin `!important` en CSS; usa utilidades de Tailwind.
- Componentes `.astro` para contenido estático; React solo para interactividad en el cliente.
- camelCase para variables y funciones, PascalCase para componentes.
- El contenido del sitio está en español.

## ¿Tienes preguntas?

Abre un issue o escríbenos a **gdgica1@gmail.com**.
