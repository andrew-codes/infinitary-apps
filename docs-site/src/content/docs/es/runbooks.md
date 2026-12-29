---
title: Manuales
description: La guía escrita que siguen tu primer oficial y tu tripulación para tipos de trabajo, y cómo activarla o desactivarla, leerla y crear o agregar la tuya.
---

Un manual es una guía escrita que tu primer oficial y tu tripulación siguen para un tipo de trabajo, como planear un cambio, dar una lección o nombrar confirmaciones.
Contiene palabras, ejemplos e imágenes, y no ejecuta nada en tu computadora.
Infinitary trae sus propios manuales, y puedes crear o agregar más.

<img class="picture-dark" src="/pictures/runbooks-dark.webp" alt="Configuración, sección Manuales: la lista Built in con Common workflows, Delivery judgment, Testing rules, Rigor levels, Commit and PR naming, Clean UI y Programs, cada uno con una descripción corta, un botón View y un interruptor activado." width="1264" height="642" />
<img class="picture-light" src="/pictures/runbooks-light.webp" alt="Configuración, sección Manuales: la lista Built in con Common workflows, Delivery judgment, Testing rules, Rigor levels, Commit and PR naming, Clean UI y Programs, cada uno con una descripción corta, un botón View y un interruptor activado." width="1264" height="642" />

## Dónde viven los manuales {#where-runbooks-live}

Abre **Configuración** y luego **Manuales**.
También puedes buscar **Abrir Manuales** en la búsqueda de comandos.

La sección tiene estos grupos:

- **Incluidos** enumera los manuales que vienen con Infinitary.
- **Tuyos** enumera los manuales que agregaste o hiciste con tu primer oficial.
- **De tus proyectos** enumera los manuales que tus proyectos guardan en sus propios archivos, por proyecto, cuando alguno los tiene.
- **Crea los tuyos** tiene **Tu carpeta de manuales** y ejemplos de lo que puedes pedir.

Cada fila muestra el nombre de un manual, para qué sirve y su interruptor.

## Activar o desactivar un manual {#turn-a-runbook-on-or-off}

Usa el interruptor de un manual para activarlo o desactivarlo.
También puedes pedírselo a tu primer oficial, como «desactiva Lessons».

Tu primer oficial sigue el cambio cuando termina lo que está haciendo, y también cada tripulante que empieza después.
Un tripulante que ya está trabajando conserva la guía con la que empezó.

Un manual desactivado no guía a nadie, pero se queda en la lista, para que puedas volver a activarlo.

## Los manuales incluidos {#the-built-in-runbooks}

La mayoría de los manuales incluidos empiezan activados.
Siete empiezan desactivados hasta que los activas: **Batched pull requests**, **Pull request comments**, **Heartbeat**, **Self-improvement**, **Computer cleanup**, **Advanced architecture** y **Formal verification**.
**Computer cleanup** empieza desactivado solo en una instalación nueva: si ya usabas Infinitary, conserva el ajuste que tenías.

