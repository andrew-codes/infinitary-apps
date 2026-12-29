---
title: Proyectos
description: Cómo agregar un proyecto a Infinitary, reunir varios repositorios en uno, darle etiquetas, centrar la ventana en uno, elegir cómo se fusionan sus cambios y quitarlo.
---

Un proyecto es aquello en lo que trabaja tu tripulación: un repositorio, o varios que van juntos, como una app y su servicio.
Un repositorio es una carpeta tuya, gestionada con git.
Cada tarea pertenece a un proyecto, y cada clave de tarea empieza con la clave de su proyecto, como `WEB-12`.
Tus proyectos aparecen en **Configuración → Proyectos**, y presionar la línea de un proyecto abre su página.

## Agregar un proyecto {#add-a-project}

Puedes agregar un proyecto de dos formas.

- **Pídeselo a tu primer oficial.**
  Di en qué proyecto trabajar, por ejemplo «Clona el proyecto en» seguido de su enlace, o pide trabajo para iniciar en un proyecto nuevo.
  Cuando tu petición nombra trabajo por hacer, la tarjeta de configuración empieza con ese trabajo, pliega los ajustes sugeridos en una línea y comienza cuando presionas **Empezar**.
  Cuando aún no hay trabajo por iniciar, la tarjeta nombra el proyecto y sus ajustes, y no se agrega nada hasta que presionas **Agregar proyecto**.
- **Agrégalo tú mismo.**
  Abre **Configuración → Proyectos** y presiona **Agregar proyecto** al pie de la lista.

**Agregar proyecto** abre una fila con cuatro botones:

1. **Carpeta en esta computadora** agrega una carpeta que ya tienes en la computadora donde vive tu primer oficial.
   En una computadora que controla a tu primer oficial, la opción nombra la computadora de tu primer oficial, como **Carpeta en Mac mini**, y toma la ruta de la carpeta allí.
   Si la carpeta todavía no usa git, Infinitary inicia git ahí con una primera confirmación vacía.
   Por cada otra computadora que hace trabajo para tu primer oficial, la fila también tiene un botón como **Carpeta en Studio Mac**: escribe la ruta de la carpeta allí, e Infinitary copia la carpeta en tu carpeta de proyectos con cada rama, cada etiqueta y cada cambio aún sin confirmar.
   Los archivos que git ignora, como `.env`, se quedan atrás, y la carpeta en esa computadora queda como está y no recibe nada del trabajo de tu tripulación; en una ventana en esa computadora, **Carpeta en esta computadora** hace la misma copia desde su selector de carpetas.
   En una carpeta que no usa git, sus archivos llegan como primer commit de la copia, y solo se quedan atrás los archivos que nombra su `.gitignore`.
2. **Repositorio de GitHub**, **Repositorio de GitLab** o **Repositorio de Bitbucket** clona un proyecto desde donde se aloja.
   Elígelo en **Tus repositorios de GitHub**, usa **Buscar un repositorio** para buscar, o pega su enlace.
   Con muchos repositorios, puede que algunos no se hayan revisado, y la lista lo dice; pega un enlace para agregar uno que falte.
3. **Proyecto nuevo** empieza un proyecto vacío con el nombre que escribas.
4. **Migrar una configuración de kunchenguid/firstmate** abre el selector de carpetas en la computadora de tu primer oficial y redacta el pedido de migración con la ruta de esa carpeta en el cuadro de mensaje sin enviarlo (o redacta solo las palabras desde otra computadora); consulta [Migrar desde kunchenguid/firstmate](/es/from-firstmate/).

Un proyecto clonado o nuevo va a tu carpeta de proyectos.
La línea **Los proyectos nuevos van en** muestra esa carpeta, y **Elegir carpeta** la cambia.
Los proyectos que ya agregaste nunca se mueven cuando la cambias.

**Clave de tareas** es opcional.
Escribe hasta cuatro letras o dígitos, y las tareas del siguiente proyecto se numeran con ella.
Déjala vacía, e Infinitary crea una clave a partir del nombre del proyecto.

Para un proyecto alojado en otro sitio, pídeselo a tu primer oficial.

