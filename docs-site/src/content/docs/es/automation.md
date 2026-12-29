---
title: Automatización
description: Dale a tu primer oficial una indicación que se ejecuta según un horario o cuando pasa algo, y pausa, cambia o vuelve a leer cualquiera de ellas en Configuración.
---

Una automatización es una indicación que tu primer oficial recibe según un horario.
Tú escribes qué decirle a tu primer oficial, y eliges cuándo.
Cuando llega el momento, tu primer oficial recibe la indicación y actúa como si acabaras de enviarla.

Puedes crear una en Configuración, o decirle a tu primer oficial qué ejecutar y cuándo.

## Dónde viven las automatizaciones {#where-automations-live}

Abre **Configuración** y luego **Automatización**.
También puedes buscar **Abrir Automatización** en la búsqueda de comandos.

La lista de la izquierda muestra cada automatización con su estado:

- **En ejecución** se ejecuta en su próxima hora.
- **Borrador** está guardada pero nunca se ejecuta hasta que la activas.
- **En pausa** conserva sus ajustes pero no se ejecuta.
- **Hecha** es una automatización de una sola vez que ya se ejecutó y espera a que tu primer oficial la atienda.

Elige una automatización para leerla o cambiarla.
**Buscar automatizaciones** encuentra una por su nombre, su indicación o cuándo se ejecuta.

## Crear una automatización {#make-an-automation}

1. Abre **Configuración**, luego **Automatización**, y elige **Nueva automatización**.
2. Dale un **Nombre**, como «Revisión semanal».
3. En **Cuándo**, elige con qué frecuencia se ejecuta.
4. En **Proyecto**, elige el proyecto del que trata, o deja **Sin proyecto**.
5. En **Dile a tu primer oficial**, escribe la indicación.
6. Elige **Guardar borrador** para guardarla para más adelante, o **Activar…** para revisarla y activarla.

**Vista previa** muestra las próximas tres veces que se ejecutará, y la indicación tal como la recibirá tu primer oficial. En una automatización con **Su respuesta cambia**, **Leer una vez** en **Vista previa** hace su lectura una vez y muestra las primeras 10 líneas de la respuesta y cuántas hay; no guarda nada.
No se envía nada.

## Cuándo se ejecuta {#when-it-runs}

- **Se repite** se ejecuta cada cierto número de minutos, como mucho cada 15 minutos.
- **Todos los días** se ejecuta a una hora del día.
- **Los días elegidos** se ejecuta los días de la semana que elijas, a una hora del día.
- **Añadir una hora** da a **Todos los días** o **Los días elegidos** otra hora del día, al menos 15 minutos separada de las demás, para que una sola automatización y sus notas cubran varias ejecuciones al día.
- **Una vez** se ejecuta en una fecha y hora.
- **Cuando pasa algo** se ejecuta cada vez que pasa algo nuevo, como **Una tarea se cierra**, **El trabajo llega a un tag**, o un evento de algo que conectaste en Configuración.

**El trabajo llega a un tag** ocurre cuando uno de los tags de tu proyecto contiene todo el trabajo fusionado de las tareas que nombras, y dice qué tag es. Puedes dar un patrón de nombre de tag, como `^v[0-9]`, para que solo cuenten los tags cuyo nombre coincide. Infinitary mira cada 5 minutos, y un tag creado mientras la app estaba cerrada cuenta en la siguiente revisión.

**Su respuesta cambia** vigila una lectura de algo que conectaste, como una ruta de GitHub, una herramienta de un servidor MCP o una lectura de Google, y se ejecuta solo cuando su respuesta difiere de la última vez que miró. Cada ejecución lista las líneas añadidas y cuántas desaparecieron. **Avisar cuando** elige cualquier cambio o solo líneas nuevas, y **Tras una ejecución** espera 15 minutos antes de volver a mirar o avisa de cada cambio. Infinitary mira cada minuto en GitHub y GitLab y cada 5 minutos en Bitbucket y Google, y espera lo que el servicio pida. Una lectura que te pregunta antes solo se hace cuando activas la automatización.

En **Cuándo**, Infinitary dice cuánto cuesta una automatización.
Cada ejecución de **Se repite**, **Todos los días**, **Los días elegidos** o **Una vez** es un turno de tu primer oficial, aunque nada haya cambiado: cada 15 minutos son unos 96 turnos al día.
Una automatización con **Su respuesta cambia** revisa sin gastar tu cuota, y solo un cambio es un turno, como máximo 4 por hora con **Esperar 15 minutos**.
Para enterarte de algo antes que cada 15 minutos, vigila su respuesta en lugar de repetir una revisión.

Una automatización diaria o semanal conserva la **Zona horaria** que elijas, así que se ejecuta a la misma hora dondequiera que esté tu computadora.

Cada botón de **Insertar** bajo la indicación pone un dato en ella, como la hora para la que estaba prevista.
Cada dato se completa cuando se envía la indicación.

## Activarla {#turn-it-on}

Una automatización nueva creada en Configuración empieza como borrador.
Un borrador nunca se ejecuta.

Cuando eliges **Activar…**, la página muestra lo que pasará antes de que se ejecute nada:

- cuándo se ejecuta y en qué zona horaria,
- el proyecto y la indicación exactamente como los recibe tu primer oficial,
- las próximas veces que se ejecuta,
- cuánto cuesta en turnos de tu primer oficial,
- lo que envía: la indicación y sus datos de programación van a tu suscripción de IA y se quedan en la conversación de tu primer oficial, y nada más obtiene acceso nuevo,
- qué pasa con una hora perdida.