- **Common workflows**: cómo aborda tu primer oficial la planificación, la construcción, las correcciones y la investigación.
- **Delivery judgment**: cómo juzgan los tripulantes las comprobaciones, las reparaciones y cuándo un cambio está listo para fusionarse, en el trabajo que pasa por una solicitud de incorporación de cambios.
- **Testing rules**: qué probar cuando un tripulante planea o cambia un proyecto.
- **Rigor levels**: lo que cada nivel pide de un cambio: **Rápido**, **Predeterminado** y **Cuidadoso**.
  Consulta [Cuidado](/es/tasks-and-crewmates/#rigor).
- **Commit and PR naming**: cómo se nombran las confirmaciones, las solicitudes de incorporación de cambios y las ramas de trabajo.
  La tripulación sigue primero las instrucciones del proyecto y las indicaciones permanentes aplicables. El manual aporta valores predeterminados; los patrones de manuales anteriores no rechazan nombres.
- **Interfaz limpia**: lo que mantiene limpia una pantalla, como decir cada dato una sola vez y dar a cada vista un único botón principal.
  Un tripulante lo lee cuando su trabajo cambia lo que ve la gente, y la revisión de ese cambio busca los mismos fallos y devuelve los pequeños para que se corrijan.
  Solo llega a los proyectos con archivos de los que se hacen las pantallas y a los proyectos nuevos de diez archivos o menos, así que los demás proyectos no pagan nada por él.
- **Programs**: para el trabajo que un script puede dividir, un tripulante escribe un script corto que anota cada parte como una tarea propia.
- **Casual projects**: cómo configura tu primer oficial proyectos pequeños por diversión o para uso personal.
  Consulta [Lo que puedes pedir](/es/what-you-can-ask-for/#a-small-project-for-fun).
- **Lessons**: guía y piezas de tarjeta para aprender un tema a lo largo de días.
  Consulta [Lo que puedes pedir](/es/what-you-can-ask-for/#a-subject-learned-across-days).
- **Batched pull requests**: fusiona juntos tus cambios aprobados como una solicitud de incorporación de cambios del lote, para que sus comprobaciones se ejecuten una sola vez.
  Actívalo para elegir solicitudes de incorporación de cambios por lotes para un proyecto en Configuración → **Proyectos**.
  Su panel **Lotes** puede empezar, pausar, reanudar y detener los lotes de un proyecto.
  Consulta [Proyectos](/es/projects/#how-changes-reach-your-project).
- **Pull request comments**: un tripulante responde los comentarios de su solicitud de incorporación de cambios hasta que se fusiona.
  Hace por sí mismo las correcciones claras, y te trae las dudosas como una elección.
- **Outside work items**: cuando un trabajo responde a una incidencia, un ticket o una solicitud guardada fuera de Infinitary, una tarea propia responde a ese elemento y lo cierra cuando el trabajo se publica.
  Cada respuesta o cierre espera tu clic, salvo que lo hayas permitido.
  También define qué puede proponer un tripulante que lee una incidencia y las opciones que te da su tarjeta, como **Dar la bienvenida a una solicitud de incorporación de cambios** en una idea: no se anota nada, y el tripulante pide responder, a la manera del proyecto, que una solicitud de incorporación de cambios es bienvenida.
  Consulta [Un paso que espera al trabajo](/es/tasks-and-crewmates/#a-step-that-waits-on-work).
- **Heartbeat**: cuando un trabajo empezado no avanza de verdad durante 2 horas, o tras un largo rato de calma, tu primer oficial mira qué lo frena, lo hace avanzar o te pregunta una vez.
  Vuelve a mirarlo cada vez que esa espera se duplica, y nunca menciona un trabajo que aplazaste salvo que algo haya cambiado en él.
  Trae una automatización que puedes pausar en Configuración → **Automatización**, y desactivar el manual la quita.
- **Self-improvement**: revisiones de cómo fue tu trabajo que proponen cambios en tu configuración, cada una en una tarjeta donde eliges qué pasa con cada hallazgo.
  Trae una revisión semanal de la tripulación los lunes por la mañana, y una tarjeta de planificación donde tu primer oficial ofrece a cada uno de tus proyectos de código una revisión de desarrollo, una revisión de arquitectura y un mantenimiento del backlog, cada uno en su propio día laborable.
  Una revisión solo lee y no cambia nada hasta que eliges; desactivar el manual quita sus automatizaciones.
- **Computer cleanup**: una revisión que solo lee, después de que aceptas, y una tarjeta para elegir qué restos detener.
  Consulta [Lo que puedes pedir](/es/what-you-can-ask-for/#a-look-at-a-computer-under-strain).
  Mientras está activado, Infinitary también vigila el servicio de cambios de archivos de macOS en cada Mac y muestra una tarjeta cuando usa demasiada memoria, que ofrece **Reiniciar y mantener bajo control**; mientras está desactivado, Infinitary no revisa ese servicio en absoluto.
  Al desactivarlo, una tarjeta ofrece quitar el reinicio automático de cada Mac donde está activado.
- **Moving secrets in**: cómo un tripulante pasa secretos de otra herramienta a **Secretos** sin que ningún agente vea un valor.
  Un tripulante solo lo lee durante ese traslado.
  Consulta [Secretos](/es/secrets/).
- **Migrar desde kunchenguid/firstmate**: cómo tu primer oficial y un tripulante migran proyectos, trabajo en cola, preferencias fijas y archivos de secretos desde una carpeta de `kunchenguid/firstmate` a Infinitary sin modificar esa carpeta.
  Consulta [Migrar desde kunchenguid/firstmate](/es/from-firstmate/).
- **Feedback**: escribe `/feedback` y unas palabras en cualquier cuadro de mensaje, y un tripulante redacta una incidencia para el creador de Infinitary que tú lees y publicas.
  Lleva datos sobre la app y tu sistema, nunca tus nombres, rutas ni proyectos.
- **Compartir**: pulsa **Compartir** en un panel o manual que hiciste, o pídeselo a tu primer oficial, y un tripulante lo prepara para que cualquiera pueda agregarlo.
  Una tarjeta muestra cada archivo y la ficha tal como serán públicos, y no se envía nada antes de que pulses **Compartir públicamente**.
- **Advanced architecture**: traza un mapa de las partes de un proyecto y de cómo se conectan, y muestra lo que un cambio mueve en ese mapa.
  Es un experimento.
- **Formal verification**: cuando un cambio crea o modifica una regla que debe cumplirse en todos los casos, como quién puede hacer qué o en qué orden pueden ocurrir las cosas, un tripulante comprueba esa regla contra el código real de tu proyecto, con el método más fuerte que encaje: una demostración, una comprobación de cada orden de eventos o de cada caso hasta un límite, o si no en muchos casos generados, y su tarjeta de fusión nombra la regla, cómo se comprobó y qué quedó sin comprobar.
  La tarjeta los muestra en un bloque titulado Formal verification que lista cada regla como una fila encabezada, en inglés, por cómo se comprobó, por ejemplo Property test · 2,000 cases tried, y solo escribe Proof para una demostración real; al pulsar una fila ves lo que encontró la comprobación, cada punto sin comprobar tiene su propia fila Not checked, y el pie de la tarjeta cuenta las reglas comprobadas.
  Un cambio sin una regla así solo añade una línea a su informe.
  Es un experimento.

Infinitary no te deja desactivar **Batched pull requests** mientras un proyecto usa solicitudes de incorporación de cambios por lotes, y nombra ese proyecto.

## Leer un manual {#read-a-runbook}

Presiona **Ver** junto a un manual incluido.
Abre una copia de solo lectura de la carpeta del manual en tu computadora.
Para cambiar cómo funciona un manual incluido, pide a tu primer oficial que lo haga tuyo, como se explica abajo.

## Crea los tuyos {#make-your-own}

Pídeselo a tu primer oficial, con tus propias palabras.
**Crea los tuyos** en Configuración da ejemplos, como:

- «Dale a cada tripulante una habilidad para escribir notas de versión con palabras sencillas».
- «Haz un manual que le diga al primer oficial que prefiero respuestas cortas».

Un tripulante escribe el nuevo manual en **Tu carpeta de manuales**.
Aparece en **Tuyos** y se activa enseguida, a menos que pidieras que empezara desactivado.

**Abrir carpeta** abre **Tu carpeta de manuales** en tu computadora.
Un cambio en un manual de esa carpeta llega a tu primer oficial y a tu tripulación de la misma forma que un interruptor.

Un manual tuyo puede traer automatizaciones, como «Haz un manual que revise mi semana cada lunes por la mañana».
Mientras está activado, cada una aparece en Configuración → **Automatización** como incluida con el manual, y puedes pausarla ahí.
Desactivar el manual las quita, y volver a activarlo las trae de vuelta con su historial.

Un manual sobre un tipo de archivo puede limitarse a los proyectos que lo tienen, como "Haz un manual con nuestras reglas de base de datos, solo para proyectos con archivos SQL, y que las revisiones las comprueben cuando un cambio toque uno."

Un manual también puede añadir su propia sección a las tarjetas de fusión.
Guarda en su propia carpeta un esquema de lo que da el tripulante y una plantilla para la tarjeta y otra para la pull request.
Pídele uno a tu primer oficial, por ejemplo: "Crea un manual que añada una sección Lector de pantalla a las tarjetas de fusión, con cada página leída en voz alta."
La siguiente tarjeta de fusión muestra la sección, sin actualizar Infinitary.
Un manual puede volver a dibujar de la misma forma la tabla Live validation de la tarjeta de fusión, por ejemplo: "Crea un manual que muestre Live validation como una línea por escenario."
Infinitary la rellena con su propio registro de lo que se comprobó en vivo, así que el tripulante nunca la escribe.
También puede volver a dibujar la lista de comprobaciones de Checked y el desplegable How it was checked, por ejemplo: "Crea un manual que muestre las comprobaciones como una tabla."
El tripulante sigue escribiendo las comprobaciones que hizo, e Infinitary las dibuja con las plantillas del manual.

## Hacer tuyo un manual incluido {#make-a-built-in-runbook-yours}

Pide a tu primer oficial que copie un manual incluido, como «Copia Common workflows y haz que siempre planee antes de construir».

1. Tu primer oficial copia el manual entero en **Tu carpeta de manuales**, con un nombre nuevo.
2. La copia aparece en **Tuyos** y empieza desactivada, así que todavía no cambia nada.
3. Cambia la copia tú mismo, o pide a tu primer oficial que la cambie.
4. Activa la copia.
   El manual incluido se desactiva al mismo tiempo.

El manual incluido se queda como estaba.
Para volver atrás, desactiva tu copia y activa el incluido.

## Agregar un manual que alguien compartió {#add-a-runbook-someone-shared}

Pide a tu primer oficial que agregue un manual desde una dirección web o una carpeta, como «Agrega el manual de una dirección web o carpeta que alguien compartió».

También puedes pedir uno de la lista pública de manuales que la gente comparte, como «Busca un manual para notas de standup».
Tu primer oficial te ofrece lo que encuentra, y la tarjeta nombra entonces la cuenta de GitHub del autor y la versión de la lista.
Configuración → **Comunidad** muestra la misma lista, con **Agregar** junto a cada uno.

No se agrega nada hasta que respondes su tarjeta, titulada con el nombre del manual, como «¿Agregar Release notes?».
La tarjeta nombra de dónde viene el manual, quién lo hizo, a qué llega y cualquier manual incluido que desactiva.

- **Agregar** agrega el manual y lo activa.
- **No agregar** lo rechaza y borra lo que se obtuvo.

Una tarjeta que apartas deja la oferta en espera.
Una actualización de un manual agregado vuelve a preguntarte, y [Actualizar o quitar lo que agregaste](/es/panels/#update-or-remove-what-you-added) dice cómo te enteras.

Para quitar un manual agregado, pulsa **Quitar** en su fila en **Configuración**, **Manuales**, o pide a tu primer oficial que lo quite por su nombre.
Un manual incluido que desactivó se queda desactivado hasta que lo vuelvas a activar.

Solo un manual incluido o uno tuyo trae automatizaciones, así que un manual agregado o un manual de un proyecto que las contenga muestra por qué, sin interruptor, y no guía a nadie.

Un manual de **Tuyos** que Infinitary no puede leer muestra por qué, sin interruptor, y no guía a nadie hasta que se corrija.

## Un manual de un proyecto {#a-runbook-from-a-project}

Un repositorio puede guardar manuales para su propio proyecto en su carpeta `.infinitary` (consulta [Archivos del proyecto](/es/project-files/#runbooks)).
Cada uno aparece en **De tus proyectos**, con el repositorio y la versión de los que viene, y empieza desactivado.

Al activarlo, primero te pregunta una tarjeta, como «¿Agregar Release?».
Nombra el repositorio y la versión, a qué llega y cualquier manual incluido que desactiva para ese proyecto.
**Agregar** lo activa; desde entonces guía a tu primer oficial, y solo a la tripulación de las tareas de ese proyecto.

Un cambio en él que fusionaste con su tarjeta de fusión surte efecto por sí solo.
Cualquier otro cambio aparece bajo el manual con cada archivo cambiado, **Antes** y **Después**, y **Aplicar**; la versión que agregaste sigue guiando hasta que aplicas el cambio.

## Desde otra computadora {#from-another-computer}

En una computadora que controla a tu primer oficial desde otro lugar, los interruptores cambian los manuales donde vive tu primer oficial.
**Ver** y **Abrir carpeta** muestran los archivos de esa computadora para que puedas leerlos en esta ventana sin modificarlos.
Consulta [Tus otras computadoras](/es/your-other-computers/).

## Usar el teclado {#use-the-keyboard}

Tab llega a cada botón **Ver** y a cada interruptor.
La búsqueda de comandos tiene **Abrir Manuales** y **Abrir tu carpeta de manuales**, y puedes asignar una tecla a cualquiera de los dos en Configuración → **Teclado**.
Consulta [Teclado](/es/keyboard/).