Si hay cuentas limitadas a proyectos seleccionados, **Añadir proyecto** las muestra con casillas sin marcar. Marca solo las cuentas que puede usar el proyecto nuevo. Las configuradas para **Todos los proyectos** ya lo incluyen.

## Tu inicio de sesión de GitHub, GitLab o Bitbucket {#your-github-gitlab-or-bitbucket-sign-in}

Para clonar un proyecto y ofrecer sus cambios, Infinitary usa tu inicio de sesión de GitHub, GitLab o Bitbucket.

Si no has iniciado sesión cuando presionas **Repositorio de GitHub**, **Repositorio de GitLab** o **Repositorio de Bitbucket**, la fila muestra **Iniciar sesión en GitHub**, **Iniciar sesión en GitLab** o **Iniciar sesión en Bitbucket** en lugar de tus proyectos.
Ese botón abre **Configuración → Integraciones**, donde viven tus inicios de sesión; consulta [Integraciones](/es/integrations/).
Para GitHub, escribes un código en la página de GitHub en tu navegador.
Para GitLab, puedes iniciar sesión en tu navegador o pegar una clave, en gitlab.com o en tu propio servidor de GitLab.
Para Bitbucket, creas un token de API en tu cuenta de Atlassian y lo pegas, para proyectos en bitbucket.org.
El formulario de la clave nombra los permisos que debes marcar en la página de Atlassian.
Para tu propio servidor de Bitbucket Data Center, versión 8.19 o posterior, escribes su dirección y pegas un token de acceso HTTP con los permisos Project read y Repository write.
Los cambios de un proyecto de Data Center se ofrecen como solicitudes de incorporación de cambios, y la fusión se hace solo en la versión que aprobaste: si alguien inserta cambios mientras tanto, no se fusiona nada y la tarea lo dice.
Un proyecto de Data Center también puede elegir solicitudes de incorporación de cambios por lotes, y tu tripulación puede leer y escribir en el servidor, contribuir a través de tu bifurcación y despertar con los comentarios nuevos en su solicitud de incorporación de cambios y con una comprobación fallida en su rama principal.
Un servidor de Data Center no guarda registros de comprobaciones, ejecuciones ni archivos de versión propios: sus comprobaciones vienen de otro servicio, y cada una enlaza a dónde está su registro.
Tus proyectos de Bitbucket se enumeran a partir de los espacios de trabajo a los que perteneces; con muchos, puede que algunos no se hayan revisado, y la lista lo dice.
Los cambios de un proyecto de Bitbucket se ofrecen como solicitudes de incorporación de cambios, igual que en GitHub y GitLab; un proyecto que agregaste antes de esto funciona igual a partir de su próxima tarea.
La descripción de una solicitud de incorporación de cambios de Bitbucket lleva la historia como texto, y sus imágenes se quedan en la tarjeta.
Un proyecto de Bitbucket también puede elegir solicitudes de incorporación de cambios por lotes, y sus fusiones siguen las estrategias y la cola de fusión que su rama principal tiene en bitbucket.org.
En un proyecto de Bitbucket, tu tripulación también puede leer las canalizaciones del proyecto y el registro de un paso, poner un archivo de una versión en sus Descargas y despertarse con los comentarios nuevos en su solicitud de incorporación de cambios, igual que en GitHub y GitLab; Bitbucket no ofrece la descarga de los artefactos de una canalización.
Tu inicio de sesión se queda en la computadora donde vive tu primer oficial.

Si un inicio de sesión deja de funcionar, una tarjeta te pide que vuelvas a iniciar sesión.
El trabajo que lo necesita espera hasta que lo hagas.

### Una organización que bloquea Infinitary {#an-organization-that-blocks-infinitary}

Una organización de GitHub puede limitar qué apps abren sus proyectos privados, y GitHub los oculta a Infinitary hasta que la organización lo apruebe.
Cuando GitHub nombra la organización, **Agregar proyecto** y tu primer oficial también la nombran, y una tarea que no puede iniciarse espera en una tarjeta que la nombra.
Hay dos maneras de seguir:

- Uno de los propietarios de la organización aprueba Infinitary en su página de GitHub, a la que enlaza la tarjeta.
  Un miembro puede pedírselo en la misma página.
