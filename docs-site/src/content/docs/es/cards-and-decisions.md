---
title: Tarjetas y decisiones
description: Cómo tu primer oficial y tu tripulación te traen respuestas y decisiones como tarjetas, y cómo responderlas.
---

Una tarjeta es la forma en que tu primer oficial o un tripulante te trae algo.
Lleva una respuesta, un hallazgo o una decisión, con las pruebas que la respaldan.
Las tarjetas aparecen en el centro de la ventana, sobre tu primer oficial.

## La pila {#the-stack}

Cuando hay más de una tarjeta esperando, forman una pila, y ves una a la vez.
Una tarjeta nueva llega sin apartar la que estás leyendo.
Entre las tarjetas del mismo tipo, las de tareas más urgentes van primero y luego las más antiguas; cuando cambia la prioridad de una tarea, las tarjetas se reordenan sin mover la que estás leyendo.

- **Mostrar la tarjeta siguiente**: ⇧⌘] (Ctrl+Shift+] en Linux y Windows).
- **Mostrar la tarjeta anterior**: ⇧⌘[ (Ctrl+Shift+[ en Linux y Windows).

Para encontrar una tarjeta directamente, abre la búsqueda de comandos con ⌘K (Ctrl+K en Linux y Windows) y escribe unas palabras de su título, del título de su tarea, de su proyecto o de su clave de tarea; no tienen que coincidir exactamente, así que «disconnecting» encuentra una tarjeta sobre «disconnect».
Primero aparecen las tarjetas que contienen más de tus palabras y después las que contienen menos.
Selecciona la tarjeta en **Tarjetas** y pulsa Enter para traerla al frente, incluso si la apartaste o el enfoque del proyecto la oculta.
Una pregunta dentro de la tarjeta de una automatización trae esa tarjeta al frente, y una tarjeta que espera fuera de la pila dice cuándo vuelve.
Elige **Ir a una tarjeta** en la búsqueda de comandos para ver todas las tarjetas abiertas sin escribir un filtro.

Una tarea con una tarjeta que te espera aparece en Esperándote, en Tareas.
Las teclas de esta página son las estándar; [Teclado](/es/keyboard/) enumera cada tecla, para cada conjunto de teclas que puedes elegir.

## De qué proyecto es una tarjeta {#which-project-a-card-is-about}

Una tarjeta sobre una tarea empieza su línea superior con la clave de la tarea, como `WEB-12`.
Su parte de proyecto, `WEB`, es más brillante que su número, así que ves de un vistazo qué proyecto envió una tarjeta.
Señala la parte de proyecto, o llega a ella con Tab, para ver el nombre del proyecto, cuántas de sus tareas te esperan, trabajan ahora o están inactivas, y sus repositorios cuando tiene más de uno.
Señala el número para ver el resumen de la tarea.
Hacer clic en cualquiera de las dos partes, o pulsar Enter sobre ella, abre la tarea.
Una clave de tarea en las palabras de una tarjeta, en su conversación o en el panel Actividad se divide igual, y sus partes funcionan igual.
Una tarjeta que escribe tu primer oficial no nombra ninguna tarea en su línea superior. En su lugar nombra los proyectos de las tareas sobre las que actúa o que menciona, como `APP · WEB · first mate`, y una cuenta como `+1` para los proyectos después de los dos primeros.
Señala un proyecto, o llega a él con Tab, para ver su resumen; hacer clic en él abre la tarea de ese proyecto.

## La lista {#the-list}

Para ver todas las tarjetas en espera a la vez, pulsa **Lista** en el selector de vistas a la izquierda de los números de tarjeta, o ⇧⌘U (Ctrl+Shift+U en Linux y Windows).
También puedes pedirle a tu primer oficial que cambie entre la lista y la pila.
El selector tiene tres partes, **Lista**, **Pila** y **Conversación**, y resalta la vista que ves; ⌥⌘← y ⌥⌘→ muestran la vista de su izquierda o de su derecha.
En reposo solo muestra la vista en la que estás; las otras dos aparecen cuando el puntero o el teclado llegan a él.
Cada tarjeta se convierte en una fila, en el mismo orden que la pila, con su tipo, la clave de su tarea, su título y cuándo llegó; un punto azul marca una tarjeta que no has leído y un punto naranja marca una en la que su tripulante está trabajando ahora (sustituye al punto azul mientras el título sigue brillante y en negrita).
Pulsa una fila, o ve a ella con ↑ y ↓ y pulsa Enter, para abrir su tarjeta.
Cuando respondes o apartas la tarjeta, vuelve la lista con la siguiente tarjeta seleccionada; Esc o **Lista** en el selector vuelve sin responder.
Bajo el puntero, una fila ofrece **Apartar**, y una nota ofrece además su propia marca, para resolverla sin abrirla.
El signo menos en la esquina superior derecha de la barra de título de la lista aparta todas las tarjetas a la vez, como hace ⌥⇧⌘M (Ctrl+Alt+Shift+M en Linux y Windows), para despejar el centro de la ventana.
Las tarjetas que apartas quedan plegadas al pie de la lista.
Pulsa **Pila** para volver a ver una tarjeta cada vez; la app recuerda tu elección.

## Lado a lado en una ventana ancha {#side-by-side-on-a-wide-window}

En una ventana ancha, la lista, la tarjeta y la conversación se muestran lado a lado como columnas, allí donde el centro de la ventana quedaría vacío junto a una tarjeta.
Con espacio para dos, la lista está junto a la tarjeta, y al abrir la conversación esta aparece en el lugar de la lista; con espacio para tres, aparecen las tres.
Solo una columna a la vez recibe ↑, ↓ y Enter, y su parte del selector aparece subrayada: ⌥⌘← y ⌥⌘→ pasan de una columna a otra, y ⇧⌘U (Ctrl+Shift+U en Linux y Windows) pasa entre la lista y la tarjeta.
En la lista, ↑ y ↓ muestran cada tarjeta a su lado a medida que avanzas, y Enter pasa a la tarjeta.
Esc vuelve a la columna de la que viniste; con dos columnas, Esc en la conversación la cierra y trae de vuelta la lista.
Una tarjeta maximizada sigue cubriendo las columnas, y Esc las trae de vuelta.
Para ver una sola vista a la vez, desactiva **Mostrar las vistas lado a lado en ventanas anchas** en Configuración, Apariencia.

## Notas y decisiones {#notes-and-decisions}

<img class="picture-dark" src="/pictures/window-dark.webp" alt="Una tarjeta de decisión en el centro de la ventana, encima del cuadro de mensaje: una pregunta con dos opciones, el campo de respuesta y los botones Decline, Save and defer y Approve and build." width="1280" height="720" />
<img class="picture-light" src="/pictures/window-light.webp" alt="Una tarjeta de decisión en el centro de la ventana, encima del cuadro de mensaje: una pregunta con dos opciones, el campo de respuesta y los botones Decline, Save and defer y Approve and build." width="1280" height="720" />

Una tarjeta es de uno de dos tipos, marcado en su parte superior:

- Una **Nota** te dice algo y no pregunta nada.
  Su único botón es **Entendido**, o **Hecho** cuando leerla cierra la tarea que responde.
- Una **Decisión** te pide que elijas.
  Ofrece dos o tres opciones, y la que recomienda su autor es el botón principal.

La mayoría de las decisiones también tienen un discreto botón **Rechazar**, para terminar la tarjeta sin elegir ninguna de sus opciones; escribe en el campo de abajo si quieres explicar por qué.

## Responder una decisión {#answering-a-decision}

Presiona un botón para elegir.
⌘1 (Ctrl+1 en Linux y Windows) presiona el botón principal, y de ⌘2 a ⌘4 los demás.

Algunas tarjetas hacen más de una pregunta en su cuerpo, junto a la parte a la que se refiere cada pregunta.
Elige una respuesta para cada una y luego presiona un botón para enviarlas todas juntas.
Hacer clic dentro de la tarjeta nunca envía nada por sí solo.
Para enviar tus respuestas sin elegir, presiona ⌘Enter (Ctrl+Enter en Linux y Windows) en una pregunta: van como respuesta, con lo que hayas escrito en el campo de respuesta, y la tarjeta se queda.

- Una pregunta muestra sus opciones a la vista, y cada una dice qué consigues al elegirla y a qué renuncias.
  Una lista larga de nombres parecidos, como tus proyectos, aparece como una lista desplegable.
- No se elige nada por ti.
  La opción que recomienda su autor lleva la etiqueta **Recomendada**.
- Una pregunta que puedes omitir marca esa opción como **Predeterminada**.
  Si no tocas la pregunta, tu respuesta es la predeterminada.
- Un contador junto a los botones dice cuántas preguntas todavía necesitan respuesta.
  Cuando los botones no caben en una fila, el contador y **Rechazar** se colocan junto al campo de respuesta.
- Cada pregunta con opciones termina con **Otra cosa**.
  Elígela y escribe tu propia respuesta en el campo que se abre.

## Redacción antigua y nueva {#old-and-new-wording}

Cuando una tarjeta te pide confirmar una nueva redacción para algo que ya está en vigor, como una directriz, la indicación de una automatización, un manual o el archivo de instrucciones de un proyecto, muestra la redacción actual junto a la redacción propuesta.
Las palabras que la nueva redacción quita aparecen tachadas, y las que añade aparecen resaltadas.
En una tarjeta estrecha, la redacción propuesta queda debajo de la actual.
Una redacción muy larga, o que casi no comparte nada con la actual, se muestra entera y sin marcas.

## El campo de respuesta y el hilo {#the-reply-field-and-the-thread}

Cada tarjeta tiene, debajo de su cuerpo, un campo que dice «¿algo que agregar?», salvo la de bienvenida.
Una respuesta bajo una tarjeta que aparece mientras tu primer oficial está detenido espera a que vuelva, y la tarjeta sigue ahí hasta que tu primer oficial responde en ella.

- Escribe en él y presiona **Conversar** para enviar una respuesta sin elegir.
- Escribe en él y presiona una opción para enviar tus palabras con esa opción.

Una respuesta le llega a quien escribió la tarjeta.
En una tarjeta que muestra el propio Infinitary, la respuesta le llega al tripulante que la pidió, o si no, a tu primer oficial.
La primera respuesta abre un hilo junto a la tarjeta, y el autor responde ahí.
El campo y los botones de la tarjeta pasan al pie del hilo, con **Conversar** todavía al final, después de la opción principal.
Cuando el autor cambia la tarjeta como respuesta, la tarjeta se revisa en su lugar, y el hilo lo dice.
Para volver a plegar el hilo en la tarjeta, presiona ⌘\ (Ctrl+\ en Linux y Windows).

La tarjeta se queda en su lugar mientras su autor trabaja en tu respuesta.
Un tripulante vuelve a dibujar su tarjeta una vez, cuando ha terminado.

Antes de que nadie responda bajo la tarjeta de un tripulante, sobre su campo aparece una línea **trabajando** mientras ese tripulante trabaja, con lo que está haciendo ahora.
Pulsa esa línea para ver las notas del tripulante.

Cuando tus palabras en el hilo deciden lo que pregunta una tarjeta de decisión, su autor puede marcar su respuesta como la que la resuelve.
Las opciones de la tarjeta desaparecen, y la tarjeta sigue delante de ti marcada «Resuelta por tu respuesta», con lo decidido y un solo **Cerrar**.
Tus palabras quedan como la respuesta de la tarjeta, así que no se vuelve a hacer la misma pregunta.

Cuando tus palabras en el hilo piden volver a ver una tarjeta más tarde, por ejemplo dentro de dos horas, mañana por la mañana o cuando termine otro trabajo, su autor puede posponerla hasta entonces.
La tarjeta sale de Esperándote, y la misma tarjeta vuelve sola en ese momento con sus opciones.
Lo que elegiste y lo que escribiste vuelven con ella.
Si ya la habías visto, sigue delante de ti marcada «Pospuesta por tu respuesta hasta las 16:30», o lo que la haga volver, con un solo **Cerrar**.

## Señalar una parte de una tarjeta {#pointing-at-part-of-a-card}

Para decir de qué parte de una tarjeta hablan tus palabras, señálala.

1. Presiona **Señalar**, el puntero arriba a la derecha de la tarjeta, antes del menú **⋯** de la tarjeta, o ⇧⌘A (Ctrl+Shift+A en Linux y Windows).
2. Haz clic en una parte de la tarjeta, o ve hasta ella con las teclas de flecha y presiona Enter.
3. Escribe un comentario, o déjalo vacío, y presiona **Poner en cola**.

También puedes seleccionar palabras de la tarjeta y presionar **Anotar** debajo de ellas.
A su lado está **Copiar**, que copia las palabras seleccionadas completas, como ⌘C (Ctrl+C en Linux y Windows).
Un clic derecho sobre palabras seleccionadas en la ventana principal de Infinitary abre un menú con **Copiar**; en un campo de texto también tiene **Cortar**, **Pegar** y **Seleccionar todo**.
Una página web en la pestaña Navegador de una tarea, una imagen abierta y el grafo de conocimiento conservan su propio clic derecho.

También puedes mover un cursor por las palabras de una tarjeta y seleccionar o responder con el teclado, como en los modos normal y visual de Vim.
Con las teclas de Vim o Tmux, al pulsar una tecla de movimiento en una tarjeta (`h`, `j`, `k`, `l`, `w`, `b`, `e`, `0`, `$`, `G`, ←, →, Inicio o Fin) aparece el cursor donde hiciste clic o en las primeras palabras visibles, mientras ↑, ↓ y Espacio siguen desplazando y llevando el cursor consigo.
Con otras teclas, busca en los comandos **Mover un cursor en la tarjeta** (o **Seleccionar palabras en la tarjeta** para seleccionar directamente).
En una tarjeta de decisión, usa `{` y `}` con Vim o Tmux (o **Pregunta siguiente** y **Pregunta anterior** con otras teclas) para pasar entre preguntas y a los botones del pie al pasar la última; Espacio elige una opción, Intro elige una opción única y pasa a la siguiente pregunta, `1` a `9` eligen por número, e `i` o Intro abren un campo de texto para escribir y Escape vuelve al cursor.
Desde el cursor, pulsa Mayús con una flecha (o `v` con Vim o Tmux) para seleccionar palabras, amplía la selección con las teclas de movimiento (`o` intercambia sus extremos con Vim o Tmux) y pulsa Intro para escribir una nota, `y` para copiar o `V` (Mayús+V) con Vim o Tmux para señalar la parte entera.
Escape sale de la selección y vuelve al cursor, y un segundo Escape oculta el cursor; al poner una nota en cola, el cursor vuelve al final de esas palabras.
Una franja al pie de la ventana muestra las teclas activas de cada modo.

Cada nota espera en el hilo, marcada **Sin enviar**, con **Editar** y **Quitar**.
**Señalar** se desactiva después de cada nota, así que presiónalo otra vez para la parte siguiente.
Con dos notas en espera, **Conversar** dice **Enviar 2 notas**, y las envía juntas como una sola respuesta.
El autor de la tarjeta lee cada nota con la parte que señala, y con dónde está dicho en palabras: la opción o la línea que contiene las palabras que elegiste, la pregunta o el encabezado que tienen encima y, en la tarjeta de una automatización, la tarea en cuya fila están.
Así, una nota sobre una palabra que la tarjeta repite muchas veces llega igualmente a la única pregunta que querías.
Tu primer oficial pasa una nota solo a la tarea o el punto que nombra ese lugar; cuando el lugar puede referirse a varios, te pregunta en el hilo de la tarjeta cuál querías antes de pasar la nota.

### Señalar un lugar en una imagen {#pointing-at-a-picture}

Haz clic en una imagen de una tarjeta para verla más grande.
Ahí, presiona **Señalar** para marcar un lugar en ella.

- Con **Recuadro o punto**, arrastra un recuadro o presiona un punto.
- Con **Línea a mano alzada**, dibuja una línea.
- Desde el teclado, las teclas de flecha mueven un recuadro, Mayús con una flecha cambia su tamaño y Enter escribe la nota.

Cada marca recibe un número, y su nota espera en el hilo con una copia pequeña de la imagen.
Cuando envías, el autor recibe la imagen con todas las marcas dibujadas en ella.
Una respuesta lleva imágenes hasta 25 MB en total.

## Apartar una tarjeta {#putting-a-card-aside}

Cada tarjeta tiene un signo menos en su esquina, **Apartar**.
Oculta la tarjeta sin responderla.
Lo que elegiste y lo que escribiste se quedan con ella.
La tarjeta espera en Esperándote, en Tareas, y vuelve cuando su autor la cambia.
En una decisión, el trabajo que espera esa decisión sigue detenido hasta que respondas o pulses **Rechazar**.

- **Apartar la tarjeta**: ⇧⌘M (Ctrl+Shift+M en Linux y Windows).
- **Apartar todas las tarjetas o traerlas de vuelta**: ⌥⇧⌘M (Ctrl+Alt+Shift+M en Linux y Windows).

Con un proyecto enfocado, **Apartar todas las tarjetas o traerlas de vuelta** trae de vuelta solo las tarjetas de ese proyecto y las de tu primer oficial; elige **Todos los proyectos** para traer de vuelta todas las tarjetas apartadas.

Para traer de vuelta una tarjeta, haz clic en su tarea en Tareas.
Tu primer oficial aparta una tarjeta solo cuando se lo pides, y puede traer de vuelta una tarjeta o todas.
Puedes nombrar la tarjeta con tus propias palabras, incluso una cerrada, que vuelve solo para leer; cuando tus palabras encajan con más de una tarjeta, te pregunta a cuál te refieres.
Una tarjeta que se muestra dentro de la tarjeta de una automatización se mueve con esa tarjeta.

## Maximizar una tarjeta {#maximizing-a-card}

**Maximizar la tarjeta**, las flechas justo antes del menos en la esquina de una tarjeta, le da a la tarjeta toda la altura de la ventana para una lectura larga; **Restaurar la tarjeta** o Esc le devuelve su tamaño habitual.
El cuadro de mensaje se aparta mientras una tarjeta está maximizada.
Tus paneles laterales abiertos se quedan junto a la tarjeta mientras entre ellos aún quepa una tarjeta de tamaño Completa, y F6 sigue llegando a ellos.
En una ventana más estrecha se apartan y la tarjeta ocupa toda la ventana; pliega tus paneles para darle toda la ventana también en una ventana ancha.

## Cuando una tarjeta ya no encaja {#when-a-card-no-longer-fits}

Cada motivo por el que quieres quitar una tarjeta tiene una forma:

- **No, ninguna de estas**: pulsa **Rechazar**. La tarjeta se cierra y su autor sigue adelante sin esas opciones.
- **Resuelto en otro sitio**: escribe dónde se resolvió y pulsa **Rechazar**. La tarjeta se cierra y su autor lee ese trabajo y sigue desde ahí sin rehacerlo ni deshacerlo.
- **Ya no aplica**: escribe por qué y pulsa **Rechazar**. La tarjeta se cierra y su autor descarta la pregunta.
- **Todavía no**: pulsa **Apartar**. La tarjeta se oculta y su trabajo sigue esperándote.
- **Más tarde**: en el hilo, di cuándo quieres volver a verla. Su autor la pospone y vuelve sola entonces.
- **Hablarlo**: escribe tus palabras y pulsa **Conversar**. La tarjeta sigue abierta mientras su autor responde, la corrige o la retira.
- **Visto y listo**: pulsa **Cerrar** en una tarjeta terminada o **Entendido** en una nota. La tarjeta sale de tu pantalla y el registro no cambia.

## Buscar palabras en una tarjeta {#finding-words-in-a-card}

Presiona ⌘F (Ctrl+F en Linux y Windows), o elige **Buscar en esta tarjeta** en el menú **⋯** de la parte superior de la tarjeta, para buscar palabras en la tarjeta en pantalla.
Escribe en el campo que se abre, y las coincidencias se iluminan mientras escribes.
Las mayúsculas y los acentos no importan.
Un contador como «2 de 7» dice en qué coincidencia estás.

- **Siguiente coincidencia**: Enter o ⌘G (Ctrl+G en Linux y Windows).
- **Coincidencia anterior**: Shift+Enter o ⇧⌘G (Ctrl+Shift+G en Linux y Windows).
- **Cerrar la búsqueda**: Escape.

Con las teclas de Vim o Tmux, / abre la búsqueda en la tarjeta en pantalla, Enter sale del campo hacia la tarjeta con las coincidencias aún resaltadas, y N y Shift+N van a la coincidencia siguiente y a la anterior.

Busca en toda la tarjeta: su título, su cuerpo, sus secciones plegadas y su hilo.
Una sección plegada se abre cuando la coincidencia está dentro.
Funciona igual en una tarjeta anterior, en [toda la conversación](/es/the-first-mate/#the-whole-conversation) y en la tarjeta de una tarea, salvo en su pestaña Navegador.

## Enlaces en una tarjeta {#links-in-a-card}

Una dirección web en una tarjeta se abre en tu navegador predeterminado cuando haces clic en ella, haces clic en ella con el botón central, la tocas o pulsas Intro sobre ella.
Eso incluye una dirección que un tripulante escribió como texto normal, como un paso que dice que abras una página de inicio de sesión, en tu computadora y en tu iPhone o iPad.
Se aplica a las direcciones que empiezan por https:// y a las direcciones http:// de tu propia computadora.
También se aplica a una dirección http:// de un sitio de tu lista de [Sitios privados](/es/the-crews-browser/#private-sites), como una vista previa que otra de tus computadoras muestra en `http://macbook:8300/` una vez que `macbook` está en la lista.
Una dirección escrita con números, como `http://192.168.1.20:8300/`, se queda como texto.
Una dirección larga se ajusta dentro de la tarjeta.
Una dirección que la app no puede abrir se queda como texto, en la tarjeta y en su hilo, para que nunca parezca un enlace que no hace nada.
Una dirección en el hilo de una tarjeta, en tus respuestas y en las de la tripulación, se abre de la misma manera.

## Copiar texto de una tarjeta {#copying-text-from-a-card}

Cuando una tarjeta contiene texto para que lo saques de la app tal como está escrito, como un correo redactado, una respuesta para pegar o un comando, ese texto va en su propio recuadro con **Copiar** en la esquina superior derecha.
Haz clic o toca **Copiar**, o llega a él con Tab y pulsa Intro, y todo el recuadro pasa a tu portapapeles como texto sin formato, con cada línea, línea en blanco y sangría.
El botón muestra **Copiado** un momento.
No se envía nada: pegas el texto donde lo quieras.
**Copiar** funciona igual en tu computadora, en una ventana de otra computadora, en tu iPhone, iPad y teléfono Android, y en una tarjeta pasada.

## Una tarjeta que usa tu cámara o tu micrófono {#a-card-that-uses-your-camera-or-microphone}

Algunas tarjetas usan tu cámara o tu micrófono, como un pequeño juego que sigue tus movimientos o un juguete sonoro que te oye.
La tarjeta pide permiso primero: una fila encima de ella dice qué quiere, con **Permitir** y **Ahora no**.
No se activa nada hasta que eliges **Permitir**, y después de **Ahora no** la tarjeta no puede volver a pedirlo hasta que la abras de nuevo.
Mientras está en uso, la fila muestra qué está activado y desde hace cuánto, con **Detener** y, si tienes más de uno, una lista para elegir la cámara o el micrófono.
Cuando la fila no está a la vista, lo muestra la barra superior, con un botón que lo detiene.

Se desactiva cuando eliges **Detener**, cuando cierras la tarjeta, la apartas o pasas a otra, cuando abres Configuración, cuando la ventana se oculta y cuando tu computadora se bloquea o entra en reposo.
Nunca se vuelve a activar por sí solo: la próxima vez, la tarjeta vuelve a pedirlo.
Una llamada con tu primer oficial, o el dictado, le quita el micrófono a la tarjeta, y después la fila ofrece activarlo de nuevo.

Infinitary no guarda imágenes ni sonido de una tarjeta.
Una vez que lo permites, la tarjeta solo envía algo cuando presionas algo en ella.

En una Mac, macOS también pregunta una vez si Infinitary puede usar la cámara, la primera vez que eliges **Permitir** para una tarjeta que la necesita.
La misma pregunta puede aparecer cuando permites la cámara a un sitio web en el [navegador de la tripulación](/es/the-crews-browser/).
Ese sí vale para todos los programas que inicia Infinitary, así que Infinitary detiene el programa de un tripulante que abre la cámara o el micrófono y lo nombra en la Actividad de la tarea.
Actúa justo después de que el programa los abre, no antes, y solo en una cuenta de administrador.

Una tarjeta en tu teléfono, una tarjeta en un navegador, una tarjeta anterior y una tarjeta compartida como enlace no pueden usar ninguno de los dos.

## Compartir una tarjeta {#sharing-a-card}

Elige **Compartir…** en el menú **⋯** de la tarjeta, o presiona ⇧⌘S (Ctrl+Shift+S en Linux y Windows), para enviar la tarjeta como una página web que cualquiera con el enlace puede leer, en la que puede votar y dejar notas.
Una tarjeta compartida muestra cuántos votos y notas llegaron, justo antes de su menú **⋯**.
Consulta [Compartir una tarjeta como enlace](/es/share-a-card/).

## Tarjetas de fusión {#merge-cards}

Cuando un cambio está listo, su tripulante trae una tarjeta de fusión.
Cuenta la historia del cambio: por qué, qué cambió y qué se comprobó.

**Imágenes de Antes y Después.**
Cada pantalla que toca el cambio se muestra como una sola imagen dividida por una línea, Antes a la izquierda y Después a la derecha.
Mueve el puntero sobre ella, o arrástrala de lado con un dedo, y la línea lo sigue; con el teclado, las flechas la mueven.
**Lado a lado**, sobre una imagen, muestra el Antes y el Después de esa pantalla uno junto al otro.
Una pantalla nueva solo muestra Después.
Haz clic en una imagen para verla más grande y para [señalar un lugar en ella](#pointing-at-a-picture).
En la vista grande, las teclas de flecha o las flechas a sus lados recorren todas las imágenes de la tarjeta, así que el Antes y el Después de una pantalla están a una tecla de distancia.
Una grabación de demo tiene un botón de reproducir.

**El dibujo del riesgo.**
En la esquina superior derecha de la tarjeta, un pequeño dibujo evalúa el cambio en siete aspectos: Alcance del cambio, Comportamiento, Deshacer, Evidencia, Sensibilidad, Novedad y Dependencias.
Cada uno es bajo, medio o alto, y la forma crece hacia los más altos.
Deja el puntero sobre un punto para leer el motivo del tripulante.
No hay una puntuación global.
Tus directrices permanentes pueden nombrar estas calificaciones para fijar el [Cuidado](/es/tasks-and-crewmates/#rigor) de una tarea o [quién fusiona](/es/projects/).

**Archivos para guardar.**
Un cambio puede traerte archivos para conservar, como un documento que edita o una imagen hecha a partir de él.
Cada uno tiene una fila con **Guardar**, y nada llega a tu computadora hasta que lo pulsas.
Cuando las palabras de la tarjeta necesitan el espacio, dos o más archivos se pliegan en una sola fila que los nombra, con **Mostrar todo** y **Guardar todo**.
Un PDF, una grabación, una imagen o un sonido tiene además **Ver**, que lo abre en el visor propio de la app sobre la ventana: pasa páginas o haz zoom en un PDF con las flechas y + o -, reproduce una grabación con Espacio, guárdalo desde ahí y pulsa Esc para cerrar.
Un archivo del cambio sale de la versión que se ofrece, y la fila indica cuándo un archivo se hizo a partir de una versión anterior.

**La solicitud de incorporación de cambios de otra persona.**
Una tarjeta de fusión sobre una solicitud de incorporación de cambios que abrió otra persona dice de quién es en su línea superior, como **Solicitud de incorporación de cambios de @octo-crew**.
Todo lo demás se ve como en las tuyas.
Si su autor la presentó con la revisión cuidadosa de Infinitary, la línea Revisión muestra su registro, que la app lee de la descripción de la solicitud y no puede confirmar; la revisión de tu propia tripulación siempre va primero.
Si su propio Infinitary escribió la descripción de la solicitud, también está en la tarjeta, plegada debajo de la de tu tripulación, con el título **La descripción de @octo-crew**.
Las palabras son suyas y la app no las ha comprobado; los puntos de riesgo y la revisión de la tarjeta siguen siendo los de tu tripulación.
Si su registro ya cubre la versión ofrecida, **Revisar con cuidado** pregunta otra vez antes de empezar otra revisión.

**Los botones.**
**Fusionar la solicitud de incorporación de cambios** la fusiona, **Revisar con cuidado** pide primero una revisión independiente, y **Descartar** pide confirmación antes de terminar la tarea sin fusionar los cambios.
Tu trabajo queda guardado.
**Revisar con cuidado** también aparece en un proyecto que fusiona por su cuenta cuando el tripulante, siguiendo una de tus directrices, te deja esta fusión a ti.
Cuando el servidor del proyecto todavía necesita la revisión de una persona, el botón dice **Fusionar cuando se apruebe**: tu clic se guarda, la tarea espera a los revisores que nombra, y el cambio se fusiona en cuanto lo aprueban. Si GitHub permite a tu sesión fusionar sin la revisión, el botón sigue diciendo **Fusionar la solicitud de incorporación de cambios**, la línea **Aprobación** dice que tu sesión puede fusionar sin ella, y tu clic fusiona en el acto.
Cuando las fusiones de un proyecto necesitan revisión, su solicitud de incorporación de cambios se abre como un borrador, y el botón dice **Enviar a revisión**: tu clic la marca como lista para las personas que nombra la tarjeta, o la tarjeta dice quién puede aprobarla cuando el servicio no pide revisión a nadie, y el cambio se fusiona cuando se aprueba.
Consulta [Tu primera tarea](/es/your-first-task/) para saber qué hace cada botón mientras las comprobaciones están en curso o después de que fallan.

Si la solicitud de incorporación de cambios de la tarea ya existe como borrador, **Enviar solo para revisión** la marca como lista sin aprobar la fusión, incluso si las comprobaciones omiten los borradores.
Aunque se envíen más cambios, la solicitud espera a que hagas clic para fusionar su versión actual.
Nombrar a alguien en una respuesta le pide una revisión; no marca el borrador como listo.

## Criticar un plan {#critique-a-plan}

Una tarjeta de plan lista para aprobar tiene un botón **Criticar** a la izquierda de su botón principal.
Púlsalo para que un revisor independiente lea el plan antes de aprobarlo: lee la tarjeta, tus palabras y el informe del planificador, nunca su conversación, y mira si la dirección y la forma del plan son correctas.
No se aprueba ni se cierra nada.
La tarjeta sale de tu pila al instante y sube la siguiente; su hilo y el feed dicen que la crítica empezó, y la fila del planificador dice qué modelo está leyendo el plan.
La tarjeta vuelve cuando la crítica llega y el planificador la ha respondido, o al instante si la crítica no pudo hacerse; aun así puedes abrirla antes desde la fila o el registro de su tarea, desde la búsqueda de comandos, desde un teléfono, en una llamada o pidiéndoselo al primer oficial, y aprobarla.
Una línea de crítica al final de la tarjeta, justo encima de sus botones, dice cómo va la crítica: cuenta sus hallazgos según su gravedad, y el planificador revisa la misma tarjeta: cambia el plan donde está de acuerdo, te pregunta donde solo tu elección lo decide y pliega los hallazgos en la tarjeta.
Después de que el plan cambie, el botón dice **Criticar de nuevo**.
Decidir automáticamente y deslizar nunca lo pulsan.

**Criticar**, **Aconsejar** y **Revisar con cuidado** tienen cada uno una pequeña flecha junto a sus palabras que elige el modelo que hace la revisión.
**Auto**, el valor por defecto, deja que la app elija como antes; un nivel o un modelo que elijas aparece en el botón, como **Criticar con Grok 5 Heavy**, y no inicia nada hasta que pulses el botón.
Elige **Auto** otra vez, o pulsa Suprimir sobre la flecha, para borrarlo.

## Pedir consejo sobre los hallazgos de una revisión {#get-advice-on-a-reviews-findings}

Cuando una revisión independiente necesita tu elección, su tarjeta **Hallazgo de la revisión** tiene un botón **Aconsejar** a la izquierda de su botón principal.
Púlsalo para que otro modelo sopese los hallazgos antes de que respondas: lee el cambio, la tarjeta, tus palabras y los informes, nunca la conversación del revisor ni la de quien construyó el cambio, y dice para cada pregunta si el hallazgo es correcto, qué opción elegiría y si falta una mejor.
No se responde ni se cierra nada.
La tarjeta sale de tu pila y vuelve cuando el revisor ha respondido al consejo, o al instante si el consejo no pudo hacerse; puedes abrirla antes de las mismas formas que un plan que está fuera por su crítica.
El revisor revisa la misma tarjeta: mueve su recomendación, añade una opción o retira un hallazgo donde está de acuerdo, dice por qué donde no lo está y pliega el consejo en la tarjeta.
Si la revisión ya se cerró, la tarjeta muestra el consejo tal como se dio.
Después de que la tarjeta cambie, el botón dice **Aconsejar de nuevo**.
Decidir automáticamente y deslizar nunca lo pulsan.

## Cosas que solo tú puedes hacer {#things-only-you-can-do}

A veces un cambio necesita, después de fusionarse, algo que solo tú puedes hacer, como actualizar una app en otra computadora.
La tarjeta de fusión lo enumera entonces después de describir el cambio, bajo «Después de fusionar, necesitas…», con lo que pasa si esperas.
Un plan también puede necesitar un paso así, como una compra o una solicitud a tu nombre.
Su tarjeta lo enumera bajo «Pasos que solo tú puedes hacer», y cuando apruebas el plan, las partes que necesitan el paso lo esperan.
Un plan dividido en partes muestra «Cuándo empieza cada parte y cada paso» como un gráfico después de su propio texto y sus preguntas, con esos pasos justo después; cualquier otro plan enumera sus pasos después de su propio texto y sus preguntas, cada uno diciendo cuándo te pregunta, con el comando de un paso bajo «El comando que ejecuta».
En el gráfico, cada parte y cada paso es una barra donde empieza, como cuando apruebas el plan o cuando se fusiona una parte anterior, con una línea discontinua desde cada cosa que espera.
Todas las barras miden lo mismo: la app sabe en qué orden empiezan las partes, no cuánto tarda cada una.
Una leyenda bajo el gráfico nombra cada marca que dibuja, y una parte que entrega un cambio tiene su casilla de revisión cuidadosa en su fila; una parte que solo encuentra una respuesta dice que no cambia nada y no tiene casilla.
Cuando cada parte y cada paso empiezan en cuanto apruebas el plan, la tarjeta los enumera sin el gráfico, cada uno con su inicio, su condición y su casilla de revisión cuidadosa.
La tarjeta de un paso llega solo cuando la tripulación termina el trabajo que el paso necesita.
Cada paso que espera el trabajo de la tripulación dice cuándo se puede hacer: en cuanto ese trabajo se fusiona, en cuanto uno de los tags de tu proyecto lo contiene, o en cuanto llega un evento externo, como un despliegue.
La tarjeta de fusión nombra esa espera bajo el paso, y si le dices a tu primer oficial cuál quieres, como la primera versión estable, sigue tu palabra.
Un paso también puede esperar a una versión publicada: su tarjeta vuelve en cuanto uno de los tags de tu proyecto contiene ese trabajo, y nombra el tag.
Un plan puede indicarlo en su tarjeta, para un paso o para una parte que solo debe empezar cuando una versión publicada contenga el trabajo que necesita, y el diagrama nombra esa espera en su fila.

La tripulación solo te pide lo que no puede hacer por sí misma.
El trabajo que sí puede hacer, como configurar algo en un sitio web cuando inicias sesión allí, empieza como una tarea después de la fusión, y el trabajo que otra tarea ya hace se deja a esa tarea.
La tarjeta que anuncia el paso y la tarjeta del propio paso explican por qué la tripulación no puede hacerlo por ti.
Después de fusionar el cambio o aprobar el plan, cada una de estas cosas vuelve como una tarjeta propia.
Haz lo que dice y luego presiona su botón para confirmarlo.
Si no funcionó, pega lo que viste en su campo y elige **Falló**, y tu primer oficial organiza una corrección.
Un paso que se hace en un sitio web también puede ofrecer **Hacerlo en el navegador de la tripulación**: tu primer oficial inicia una tarea que hace el paso en el navegador de la tripulación, y tú allí solo inicias sesión, escribes un código, pagas o eliges.
En un paso así es el botón principal, y el botón propio del paso sigue a su lado por si ya hiciste el paso tú mismo.
**Ahora no** la deja en Esperándote, en Tareas, donde su fila dice qué trae su tarjeta de vuelta, o que nada está configurado para hacerlo; **Mostrar la tarjeta** en su tarea la vuelve a mostrar.
Cuando pospones un paso hasta que pase algo, como una versión, tu primer oficial registra esa espera, y la misma tarjeta vuelve entonces.
**Rechazar** dice que no lo harás: la tarjeta se cierra, el paso se descarta y tu primer oficial recibe tu negativa con lo que hayas escrito.

Un paso que necesita permisos de administrador, como reconstruir el sistema de un Mac, muestra su comando exacto completo, con **Copiar**.
En la ventana de Infinitary en un ordenador que nombra el paso, **Ejecutar en Terminal** abre el comando en tu propia terminal allí.
Tu terminal vuelve a mostrar el comando y solo lo ejecuta cuando pulsas Return; cerrar la ventana no ejecuta nada.
Cómo terminó vuelve al hilo de la tarjeta con el final de su salida, y un paso que se completa cuando su comando tiene éxito se completa solo.
Si el paso indica el Mac o el ordenador Linux de tu primer oficial, también puedes elegir **Ejecutar por SSH** en una ventana de otro ordenador.
Comprueba el ordenador, la cuenta y el comando, escribe la contraseña de administrador si hace falta y elige **Ejecutar comando**.
Solo sudo recibe esa contraseña, no el comando ni tu primer oficial.
La tarjeta sabe si el comando se ejecutó correctamente, pero no recibe su salida.
Necesitas una clave SSH que te permita iniciar sesión desde este ordenador y Sesión remota en el Mac o un servidor SSH en Linux.
Si el equipo de destino usa Windows, estás en el teléfono o no tienes SSH, elige **Copiar** y ejecuta el comando por tu cuenta.
Si ejecutaste el comando por tu cuenta, elige **Lo ejecuté por mi cuenta** en la tarjeta, en cualquier ventana o en tu teléfono, y el paso se completa con tu palabra.
Cuando un tripulante necesita un paso así antes de que se apruebe nada, como un informe del disco que solo un administrador puede ejecutar, la propia tarjeta del paso aparece enseguida, y la tarjeta del tripulante dice que ya está a la vista.

## Tarjetas anteriores {#past-cards}

Una tarjeta que respondiste se guarda.
Abre su tarea y elige la pestaña **Tarjetas** para volver a leerla, con lo que elegiste.
Si la tarjeta traía archivos, vuelven a aparecer debajo con **Guardar** (o **Abrir** una vez guardados) y **Guardar todo** cuando se pliegan, desde la última versión de la tarjeta; nada se copia hasta que los presionas.
Un PDF, una grabación, una imagen o un sonido tiene ahí también **Ver**.
[Toda la conversación](/es/the-first-mate/#the-whole-conversation) también enumera las tarjetas que respondiste, en su vista **Tarjetas**.
