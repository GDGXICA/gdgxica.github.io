---
version: 1
slug: "src-pages-index-astro"
primary_target: "src/pages/index.astro"
related_targets:
  ["src/components/home", "src/components/night", "src/styles/night.css"]
---

# Home pública (gdgica.com/)

## Scope and mode

Persuade. Visitante: estudiantes y devs de Ica (muchos en el celular, con datos), asistentes que vuelven buscando el próximo evento, posibles speakers y sponsors. Acción: registrarse al próximo evento destacado y unirse a la comunidad. Prueba real: datos de gdg-ica-data (eventos, registrados/cupos, cifras), fotos propias de eventos, la credencial que ya existe en /events/{slug}/credencial. Restricciones: titular "Google Developer Group Ica" (decisión del usuario 2026-12-25); colibrí fiel a la referencia del usuario; Google blue para la acción; sin inventar cifras ni testimonios; el mundo nocturno con líneas doradas y la escena 3D se quedan (el usuario rechazó tres mundos alternativos el 2026-12-24: "perdieron el 3D y el brillo", "no quiero cambiar de mundo").

## Direction contract

THESIS: La home abre directo en una escena nocturna de Ica: el colibrí de Nazca trazado en luz o la Huacachina bajo la luna, al azar en cada visita. Rechaza el dark SaaS genérico, los dibujos de relleno que aparecen antes de la escena y el boceto plano.
OWN-WORLD: Noche de la pampa #070b16 con superficies escalonadas #0c1322/#111a2e y filetes de arena al 10–20%; tinta arena #ecebe2; ocre del geoglifo #d4ad62 para líneas, marcas de esquina y datos destacados; azul Google solo en la acción; puntos de color Google como códigos de categoría. Google Sans Flex para toda la voz y los títulos, Google Sans Code para los datos medidos (el usuario eligió este par entre cinco renderizados, 2026-12-24). Paneles con radio 10px y marcas de registro ocre en las esquinas; botones con esquinas cortadas en diagonal y celda de ícono (pedido del usuario 2026-11-14).
STORY: Entiende qué es GDG Ica y que todo es gratuito; cree porque ve años, miembros, eventos y fotos reales; se une a la comunidad o se registra al próximo evento.
FIRST VIEWPORT: Desde el primer cuadro, un render de la escena elegida a sangre completa (src/assets/hero, tres formatos por lugar). La animación WebGL entra encima con el mismo encuadre y cámara fija: solo se mueven la luz, el agua y los buggies, y solo si el equipo la sostiene fluida; si no, queda el render. Arriba a la izquierda "Google Developer Group Ica" en Google Sans Flex 500, tinta arena, sin dorado ni resplandor; debajo "Una comunidad abierta y gratuita para aprender tecnología." Abajo a la izquierda la acción; al pie, las cifras.
FORM: Una escena por visita, sin vuelo por scroll ni selector (el usuario los retiró el 2026-12-25: "las animaciones no se ven fluidas", "mostrar al azar o bien el colibrí o bien la huacachina"). El dorado queda en líneas, marcas, íconos y el geoglifo, nunca en letras. seed: none (dirección fijada por el usuario)
FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance

## Unresolved

- DESIGN.md del repo describe el panel admin; el tema público necesita su propia documentación sin pisar la del panel.
- La tipografía nueva ya rige en todas las páginas públicas, pero la escala de tamaños (14 valores sueltos) sigue pendiente de ordenar.