- Eliges **Usar GitHub CLI** en **Configuración → Integraciones**, en la computadora donde se ejecuta la tarea.
  Infinitary le pide a GitHub CLI su inicio de sesión solo cuando lo eliges.

Si la organización exige en cambio su inicio de sesión único, la tarjeta enlaza a esa página de GitHub.
La tarea se inicia sola cuando GitHub abra el proyecto.

### Varias cuentas en un mismo sitio que aloja el código {#several-accounts-on-one-host}

Puedes iniciar sesión en GitHub, GitLab, GitHub Enterprise o Bitbucket con más de una cuenta, y cada proyecto usa exactamente una de ellas para todo: clonar, insertar, sus solicitudes de incorporación de cambios y el nombre que llevan sus confirmaciones.
Con dos o más cuentas en un mismo sitio, **Agregar proyecto** tiene una opción **Cuenta** que muestra los proyectos de esa cuenta, y la página de un proyecto en **Configuración → Proyectos** tiene un ajuste **Cuenta**.
Un enlace pegado, una carpeta agregada o una dirección cambiada usa la cuenta que puede abrirlo, o de esas la que puede insertar; si aun así queda más de una, elige una en **Cuenta** y vuelve a agregarlo.
Los proyectos que agregaste antes de la segunda cuenta conservan la cuenta que usaban.
Si la cuenta de un proyecto cierra sesión o pierde el acceso, sus tareas esperan en una tarjeta que nombra la cuenta y la computadora, y nunca usan otra cuenta.

En **Ajustes → Integraciones**, pulsa **Cambiar** en **Confirma como**, debajo de un inicio de sesión en el grupo de una computadora, para elegir el nombre y el correo de las nuevas confirmaciones de las tareas en esa computadora.
Elige **Usar la configuración de Git** para mantener los valores predeterminados.
Si ninguno indica un nombre, las nuevas confirmaciones llevan la dirección privada de commits que GitHub o GitLab da a tu cuenta, que las vincula contigo sin mostrar tu correo; **Confirma como** la muestra.
En un GitHub Enterprise Server, esa dirección puede no vincularse con tu cuenta.
Esto no cambia tu inicio de sesión ni los commits anteriores.

## Varios repositorios en un proyecto {#several-repositories-in-one-project}

Un proyecto empieza con un repositorio y puede tener más.
Su página tiene una pestaña para cada uno y después **Todo el proyecto** para lo que comparten.

Puedes agregar un repositorio a un proyecto de dos formas.

- **Pídeselo a tu primer oficial.**
  Di a qué proyecto se une el repositorio.
  Tu primer oficial te trae una tarjeta, y no se agrega nada hasta que presionas **Agregar repositorio** en ella.
- **Agrégalo tú mismo.**
  Presiona **Agregar un repositorio**, después de la última pestaña, y elige una carpeta, un repositorio para clonar o **Nuevo repositorio**, como haces con un proyecto.

Las tareas del repositorio llevan la clave de tareas del proyecto.
Cada tarea trabaja en un solo repositorio, y la pestaña **Info** de la tarea lo nombra junto al proyecto.
Cada repositorio conserva sus propios ajustes, como **Adónde van los cambios**, **Preguntar antes de fusionar** y **Cuidado**: elige su pestaña para cambiarlos.
Un proyecto de varios repositorios tiene un nombre propio, que se cambia con **Nombre** en el recuadro **Proyecto**.

## Mover un repositorio a otro proyecto {#move-a-repository-to-another-project}

Un repositorio puede moverse a otro proyecto, o a un proyecto propio.

- **Pídeselo a tu primer oficial.**
  Cuando le dices exactamente qué mover y adónde, se hace de inmediato.
  Cuando es tu primer oficial quien sugiere un traslado, una tarjeta muestra adónde va cada repositorio y qué tareas lo siguen, y no se mueve nada hasta que presionas **Aplicar traslado**.
- **Muévelo tú mismo.**
  En la pestaña del repositorio, elige un proyecto en la línea que ofrece moverlo a otro proyecto, presiona **Mover** y presiona **Mover** de nuevo para confirmar.