Elige **Activar** para iniciarla, o **Atrás** para volver sin cambiar nada.

Tu primer oficial también puede crear automatizaciones.
Una automatización que se repite y que tu primer oficial crea por su cuenta espera como borrador hasta que la activas.

## Pausar, cambiar o eliminar {#pause-change-or-delete}

- **Pausar** detiene una automatización en ejecución.
  Una indicación que todavía no había entregado se retira.
- **Reanudar** la vuelve a iniciar desde su próxima hora.
  No recupera el tiempo que estuvo en pausa.
- **Pausar todas** pausa todas las automatizaciones en ejecución a la vez.
  No toca los borradores.
  También puedes buscar **Pausar todas las automatizaciones** en la búsqueda de comandos.
- **Eliminar**, y luego **Eliminar para siempre**, la quita con su historial.
  Las tareas y tarjetas a las que dio lugar se quedan.

Una automatización que trae un manual, como la de Latido, se puede pausar y reanudar, pero no cambiar ni eliminar.
Desaparece cuando desactivas su manual en **Configuración** y luego **Manuales**.

## Automatizaciones desde los archivos de un proyecto {#automations-from-a-projects-files}

Un proyecto puede guardar automatizaciones junto a su código, en una carpeta `.infinitary` en la raíz de su repositorio.
Cada automatización son dos archivos en `.infinitary/rules`: un archivo `.json` con su nombre y cuándo se ejecuta, y un archivo `.md` con su indicación.
Infinitary los lee de la rama predeterminada del proyecto y los muestra aquí como borradores, que solo se ejecutan cuando los activas.
Para cambiar una, cambia sus archivos: un cambio que no fusionó Infinitary espera a **Aplicar** en la página de la automatización.
Consulta [Archivos del proyecto](/es/project-files/#automations) para ver un ejemplo, cada horario y sus límites.

## Cuando Infinitary está cerrado {#when-infinitary-is-closed}

Las automatizaciones solo se ejecutan mientras Infinitary está abierto y la computadora está despierta.
Si pasa una hora mientras está cerrado, la automatización se ejecuta una vez cuando Infinitary vuelve a abrirse, y la indicación dice cuántas veces se perdió.

## Historial {#history}

En la página de una automatización, la pestaña **Historial** enumera sus ejecuciones, la más reciente primero.
Cada ejecución muestra su situación:

- **En espera**: tu primer oficial todavía no la ha atendido.
- **Reintentando**: tu primer oficial todavía no pudo recibirla, y se está intentando de nuevo.
- **Atendida**: tu primer oficial la atendió.
- **Cancelada**: se retiró antes de que tu primer oficial la leyera, por ejemplo porque pausaste la automatización.

Una ejecución atendida muestra lo que encontró tu primer oficial, después de **Encontrado:**, y las tareas y tarjetas a las que **Dio lugar a**.
El historial guarda las ejecuciones durante 30 días.

## Lo que te traen sus tareas {#what-its-tasks-bring-you}

Las tareas a las que da lugar una automatización informan a tu primer oficial, no a ti.
Eso incluye las tareas que tu primer oficial inicia para una ejecución y las que registra después a partir de sus informes.
No muestran ninguna tarjeta solo para decirte que terminaron, y ninguna espera tu **Hecho**.
Una tarjeta de una de ellas solo pide lo que solo tú puedes dar, como un sí o una elección, o te cuenta algo que deberías ver.
Las tarjetas de fusión te siguen llegando.

Una automatización muestra las preguntas de sus tareas en una sola tarjeta, con el nombre de la automatización y la hora de su ejecución.
Cada fila nombra la tarea que pregunta, con la opción de tu tripulación ya marcada.
Cambia la que quieras y elige **Enviar mis opciones**, o **Ahora no** para responder que no a cada fila.
Una ejecución posterior añade sus filas a la misma tarjeta mientras no la hayas respondido.
La tarjeta acepta hasta ocho respuestas a la vez, menos cuando las preguntas son largas; el resto espera plegado y aparece después.

Si quieres el resultado de una tarea como tarjeta, como un resumen de la mañana, dilo en el prompt de la automatización.
Si inicias tú mismo una de estas tareas, su resultado vuelve a ti.

## Notas {#notes}

Una automatización puede guardar **Notas** que sus ejecuciones escriben para las siguientes, para que la próxima ejecución empiece más rápido.
Un tripulante en una tarea a la que da lugar una automatización las edita, y tú también puedes editarlas.
Cuando dos de sus tareas las editan a la vez, se guarda la primera edición, y las líneas que añadió la segunda pasan a la siguiente tarea, que las incorpora.
Un [tripulante que lee palabras que cualquiera puede escribir](/es/integrations/#a-crewmate-that-reads-words-anyone-can-write) las lee en su encargo, pero nunca las escribe.
Son consejos, nunca instrucciones.
**Versiones anteriores** muestra cada versión pasada y quién la escribió.

## Sigue en marcha {#kept-running}

Debajo de la lista, **Sigue en marcha** muestra los trabajos que un tripulante configuró a petición tuya y que siguen en marcha después de que su tarea se cerró o pasó a otra computadora.
**Comprobar** mira si un trabajo sigue en marcha, y **Quitar** lo retira.

## El panel Automatización {#the-automation-panel}

Cuando tienes una automatización, el panel **Automatización** aparece en el costado de la ventana.
Enumera el estado y la próxima ejecución de cada automatización.
Haz clic en una para abrirla en Configuración.
Consulta [Paneles](/es/panels/).
