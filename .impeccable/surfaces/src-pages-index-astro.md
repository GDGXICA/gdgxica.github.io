---
version: 1
slug: "src-pages-index-astro"
primary_target: "src/pages/index.astro"
related_targets:
  ["src/components/home", "src/components/night", "src/styles/night.css"]
---

# Home pública (gdgica.com/)

## Scope and mode

Persuade. Visitante: estudiantes y devs de Ica (muchos en el celular, con datos), asistentes que vuelven buscando el próximo evento, posibles speakers y sponsors. Acción: registrarse al próximo evento destacado y unirse a la comunidad. Prueba real: datos de gdg-ica-data (eventos, registrados/cupos, cifras), fotos propias de eventos, la credencial que ya existe en /events/{slug}/credencial. Restricciones: titular "GDG Ica" (decisión del usuario 2026-11-14); colibrí fiel a la referencia del usuario; Google blue para la acción; sin inventar cifras ni testimonios; el mundo nocturno con líneas doradas y la escena 3D se quedan (el usuario rechazó tres mundos alternativos el 2026-12-24: "perdieron el 3D y el brillo", "no quiero cambiar de mundo").

## Direction contract

THESIS: La home es un vuelo nocturno sobre Ica: el colibrí de Nazca trazado en luz sobre la pampa y, al bajar, la Huacachina bajo la luna. Rechaza el dark SaaS genérico (blobs, vidrio, titular centrado sobre tarjetas iguales), el scrapbook de papel de la primera versión y el boceto plano de texto a la izquierda e ilustración a la derecha.
OWN-WORLD: Noche de la pampa #070b16 con superficies escalonadas #0c1322/#111a2e y filetes de arena al 10–20%; tinta arena #ecebe2; ocre del geoglifo #d4ad62 para líneas, marcas de esquina y datos destacados; azul Google solo en la acción; puntos de color Google como códigos de categoría. Google Sans Flex para toda la voz y los títulos, Google Sans Code para los datos medidos (el usuario eligió este par entre cinco renderizados, 2026-12-24). Paneles con radio 10px y marcas de registro ocre en las esquinas; botones con esquinas cortadas en diagonal y celda de ícono (pedido del usuario 2026-11-14).
STORY: Entiende qué es GDG Ica y que todo es gratuito; cree porque ve años, miembros, eventos y fotos reales; se une a la comunidad o se registra al próximo evento.
FIRST VIEWPORT: Escena WebGL a sangre completa que abre en el colibrí, única fuente de luz del cuadro: ocupa cerca del 60 % del ancho, se traza solo en ocre al cargar y derrama luz cálida sobre el suelo de la pampa (cámara a ~20°, el ángulo que el usuario elogió). Arriba a la izquierda "GDG Ica" en Google Sans Flex 700 hasta 8rem, ocre con resplandor, visible desde el primer cuadro; debajo la línea de cota "Google Developer Group · Ica, Perú" y la frase "Una comunidad abierta y gratuita para aprender tecnología." Abajo a la izquierda la acción: panel de lectura del próximo evento con "Regístrate gratis" cuando hay uno, o "Únete a la comunidad" y "Ver eventos pasados" cuando no. Barra de instrumentos al pie con años, miembros, eventos y speakers. Sin WebGL o con movimiento reducido queda el colibrí dibujado en una sola pantalla.
FORM: Vuelo continuo guiado por el scroll (elegido por el usuario el 2026-12-24 entre vuelo continuo, dos planos con corte y pulir sin cambiar la estructura). Interacción firma: la escena queda fija unas 2,4 pantallas mientras la cámara se eleva sobre el colibrí, cruza las dunas y desciende a la Huacachina con la luna sobre las crestas y las luces del pueblo en la laguna; ahí aparece el segundo mensaje con su acción. seed: none (dirección fijada por el usuario; las tiradas 1f7d154047fcdea2 y 694ea11eefb53410 quedaron sin elegir)
FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance

## Unresolved

- DESIGN.md del repo describe el panel admin; el tema público necesita su propia documentación sin pisar la del panel.
- La tipografía nueva ya rige en todas las páginas públicas, pero la escala de tamaños (14 valores sueltos) sigue pendiente de ordenar.