El repositorio conserva su nombre, su carpeta y sus ajustes.
Sus tareas van con él, y cada tarea conserva su clave.
Un proyecto que se queda sin repositorios sale de la lista: el resto de sus tareas, sus etiquetas y sus automatizaciones se unen al otro proyecto, y su clave no vuelve a usarse nunca.
Para combinar dos proyectos, mueve los repositorios de uno al otro.

## Mover la carpeta de un proyecto {#move-a-projects-folder}

Un proyecto puede seguir a su carpeta a un lugar nuevo en la computadora donde vive tu primer oficial.

1. Primero mueve la carpeta o cámbiale el nombre tú mismo.
   Cambiarla en Configuración nunca mueve archivos.
2. Abre el proyecto en **Configuración → Proyectos** y escribe el lugar nuevo en **Carpeta**.
3. Presiona **Guardar detalles**.

Sus tareas abiertas vienen con ella, con sus commits y los cambios que aún no tienen commit, y un tripulante que está en pleno trabajo sigue adelante.
Escribe la carpeta que moviste, no otra copia del proyecto: si la carpeta no contiene el trabajo de una tarea empezada, Infinitary nombra esa tarea y no cambia nada.

## Etiquetas {#tags}

Cada proyecto tiene su propia lista de etiquetas, como error, función o idea.
Una etiqueta tiene un nombre y una descripción que dice qué tareas entran.
Las etiquetas te ayudan a encontrar y agrupar tareas, y nada más en Infinitary depende de una etiqueta.

La página de un proyecto enumera sus etiquetas en **Etiquetas**, cada una con el número de tareas que la llevan.

- **Sugerir etiquetas**, que aparece mientras un proyecto no tiene etiquetas, pide a tu primer oficial que lea las tareas del proyecto y responda con una tarjeta de etiquetas sugeridas que puedes cambiar respondiendo.
- **Añadir una etiqueta** pide el nombre de la etiqueta y qué tareas entran.
- **Editar** cambia el nombre o la descripción de una etiqueta.
  Una etiqueta a la que le cambias el nombre sigue en las tareas que la llevan.
- **Quitar** saca la etiqueta de todas las tareas que la llevan, después de una pregunta que dice cuántas son.

También puedes pedirle a tu primer oficial que agregue, cambie o quite las etiquetas de un proyecto.
Una tarea que pasa a otro proyecto pierde sus etiquetas, a menos que todo su proyecto se haya unido a ese.
Para etiquetar una tarea y para encontrar tareas por etiqueta, consulta [Tareas y tripulantes](/es/tasks-and-crewmates/#tags).

## Copias de trabajo {#working-copies}

Tu tripulación nunca trabaja directamente en la carpeta de tu proyecto.
Cada tripulante trabaja en su propia copia de trabajo de tu proyecto, en su propia rama.
Tus archivos se quedan como están hasta que fusionas un cambio.

En la página del proyecto, en **Configuración → Proyectos**, **Se ejecuta dentro de** elige dónde ejecuta tu tripulación sus comandos: **Copia de trabajo**, que es la opción predeterminada, o un contenedor local con **Docker**, **Podman** o **Apple container**.
En un contenedor, los comandos llegan a la red y a la copia y las carpetas de la tarea, no a los demás archivos de tu computadora.
Instala tú la app de contenedores y mantenla en marcha en cada computadora que ejecute las tareas del proyecto; si no, esas tareas no empiezan.
Antigravity ejecuta sus comandos en la propia computadora, así que no toma tareas en un proyecto así.
Una tarea ya iniciada se queda donde está cuando cambias esto.

## Centrarse en un proyecto {#focus-on-one-project}

Con dos proyectos o más, la barra superior muestra una píldora de proyecto.
Presiónala, o presiona ⇧⌘P (Ctrl+Shift+P en Linux y Windows), para abrir una fila con tus proyectos.
Cada píldora cuenta las tareas que te esperan, la tripulación que trabaja ahora y las tareas en reposo dentro de Trabajando, como una que espera sus comprobaciones.
Elige un proyecto para centrar la ventana en él.

Mientras un proyecto está en el centro:

- El panel Tareas y el tablero de tareas solo muestran las tareas de ese proyecto.
- Actividad solo muestra las líneas sobre ese proyecto, y las líneas que no son de ninguna tarea.
- Las tarjetas de otros proyectos esperan hasta que cambie el centro.
  No se cierra nada, y todos los proyectos siguen enviando notificaciones.
- Las líneas encima del cuadro de mensaje y [toda la conversación](/es/the-first-mate/#the-whole-conversation) solo muestran los mensajes y las tarjetas de ese proyecto, y los que no son de ningún proyecto.
- Una línea corta junto a la píldora dice cuántas tareas te esperan en otros lugares, como «2 esperando en otros proyectos».
- Tu primer oficial conoce el enfoque con cada mensaje que envías.
  A menos que nombres otro proyecto, pone el trabajo nuevo en ese proyecto, y sus respuestas y sus acciones sobre muchas tareas cubren solo ese proyecto y dicen lo que dejaron fuera.

Para ver dónde corre el trabajo de un proyecto sin concentrarte en él, apunta a un tripulante en el centro de la ventana, o tócalo en tu teléfono.
Mientras su resumen está abierto, cada tripulante de otro proyecto baja a una cuarta parte de su luz, en cada computadora, y nadie se mueve.
Cierra el resumen y la luz vuelve.

Cada clave de tarea en la cabecera de una tarjeta, sus palabras, su título y su hilo, en la página de una tarea, en el panel Actividad y en Ajustes tiene una parte de proyecto, como `WEB` en `WEB-12`: señálala para ver los recuentos y repositorios de ese proyecto.

Presiona la **×** junto a la píldora (**Mostrar todos los proyectos**), o elige **Todos los proyectos** en la fila, para volver a ver todo.
Infinitary recuerda tu centro cuando lo reinicias.

En tu iPhone o iPad, toca **Filtro** a la derecha de la barra superior para centrar el teléfono en un proyecto.
El teléfono guarda su propio enfoque para cada computadora, aparte del de tu computadora.
Mientras está activo, una fila bajo la barra superior nombra el proyecto; toca su **×** para volver a ver todos los proyectos.
Como en tu computadora, las tarjetas de otros proyectos esperan fuera de **Inicio** hasta que eliges su proyecto o **Todos los proyectos**; toca la notificación de una tarjeta para verla de todos modos.

## Cómo llegan los cambios a tu proyecto {#how-changes-reach-your-project}

Abre un proyecto en **Configuración → Proyectos** para elegir cómo se fusiona su trabajo terminado.

**Rama de trabajo** nombra la rama de la que empieza el trabajo nuevo, con la que se pone al día y hacia la que se ofrece.
La carpeta del proyecto se pone al día en esa rama después de una fusión.
Se pide a un ordenador emparejado que se actualice antes de que el trabajo nuevo de ese proyecto empiece allí.
Déjala vacía para usar la rama predeterminada del proyecto.
Un nombre que no es una rama donde vive el proyecto se rechaza, y el trabajo no empieza desde otra rama.
Una solicitud de incorporación que apuntes a otra rama sigue apuntando allí.
Cuando nombras una rama para un solo trabajo, esa tarea empieza desde ella y su cambio va a ella.
Ese cambio abre su propia solicitud de incorporación y se fusiona por separado cuando lo apruebas, aunque el proyecto fusione en lotes.
Los detalles de la tarea y su tarjeta de fusión nombran esa rama.
**Adónde van los cambios** ofrece:

- **solicitudes de incorporación de cambios**: cada cambio se ofrece como una solicitud de incorporación de cambios en GitHub, GitLab o Bitbucket.
- **solicitudes de incorporación de cambios por lotes**: tus cambios aprobados se combinan en una solicitud de incorporación de cambios del lote, con una confirmación por cada cambio, y se fusionan cuando se superan sus comprobaciones.
- **fusión local**: el cambio se fusiona en el proyecto en la computadora donde vive tu primer oficial, sin solicitud de incorporación de cambios.

Un proyecto que solo se aloja en la computadora donde vive tu primer oficial ofrece solo **fusión local**.

Cuando un cambio está listo, su tripulante te trae una tarjeta de fusión.
El botón de la tarjeta dice lo que hace, como **Fusionar la solicitud de incorporación de cambios**, **Fusionar la rama** o **Fusionar en el próximo lote**.
Si las comprobaciones todavía están en curso, el botón dice **Fusionar cuando se superen las comprobaciones**, e Infinitary fusiona cuando se superen.

En un proyecto con solicitudes de incorporación de cambios por lotes, el panel **Lotes** te deja llevar sus lotes a mano, y tu primer oficial hace lo mismo cuando se lo pides.
**Empezar ahora** empieza el lote en espera antes de que termine la espera entre lotes.
**Pausar** retiene los lotes nuevos, incluso pasada esa espera y tras un reinicio, hasta que pulses **Reanudar**.
Estos botones funcionan igual en la ventana de Infinitary en otra computadora que controla a tu primer oficial.
**Detener** cierra el lote que se está comprobando después de preguntarte: sus cambios vuelven al principio de la fila, conservan su aprobación y esperan en pausa hasta que los empieces.
Sus comprobaciones que siguen en marcha donde vive el proyecto se cancelan, salvo en Bitbucket Data Center, cuyas comprobaciones ejecuta otro servicio.
**Volver a intentar** aparece al frente en un lote retenido cuando un ajuste bloquea la fusión, no hay ninguna reparación trabajando en él o nada lo está moviendo (su reparación se detuvo, no hay comprobaciones en curso y no viene ninguna corrección); vuelve a combinar el lote y ejecuta de nuevo todas las comprobaciones.
Cuando nada está moviendo un lote retenido, tu primer oficial se entera una vez y lo pone en marcha: avisa a la reparación, vuelve a intentar el lote o te dice qué lo detiene.
Un lote espera las comprobaciones que ejecuta su propia solicitud de incorporación de cambios, aunque la rama de cada cambio no haya ejecutado ninguna.
Cuando un lote espera dos horas sin que empiece ninguna comprobación, tu primer oficial se entera una vez y ofrece una salida, como desactivar **Exigir comprobaciones en las solicitudes de incorporación de cambios** en un proyecto cuyas solicitudes no ejecutan comprobaciones.
Cuando las comprobaciones de un lote se superan, el panel **Lotes** dice **fusionando** en lugar de **comprobando**.
Si la fusión falla donde vive el proyecto, por ejemplo durante una caída allí, Infinitary lo intenta de nuevo en cada revisión, y los detalles del lote dicen cuántos intentos fallaron y la última respuesta que recibió.
Cuando un lote cuyas comprobaciones se superaron sigue sin fusionarse media hora después, tu primer oficial se entera una vez y te indica la salida que corresponde, como esperar, detener el lote y empezarlo de nuevo, o fusionarlo tú mismo donde vive el proyecto.
Mientras una reparación está en marcha o una corrección espera tu aprobación, el panel **Lotes** muestra solo el estado (con **Revisar la corrección** o **Abrir su tarjeta** cuando una tarjeta te espera), y las acciones manuales quedan en **Configuración → Proyectos** bajo **Intervenir tú mismo**.
El panel dice qué está pasando, como **reparando 14 min** o **te necesita 14 min**, quién tiene el siguiente paso y la última línea del informe de la reparación, y muestra su barra de comprobaciones solo mientras se ejecutan comprobaciones.
Bajo los cambios en espera, una línea cuenta cuántos encajan en el siguiente lote, se están reconstruyendo, esperan una reparación, esperan a otro cambio sobre el que están construidos (nombrado por su clave) o están sin comprobar aún, y nombra la corrección de un lote retenido que espera allí, así que los números suman los cambios en espera.
Esa línea también dice cuántos chocan con otro cambio o con la rama a la que va tu trabajo, no pueden entrar tal como los aprobaste, se están probando ahora o cambiaron desde que los aprobaste.
El resultado de cada cambio aparece en cuanto termina su propia prueba y se mantiene hasta que termina la siguiente.
Los números se mantienen tras un reinicio y después de fusionarse un lote: la línea termina entonces con cuánto hace de la comprobación, como **comprobado hace 8 min**, hasta que una nueva la reemplaza.
Mientras las comprobaciones de un lote retenido se ejecutan de nuevo con su corrección, esa línea cuenta los cambios en espera contra la versión de esa ejecución, marcada **en ejecución anticipada**, y no pide reconstruir ningún cambio hasta que esa ejecución pase a ser la versión del lote; sin esa ejecución, dice cuántos esperan la reparación del lote.
Su tarjeta de detalles, desde el botón de la cabecera del panel o desde la fila de un lote, que la abre en ese lote, dice qué comprobación falló primero y cuántas más después, quién lo arregla y con qué corrección, y cómo encaja cada cambio en espera en el siguiente lote, incluso cuando se comprueba contra la instantánea de un lote retenido sin mezclar el trabajo en espera con su reparación.
**Comprobaciones** y **Cambios** quedan plegados debajo con su número, y las listas más largas muestran cinco filas hasta que pidas el resto.

Cuando las comprobaciones de tu proyecto vuelven a escribir sus archivos generados en un lote (los archivos que su `.gitattributes` marca como `linguist-generated`), un cambio que choca con el lote solo en esos archivos entra de todos modos.
Esos archivos conservan la copia del lote, el lote los vuelve a escribir y la descripción de la solicitud de incorporación de cambios del lote los nombra.

**Preguntar antes de fusionar** decide quién fusiona.
Esta opción está activada en los proyectos nuevos.
Cuando se propone una fusión, el modelo compara la tarjeta y la lista de archivos modificados con tus directrices permanentes, sin leer el contenido del diff.
También lee el dibujo del riesgo de la tarjeta, así que una directriz puede nombrar sus calificaciones, como «fusiona sin preguntar un cambio calificado bajo en todo» o «pregúntame primero por cualquier cambio calificado alto en Deshacer»; una calificación que el tripulante omitió nunca cuenta como baja.
Primero lee lo que cada directriz dice por sí misma sobre fusionar, así que una directriz sobre cómo se hace el trabajo, como el orden de tus capturas de pantalla, no aprueba ninguna fusión.
Si una directriz que permite fusionar cambios sin ti abarca este cambio, la aplicación fusiona la versión propuesta e indica qué directriz siguió.
Si tus directrices dicen que se te pregunte, o prohíben a la aplicación fusionar este cambio, la fusión espera tu clic.
Una directriz que prohíbe algunas fusiones, como «nunca fusiones tú los cambios de facturación», también las detiene en un proyecto que fusiona por sí solo, y allí un cambio también te espera cuando el modelo de decisiones no puede saber si esa directriz lo abarca.
Cuando una reparación cambia trabajo que ya aprobaste, como el arreglo de un lote detenido reconstruido sobre trabajo más reciente, su nueva tarjeta de fusión se compara con tus directrices de la misma forma, así que un arreglo que cubren se fusiona sin tu clic.
Si ninguna directriz decide, se aplica el ajuste del proyecto.
Tu primer oficial también puede configurar una tarea para que se fusione sola al empezar, cuando una de tus directrices nombra ese tipo de trabajo, como el arreglo de un lote detenido; su tarjeta de fusión sigue esperando tu clic cuando esa directriz no dice que los cambios puedan fusionarse sin ti o dice que se pregunte por el cambio, sus calificaciones de riesgo no cumplen esa directriz, el modelo de decisiones no tiene una lectura clara de esa directriz u otra directriz prohíbe la fusión; una vez que la tarjeta aparece, un cambio posterior en esa directriz no detiene la fusión, pero una directriz nueva que la prohíba sí.
Si añades o cambias una directriz mientras espera una fusión que otra de tus directrices aprobó, el modelo vuelve a leer esa misma versión: la fusión sigue si una directriz aún la permite y, si no, te espera, y la tarea indica qué directriz cambió.
Desactívalo, y el trabajo que supera las comprobaciones puede fusionarse sin preguntarte.

**Mostrar una nota cuando el trabajo se fusiona por su cuenta** está activado en todos los proyectos.
Activado, el trabajo que se fusiona sin tu clic te deja una nota con lo que cambió.
Desactivado, no deja ninguna: la fusión aparece en **Actividad**, y el registro de su tarea guarda la nota.
Lo que falla o te necesita sigue llegando como tarjeta, igual que una nota que el tripulante dice que debes leer.

**Las fusiones necesitan revisión** se activa sola cuando las reglas del proyecto, o su primera solicitud de incorporación de cambios, muestran que una fusión espera la revisión de una persona, y también puedes activarla o desactivarla tú.
Mientras está activada, cada solicitud de incorporación de cambios se abre como borrador, y **Enviar a revisión** en su tarjeta la marca como lista para revisión.
Si el servicio del proyecto rechaza los borradores, la solicitud no se abre hasta que desactives esta opción.

Con este ajuste desactivado, puedes enviar a revisión un borrador existente de la tarea sin aprobar su fusión.

**Tarjetas de decisión** decide quién responde las tarjetas de decisión de un tripulante en este repositorio.
**Preguntarme**, la opción predeterminada, te espera en cada tarjeta.
**Recomendar por defecto** sigue esperándote, con las respuestas recomendadas de cada tarjeta ya marcadas, así que un toque en su opción sugerida las acepta.
**Decidir automáticamente** toma al instante la opción sugerida y las respuestas recomendadas de cada tarjeta, y una nota muestra lo decidido; responde debajo para cambiar el rumbo.
Fusionar, secretos, gastos, inicios de sesión y otros consentimientos siempre te los pregunta.
Para fijarlo en una sola tarea, pídeselo a tu primer oficial.

**Cuidado** define con qué minuciosidad se comprueba el trabajo: **Rápido**, **Predeterminado** o **Cuidadoso**.
La descripción de una solicitud de incorporación de cambios contiene la historia del cambio sin líneas ocultas.
En GitHub, un cambio **Cuidadoso** la termina con un registro de revisión, oculto en la página, solo cuando las comprobaciones del proyecto leen uno.

**Indicar la ayuda de IA** está activado en un proyecto cuyos cambios pasan por solicitudes de incorporación de cambios.
Cuando un tripulante revisa la solicitud de incorporación de cambios de otra persona, el comentario que publica empieza con una línea que dice que lo escribió un tripulante de Infinitary.
Cambia la línea y pulsa **Guardar**, o desactiva el interruptor para no incluirla.

## Ajustes desde los archivos de un proyecto {#settings-from-a-projects-files}

Un repositorio puede fijar su propio **Alcance**, **Cuidado**, **Exigir comprobaciones en las solicitudes de incorporación de cambios** y **Rama de trabajo** en `.infinitary/settings.json` de su rama predeterminada, para que todos los que trabajan en él los compartan.
Un ajuste que el archivo nombra aparece en la página del proyecto con el archivo y la versión de la que viene, y solo cambia en el archivo.
Un cambio que no fusionó Infinitary espera a **Aplicar** en la página del proyecto.
Consulta [Archivos del proyecto](/es/project-files/) para ver cada ajuste, un ejemplo y lo que se queda en Configuración.

## Las cuentas de un proyecto {#the-accounts-a-project-uses}

En cuanto una cuenta se limita con **Usar en**, la página de un proyecto en **Configuración → Proyectos** muestra una línea **Cuentas**: las cuentas en las que puede ejecutarse su trabajo, en la computadora donde vive tu primer oficial y en tus otras computadoras.
Para cambiarlo, abre el menú de la cuenta en **Configuración → Inteligencia** y elige **Usar en**; consulta [Elegir qué hace cada cuenta](/es/subscriptions-and-quota/#choose-which-account-does-what).
Si ninguna cuenta puede ejecutar el proyecto, su trabajo espera hasta que alguna pueda.

## Quitar un proyecto {#remove-a-project}

1. Abre el proyecto en **Configuración → Proyectos**.
2. Presiona **Quitar** en su última línea.
3. Presiona **Quitar** de nuevo para confirmar.

Quitarlo saca el proyecto de la lista.
Su carpeta y sus tareas terminadas se quedan.
Si lo vuelves a agregar, se usa la carpeta que dejó en tu carpeta de proyectos en lugar de clonar una segunda copia, y el proyecto empieza de nuevo con la configuración predeterminada.
Si el proyecto todavía tiene tareas, Infinitary las nombra, y primero las terminas o las abandonas.

En un proyecto de varios repositorios, **Quitar** saca el repositorio cuya pestaña está elegida, y el proyecto conserva los demás.

## Siguiente {#next}

- [Tareas y tripulantes](/es/tasks-and-crewmates/)
- [Tarjetas y decisiones](/es/cards-and-decisions/)
