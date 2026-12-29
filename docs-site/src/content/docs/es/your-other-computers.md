---
title: Tus otras computadoras
description: Agrega tus otras computadoras para controlar a tu primer oficial desde cualquiera de ellas, dejar que hagan el trabajo de tus proyectos y guardar una copia que pueda tomar el relevo.
---

Si tu organización desactiva el acceso remoto en un ordenador administrado, solo su ventana y su línea de comandos pueden acceder al primer oficial y a la tripulación. Los dispositivos enlazados siguen en la lista y pueden volver a conectarse cuando se levante la restricción.
En una computadora así, el primer inicio de Infinitary ofrece solo **Esta computadora**.

Tu primer oficial vive en una computadora.
Sus tareas, tarjetas y conversación se quedan ahí.
Desde cualquier computadora que agregues puedes controlar a tu primer oficial, y cualquier computadora que agregues puede hacer el trabajo de un proyecto.

Encuentras todo esto en Configuración → **Dispositivos**, en **Tus dispositivos**.
Abre Configuración con ⌘, (Ctrl+, en Linux y Windows).

## La computadora donde vive tu primer oficial {#the-computer-where-your-first-mate-lives}

Elige una computadora que permanezca encendida tanto como sea posible.
Tus otras computadoras y tu teléfono la necesitan despierta, con Infinitary abierto.
El primer inicio de Infinitary pregunta dónde debe vivir tu primer oficial: **Esta computadora**, **Otra computadora** o **Una que ya funciona** (consulta [Primer inicio](/es/first-launch/)).
Puedes [mudar a tu primer oficial](#move-your-first-mate) más adelante.

Mientras está en reposo o fuera de alcance:

- Otra computadora muestra lo último que vio, y dice «Los cambios están desactivados».
  Un mensaje que escribes ahí no se envía, y tus palabras se quedan en el cuadro de mensaje hasta que esa computadora vuelva.
- Automatización solo se ejecuta mientras Infinitary está abierto ahí y la computadora está despierta.
  Una ejecución perdida mientras tanto ocurre una vez cuando vuelve.

## El mapa de tus dispositivos {#the-map-of-your-devices}

En **Tus dispositivos**, Configuración → **Dispositivos** dibuja tus dispositivos como un mapa.

<img class="picture-dark" src="/pictures/devices-map-dark.webp" alt="El mapa en Configuración, Dispositivos: Esta computadora, marcada Equipo principal, en el centro, con build-box, MacBook Air, iPhone e iPad alrededor. Las líneas dicen Conectado, Inaccesible y, en naranja, Sin Tailscale; la barra de arriba dice 3 de 4 conectados y 2 de 5 en Tailscale junto a Mapa y Lista, y una leyenda debajo nombra cada línea." width="1056" height="486" />
<img class="picture-light" src="/pictures/devices-map-light.webp" alt="El mapa en Configuración, Dispositivos: Esta computadora, marcada Equipo principal, en el centro, con build-box, MacBook Air, iPhone e iPad alrededor. Las líneas dicen Conectado, Inaccesible y, en naranja, Sin Tailscale; la barra de arriba dice 3 de 4 conectados y 2 de 5 en Tailscale junto a Mapa y Lista, y una leyenda debajo nombra cada línea." width="1056" height="486" />

La computadora donde vive tu primer oficial está en el centro, marcada **Equipo principal**, con tus otras computadoras y teléfonos alrededor.
El mapa muestra hasta ocho a la vez; si hay más, **Anterior** y **Siguiente**, debajo, pasan la página.
Una línea une cada dispositivo con el centro, y sus palabras dicen cómo está esa conexión:

- **Conectado**, en una línea continua.
- **Conectando**, en una línea de puntos.
- **Inaccesible**, en una línea discontinua.
- **Iniciando sesión**, mientras ese dispositivo inicia sesión en Tailscale.
- **Sin Tailscale**, en naranja, cuando esa conexión no puede usar Tailscale (consulta [Tailscale integrado](#built-in-tailscale)).

Un dispositivo puede decir más debajo de su nombre, como **Actualizando**, **Reiniciando**, **Conectado · sin trabajo nuevo** cuando necesita una actualización antes de aceptar trabajo nuevo, o **Ventana conectada · trabajo no disponible** mientras Infinitary está abierto allí y su trabajo no ha arrancado.
La barra sobre el mapa cuenta tus dispositivos, como «3 de 4 conectados» y «2 de 5 en Tailscale»; el segundo recuento incluye la computadora donde vive tu primer oficial.

Selecciona un dispositivo para mostrar su fila debajo del mapa, con sus detalles, sus interruptores y su menú.
Al abrir Dispositivos, está seleccionada la computadora donde vive tu primer oficial.
Siempre que esta página nombre la fila de una computadora, selecciona primero esa computadora.

**Lista**, junto a **Mapa** arriba a la derecha, muestra todos los dispositivos a la vez, cada uno con su estado en palabras, y conserva el dispositivo que seleccionaste.
Una ventana demasiado estrecha para el mapa muestra la lista en su lugar.
Con el teclado, Tab llega a **Mapa**, **Lista** y los dispositivos; en un dispositivo, las teclas de flecha pasan al siguiente o al anterior, y Enter lo selecciona.

## Agregar una computadora {#add-a-computer}

1. En la computadora donde vive tu primer oficial, abre Configuración → **Dispositivos**.
2. Presiona **+ Una computadora**.
3. Escribe la dirección de la otra computadora y presiona **Agregar**.

Agregar una computadora por su dirección es la forma de empezar: la computadora donde vive tu primer oficial mantiene actualizada a la otra y la alcanza por sí sola, sin que tengas que ir allí después de configurarla.
Escribe la dirección que usas con SSH para la otra computadora, como `you@mini.local`.
Sesión remota debe estar activada ahí; en Linux, su servidor SSH.
Las computadoras de la misma red aparecen en **En esta red**, para que puedas elegir una.
También puedes pedirle a tu primer oficial que agregue una computadora, y te recomienda la dirección.

En una Mac nueva o una computadora Linux x64 o ARM64 nueva, el primer inicio de Infinitary muestra la dirección que hay que escribir: elige **Una que ya funciona** y luego **Configurar desde la computadora de tu primer oficial**.
Muestra primero la dirección de la computadora que estás usando en la red privada, como la de Tailscale, y luego su dirección en la red local, cada una con **Copiar**.
Cuando la computadora donde vive tu primer oficial la agrega, esa ventana abre a tu primer oficial por sí sola, siempre que todavía no se haya configurado nada en ella.
Una ventana en la que ya iniciaste sesión, agregaste un proyecto o hablaste con su primer oficial conserva su propio primer oficial, y lo mismo pasa con una ventana junto a un Infinitary que iniciaste tú mismo desde Terminal.
Si Infinitary estaba cerrado en esa computadora cuando se agregó, abre a tu primer oficial la próxima vez que se inicie, sin importar lo que se haya configurado en él.
Una PC con Windows se une con **Pegar su enlace** en su lugar, también en **Una que ya funciona**.

Debajo de la dirección, **¿No puedes activar la Sesión remota allí?** ofrece otras dos formas.
Cada una agrega una computadora que puede hacer lo que dicen los interruptores que hay encima de ellas (consulta [Agrega una computadora que solo acepte trabajo](#add-a-computer-that-only-takes-work)).

**Pegar un enlace en Infinitary allí**, cuando estás en esa computadora o es una PC con Windows.
Copia el enlace y luego abre Infinitary por primera vez en la otra computadora.
Cuando tu primer oficial pregunte dónde debe vivir, elige **Una que ya funciona**.
Luego, en **Tu primer oficial está en otra computadora**, elige **Pegar su enlace**, pégalo y presiona **Continuar**.
Infinitary pregunta una vez si quieres controlar a tu primer oficial desde ahí; presiona **Controlarlo desde aquí**.

**Ejecutar un comando allí**, cuando puedes escribir en Terminal ahí pero Sesión remota está desactivada.
Copia el comando y ejecútalo una vez en Terminal en la otra computadora, como el usuario que debe hacer su trabajo.
Obtiene Infinitary desde la computadora donde vive tu primer oficial, así que ambas necesitan la misma red.

Cuando tu primer oficial vive en una PC con Windows, **+ Una computadora** ofrece solo el enlace y el comando.

Un enlace o un comando funciona una vez, durante diez minutos, y puedes presionar **Detenerlo** antes.
También puedes unirte desde la otra computadora: en su primer inicio, elige **Una que ya funciona**, luego **Unirse por su dirección**, y escribe la dirección de la computadora donde vive tu primer oficial.

## Controlar a tu primer oficial desde otra computadora {#control-your-first-mate-from-another-computer}

Cuando una computadora se ha unido, abrir Infinitary ahí muestra a tu primer oficial.
La parte superior de la ventana muestra el nombre de esa computadora después de un punto; deja el puntero sobre el punto, o llega a él con Tab, para leer «Controlando» y ese nombre.
Tus tarjetas, tareas y conversación se quedan en la computadora donde vive tu primer oficial.

Cada computadora conserva sus ajustes de Apariencia, Teclado y Paneles, además de su tecla de dictado, su interruptor y su modelo de voz.
Tus propios temas y estilos de música son la excepción: todas las computadoras muestran los mismos, guardados en la computadora donde vive tu primer oficial, y cada computadora sigue eligiendo cuál lleva y cuál reproduce.
Cuando le pides a tu primer oficial que cambie uno de esos ajustes desde una computadora, lo lee y lo cambia en esa computadora a menos que nombres otra.
Las demás secciones de Configuración se leen y se cambian en la computadora donde vive tu primer oficial.
Un panel que cambia ajustes, como **Lotes**, también funciona allí: los ajustes de tu primer oficial cambian en la computadora donde vive, y el aspecto de la computadora que estás usando cambia en ella.
En Configuración → **General**, puedes cambiar **Abrir al iniciar sesión** o volver a activar **Tus paneles** después de un cierre inesperado aunque no haya ninguna ventana abierta en esa computadora.

Para dejar de hacerlo, abre Configuración → **Dispositivos** en esa computadora y presiona **Salir**.
Para desconectar una computadora de la computadora donde vive tu primer oficial, abre su menú, los tres puntos de su fila, y elige **Quitar**.
Una computadora que solo controla a tu primer oficial necesita un enlace nuevo para volver.

## Controlar desde un navegador web {#control-from-a-web-browser}

Un navegador que vinculas muestra la misma ventana que Infinitary, con tus tarjetas, tareas y conversación.
Controla a tu primer oficial como lo hace otra computadora.

1. En la computadora donde vive tu primer oficial, abre Configuración → **Dispositivos**.
2. En **Navegadores**, presiona **Controlar desde un navegador web**.
3. En esa computadora, presiona **Abrir**, o copia el enlace en una versión actual de Chrome, Edge, Firefox o Safari ahí.
   En otro dispositivo de tu red de Tailscale, escanea el código o abre el segundo enlace.

Cada enlace funciona una vez, durante diez minutos.
El navegador guarda una clave que nunca sale de él, así que no vuelve a necesitar un enlace.

Para abrirlo desde otro dispositivo, activa **Tailscale integrado** en Configuración → **Dispositivos** en la computadora donde vive tu primer oficial, o ejecuta allí la app de Tailscale, y activa MagicDNS y HTTPS en los ajustes de DNS de Tailscale.
Luego presiona **Obtener el certificado**.
El certificado de Tailscale pone el nombre de esa computadora en registros públicos de certificados, que cualquiera puede leer.
Mientras Tailscale integrado está activado, el segundo enlace usa su propio nombre, que empieza por `infinitary-`.

En un teléfono, o en cualquier ventana de navegador de menos de 960 píxeles de ancho, ves las pantallas de Infinitary en el iPhone: **Inicio**, **Tareas**, **Actividad** y **Paneles**, con Configuración arriba.
Desliza una tarjeta para ver la siguiente.

Un navegador no tiene dictado, tecla que muestre tarjetas sobre otras apps ni actualizaciones propias.

Un navegador puede avisarte de tarjetas nuevas y de respuestas a tus mensajes, incluso con su página cerrada.
En ese navegador, abre Configuración → **Dispositivos**, presiona **Activar notificaciones** y permítelas cuando el navegador pregunte.
En un teléfono, ese botón está en Configuración → **Este teléfono** → **Notificaciones**.
La fila de cada navegador dice si sus notificaciones están activadas y cuándo se mostró la última.
No se envía nada mientras estás en una computadora o página que muestra a tu primer oficial.
En un iPhone o iPad, primero agrega la página a tu pantalla de inicio desde el menú **Compartir** de Safari y luego vincúlala ahí con un enlace nuevo de **Controlar desde un navegador web**.

Para desconectar un navegador, presiona **Quitar** en su fila; cualquier pestaña que tenga abierta se detiene de inmediato.

## Mantener varios primeros oficiales {#keep-several-first-mates}

Una computadora puede mantener varios primeros oficiales, como el suyo y uno en otra computadora, y su ventana muestra uno a la vez.
Para añadir uno, abre Configuración → **Dispositivos** y, en **Añadir otro primer oficial**, elige **Pegar su enlace** o **Unirse por su dirección**.
Tus otros primeros oficiales se quedan, y un primer oficial guardado en la computadora que estás usando sigue funcionando.
En un primer inicio en el que aún no se configuró nada, unirse reemplaza en cambio al primer oficial de la computadora que estás usando, y la pregunta antes de unirse dice cuál de las dos cosas hace.
Una computadora que tiene su propio primer oficial, o ejecuta trabajo para uno, solo controla los primeros oficiales que añade, y su trabajo no se ejecuta allí.

Con más de uno, la esquina superior izquierda de la ventana nombra al primer oficial que se muestra.
Púlsala, o pulsa ⌘I (Ctrl+I en Linux y Windows), para cambiar: el menú lista cada primer oficial y si responde desde aquí, y luego **Añadir otro primer oficial** y **Gestionar primeros oficiales**.
Cada primer oficial que conservas y no se muestra envía sus tarjetas aquí como notificaciones, cada una con su nombre; haz clic en una para mostrar ese primer oficial y su tarjeta.

La fila de cada primer oficial en Configuración → **Dispositivos** ofrece **Salir**, se muestre o no.
Al salir del que se muestra, la ventana muestra el que mostrabas antes.

## Cambiar el nombre de una computadora {#rename-a-computer}

Cada computadora que agregas, tu teléfono y la computadora donde vive tu primer oficial pueden llevar un nombre que tú elijas.
Abre el menú de su fila, los tres puntos, y elige **Cambiar nombre**, o pídele a tu primer oficial que le cambie el nombre.
Escribe el nombre y pulsa Intro: todos los lugares de Infinitary muestran ese nombre, y su propio nombre la sigue seleccionando cuando lo pides.
Deja el nombre vacío para volver a su propio nombre.
Se rechaza un nombre que ya muestra otro de tus dispositivos.

## Elige qué puede hacer una computadora {#choose-what-a-computer-can-do}

Cada computadora de tu lista tiene interruptores en **Qué puede hacer**, en su fila de Configuración → Dispositivos.
**Puede controlar a tu primer oficial**: Infinitary abierto allí muestra a tu primer oficial y sus tarjetas.
Si lo desactivas, las ventanas de esa computadora se cortan al instante; sigue en tu lista y sigue ejecutando trabajo.
**Puede aceptar trabajo**: allí pueden empezar tareas nuevas.
Si lo desactivas, las tareas que ya están allí terminan allí, ninguna tarea nueva empieza allí, y sus proyectos se ejecutan en la computadora donde vive tu primer oficial.
Desactivar un interruptor pregunta primero, y desactivar el último que quede de **Puede controlar a tu primer oficial**, **Puede aceptar trabajo** y **Puede ejecutar a tu primer oficial** (abajo) pregunta si quieres quitar la computadora.
Un interruptor que una computadora no puede usar queda desactivado y dice por qué: un teléfono solo controla, por ejemplo.

En cualquier ventana que controle a tu primer oficial, una computadora que hace trabajo tiene dos interruptores más:

- **Puede ejecutar a tu primer oficial**: guarda una copia en vivo de tu primer oficial, para poder [tomar el relevo](#take-over).
- **Ejecuta a tu primer oficial**: tu primer oficial se ejecuta ahí.
  Solo una computadora lo ejecuta, y esa computadora siempre puede controlarlo y ejecutarlo.
  Actívalo en otra computadora para [mudar a tu primer oficial](#move-your-first-mate) ahí.

Ningún interruptor espera a otro.
En la computadora que ejecuta a tu primer oficial, desactivar **Ejecuta a tu primer oficial**, **Puede ejecutar a tu primer oficial** o **Puede controlar a tu primer oficial** pregunta primero a qué computadora se muda tu primer oficial.

### El horario en que una computadora acepta trabajo {#the-hours-a-computer-takes-work}

En **Puede aceptar trabajo**, cada computadora que hace trabajo, incluida la computadora donde vive tu primer oficial, dice cuándo acepta el trabajo que la app le envía por su cuenta: en cualquier momento, o solo en el horario que le diste.
**Cambiar horario** lo abre ahí mismo: elige los días, una hora en **Desde** y otra en **Hasta** para cada horario, y presiona **Guardar horario**; un final antes del inicio pasa de la medianoche.
**En cualquier momento** lo borra.
También puedes decirle a tu primer oficial, con tus propias palabras, cuándo debe aceptar trabajo una computadora, y fija el mismo horario a partir de tus palabras.

Fuera de su horario, la app no le envía ninguna tarea nueva a esa computadora: elige otra computadora, o la tarea espera y dice cuándo empieza el horario de la primera computadora.
El trabajo que ya está allí cuando termina su horario se muda a otra computadora al final de su turno, o se pausa hasta que el horario vuelva a empezar.
Una tarea que envías a una computadora por su nombre, o que empiezas con **Empezar ahora**, sigue saliendo en cualquier momento y se sigue ejecutando allí hasta que termina.

### Agrega una computadora que solo acepte trabajo {#add-a-computer-that-only-takes-work}

**+ Una computadora** muestra los mismos dos interruptores en **Qué puede hacer**, ambos activados, encima de la dirección, el enlace y el comando.
Para agregar una computadora que solo ejecute el trabajo de tus proyectos, desactiva ahí **Puede controlar a tu primer oficial** y luego agrégala por su dirección, un enlace o un comando.
Para agregar una que solo controle a tu primer oficial, desactiva **Puede aceptar trabajo** en su lugar.
No puedes desactivar ambos: desactivar el que sigue activado activa el otro.

La computadora se une con lo que elegiste y nada más.
Su enlace lo dice donde lo pegas, y **Aceptar trabajo para él** reemplaza a **Controlarlo desde aquí**; el comando lo dice en Terminal; Actividad lo dice cuando se une.
Una computadora que ya tiene su propio primer oficial solo puede unirse para controlar el tuyo, así que un enlace que solo acepta trabajo no funciona allí.
Aquí no se elige si tu primer oficial se muda a esa computadora: una vez que se haya unido, lo eliges en su fila.
También puedes pedirle a tu primer oficial una computadora que solo acepte trabajo; su tarjeta abre **+ Una computadora** con ese interruptor ya desactivado.

## Una computadora que hace trabajo {#a-computer-that-runs-work}

Cualquier computadora que agregues puede hacer el trabajo de un proyecto, sin ninguna ventana abierta ahí.
Inicia sesión en sus propias suscripciones, y una tarea que se ejecuta ahí solo usa esas.
Inicia su sesión en una suscripción en Configuración → **Inteligencia**, donde los inicios de sesión de cada computadora están en una pestaña con su nombre.
Luego dale un proyecto.

En Configuración → **Proyectos**, abre un proyecto y define **Se ejecuta en**: **Automático**, **Esta computadora**, que es la computadora donde vive tu primer oficial, o una de **Tus computadoras**.
Mientras esa computadora está fuera de alcance, las tareas del proyecto esperan, y nunca se ejecutan en la computadora donde vive tu primer oficial en su lugar.

Un proyecto que vive solo en la computadora donde vive tu primer oficial también puede ejecutarse en tus otras computadoras.
Infinitary le envía a esa computadora el historial del proyecto, y el trabajo de cada tarea vuelve para fusionarse en la carpeta del proyecto.

Cuando la app elige la computadora para una tarea, tus directrices permanentes pueden decir cuál toma trabajo, como «haz el trabajo de facturación en la iMac» o «no mientras la estoy usando».
Las lee cuando empieza la tarea, y la tarea espera mientras una directriz mantiene el trabajo nuevo fuera de una computadora por ahora.
Solo sigue una directriz sobre si alguien usa una computadora cuando elige uno de tus propios modelos, no **Jev** ni otro modelo de decisión.
Una computadora con Linux no puede saber si alguien la está usando.
Una tarea que inicias con **Empezar ahora** empieza de todos modos.
Configuración → **Dispositivos** cita la directriz en la fila de cada computadora, y la **Actividad** de la tarea dice qué directriz siguió.
El horario de una computadora es un ajuste propio, descrito arriba; una directriz que menciona horas no lo cambia.
El trabajo que ya está en marcha se queda donde está cuando alguien empieza a usar su computadora.
El horario de la computadora todavía puede moverlo o pausarlo, y una ejecución pesada que lleva 30 minutos en la cola todavía puede moverlo.
Una tarea que pusiste en una computadora o que mantuviste allí se queda, y también una cuya mudanza cancelaste después de que terminó el horario de la computadora.
Cuando una directriz pide algo sobre tus computadoras que nada puede seguir, como cuántas tareas toma una, tu primer oficial te lo dice.

Una computadora también puede hacer trabajo como otro usuario en la computadora donde vive tu primer oficial.
Presiona **+ Como otro usuario** para crear su comando.

Quitar una computadora que hace trabajo trae primero de vuelta su trabajo sin fusionar.

**Reiniciar Infinitary** en la fila de una computadora vuelve a iniciar Infinitary allí, como cerrarlo y abrirlo, sin cambiar nada allí.
Primero se guarda el trabajo de su tripulación, durante un minuto como mucho, y **Reiniciar más tarde** deja el reinicio mientras se guarda.
Una computadora que agregaste por su dirección se reinicia por tu SSH, lo que funciona aunque Infinitary allí esté trabado.
Tu primer oficial también puede reiniciar una cuando se lo pides.

Tu primer oficial sabe a cuáles de tus computadoras llega con tu clave SSH: las que agregaste por su dirección.
Una computadora donde Infinitary tuvo que dejar entrar su propia clave con una contraseña no está entre ellas.
En una de ellas, usa primero acciones de Configuración, como actualizar o reiniciar.
Para un paso que ninguna acción cubre, como leer un registro allí, inicia una tarea en la computadora donde vive, que hace ese único paso por tu SSH y deja todo lo demás allí como está.

Un ordenador Linux vinculado que ejecuta Infinitary desde un paquete puede actualizarse solo si puede ejecutar una copia sin desactivar el aislamiento.
Dispositivos indica entonces que ejecuta su propia copia de Infinitary.
El paquete y el comando `infinitary` conservan la versión instalada. Al quitar el ordenador se borra la copia y se conserva el paquete.
Si el ordenador no puede guardar su propia copia, actualizar el paquete de Ubuntu sigue requiriendo un clic y la contraseña de la cuenta.

## Mantener una computadora despierta mientras trabaja {#keep-a-computer-awake-while-it-works}

Mientras tu tripulación trabaja en una computadora, Infinitary evita que esa computadora se duerma cuando está inactiva, siempre que esté enchufada.
Esto incluye un comando que tu tripulación dejó ejecutándose en segundo plano, hasta que termine.
Con batería duerme como siempre.
La pantalla puede apagarse igualmente, y cerrar la tapa de una laptop la sigue durmiendo.
La fila de cada computadora en Configuración → **Dispositivos** dice qué hace, como **Se mantiene despierta mientras trabaja** o **Duerme como siempre: con batería**, y cita la directriz que lo decidió, si la hubo.
Para cambiarlo, díselo a tu primer oficial, por ejemplo "Deja dormir mi MacBook después de las 10 PM" o "Mantén el Mac mini despierto incluso con batería", y guárdalo como directriz.
Una computadora Linux cuyo escritorio no ofrece una forma de evitar la suspensión, y que no tiene `systemd-inhibit`, no se puede mantener despierta, y su fila lo dice.

## Deja que las ejecuciones pesadas esperen su turno {#let-heavy-runs-wait-their-turn}

Las ejecuciones pesadas de tu tripulación, como instalaciones, compilaciones y conjuntos de pruebas, empiezan de inmediato en cada computadora salvo que actives el **Programador de recursos del sistema** de esa computadora.
Actívalo en Configuración → **Dispositivos**, en **Mientras trabaja** de la fila de esa computadora, y sus ejecuciones pesadas esperan su turno para que conserve suficientes procesadores y memoria.
El registro de la tarea muestra entonces una ejecución que espera su turno, y empieza sola en cuanto hay lugar.
Desactivarlo mientras hay ejecuciones en espera pregunta primero y dice cuántas empiezan de inmediato.
Las ejecuciones que ya están en marcha siguen en marcha en ambos casos.
Tras la actualización que lo añadió, una computadora cuya tripulación tenía ejecuciones en espera o en marcha lo mantuvo activado; las demás empiezan con él desactivado.

Cuando otra computadora puede tomar ese trabajo ahora, no espera durante horas.
Cuando una ejecución lleva 30 minutos esperando, la app pasa su tarea a una computadora que acepta trabajo, está dentro de su horario, no tiene ninguna ejecución pesada y tiene espacio para ella, salvo que hayas elegido o mantenido la computadora de la tarea o que tus directrices digan otra cosa.
Se muda al final de su turno, su ejecución conserva su lugar en la cola, y la **Actividad** de la tarea dice cuánto esperó y adónde fue.

## Espacio en disco en un equipo que ejecuta tareas {#disk-space-on-a-computer-that-runs-work}

Actividad avisa una vez si un disco se va a llenar en dos horas o tiene menos de 20 GiB libres, incluso cuando la tripulación no está trabajando.
Tu primer oficial avisa al tripulante cuya tarea escribe el archivo o te pregunta si la tripulación no puede intervenir.
Una advertencia no impide que se inicien tareas nuevas.
Mientras el disco que guarda el trabajo de una tarea tenga menos de 10 GiB libres, su computadora, si tiene activado el Programador de recursos del sistema, ejecuta una sola ejecución pesada a la vez en ese disco, como una instalación, una compilación o una comprobación, para que un disco pequeño también termine su trabajo; las que ya están en marcha siguen.
El registro de la tarea muestra una ejecución que espera su turno como en espera de espacio en disco, con el espacio libre, y empieza sola en cuanto termina la ejecución anterior o el disco tiene más.
Si quedan menos de 10 GiB libres en una Mac, Infinitary puede pausar un programa de una tarea si su archivo sigue creciendo y llenaría el disco en 30 minutos.
Actividad y el registro de la tarea indican qué programa se pausó. Las demás tareas siguen funcionando, y si el poco espacio libre se mantiene estable, nada se pausa.
El tripulante puede terminar o reanudar el programa. Infinitary nunca lo reanuda automáticamente.

## Mover una tarea a otra computadora {#move-a-task-to-another-computer}

Una tarea iniciada puede pasar a otra computadora que hace trabajo.
Abre su registro y presiona **Mover a una computadora**, y luego elige adónde va.
Conserva su clave, su rama, sus archivos y su registro.
La tarea se mueve cuando su tripulante termina lo que está haciendo; hasta entonces puedes presionar **Cancelar la mudanza**.

Cuando la computadora donde se ejecuta una tarea está apagada o fuera de alcance, **Mover a una computadora** sigue funcionando.
La tarea continúa entonces desde la confirmación más reciente que la computadora donde vive tu primer oficial trajo de ella.
Antes de moverla, una línea debajo de las computadoras nombra esa confirmación, dice hace cuánto se trajo y enumera lo que se queda en la otra computadora: las confirmaciones posteriores a esa, las ediciones sin confirmar, los archivos que git no sigue y los archivos de sus carpetas de tarea allí.
Presiona **Mover sin eso** para seguir con la misma tarea, sus tarjetas y su rama en la computadora que elijas, en una conversación nueva a la que se le dice qué puede faltar.
Una mudanza que esperaba al tripulante de la tarea cuando esa computadora quedó fuera de alcance ofrece **Mover sin eso** junto a **Cancelar la mudanza**, y también una cuya computadora sigue conectada pero no ha respondido nada durante 15 minutos.
Cuando la otra computadora vuelve, deja de trabajar en la tarea y guarda su trabajo sin fusionar en la computadora donde vive tu primer oficial.

## Archivos en otra computadora {#files-on-another-computer}

Un tripulante puede copiar un archivo de otra de tus computadoras a su tarea, para leerlo.
Solo lee: no se escribe nada en otra computadora.
Cada copia agrega una línea a la Actividad de la tarea, que nombra el archivo y la computadora de la que vino.

## Mudar a tu primer oficial {#move-your-first-mate}

Puedes mudar a tu primer oficial, guardar una copia o elegir entre dos primeros oficiales sin abrir una ventana en la computadora donde vive tu primer oficial.
Puedes mudarlo a la computadora que usas si hace trabajo. Tu ventana sigue a tu primer oficial después de la mudanza.
Activa **Ejecuta a tu primer oficial** en la fila de una computadora que hace trabajo para mudar a tu primer oficial ahí.
Primero una lista muestra cualquier cosa que lo impida, y solo **Mudar ahora** empieza la mudanza.
La lista también comprueba que tus otros dispositivos podrían llegar a tu primer oficial allí: esa computadora escucha un momento en cada dirección que les daría, y la computadora donde vive tu primer oficial la llama ahí.
Con Tailscale integrado activado allí, también escucha en Tailscale, y la computadora donde vive tu primer oficial prueba esa dirección a través de su propio Tailscale integrado; cuando una dirección responde, la lista la nombra y dice si respondió por Tailscale.
Cuando ninguna responde, la lista nombra cada dirección y el motivo, y **Mudar ahora** queda desactivado; si el firewall de esa computadora puede impedir la entrada de tus dispositivos, la lista muestra el comando que los deja entrar.
Si sabes de otra dirección para esa computadora, como un puerto redirigido, elige **Indicar otra dirección**, escríbela y selecciona **Comprobar**.
Si la nueva computadora responde en esa dirección, tus dispositivos la prueban primero después de la mudanza.
En un Mac donde macOS no ha dejado que Infinitary use tu red local, la lista lo dice y nombra dónde permitirlo: Configuración del Sistema › Privacidad y seguridad › Red local.
Tus otras computadoras, ventanas y teléfonos conectados también la llaman, cada uno a través de su propio Tailscale integrado cuando está activado, y la lista nombra los que llegaron; uno que no pudo aparece como aviso con cada dirección que probó, y **Mudar ahora** sigue disponible, ya que quizá llegues a tu primer oficial de otra forma después de la mudanza.
La lista también ofrece **Iniciar el primer oficial al iniciar sesión en Mac mini**, con el nombre de esa computadora, y está activado a menos que lo desmarques.
Cuando tu primer oficial llega, Actividad dice si se inicia ahí al iniciar sesión; puedes cambiarlo después con **Abrir al iniciar sesión** en Configuración → **General** en cualquier ventana desde la que controles a tu primer oficial.
Una vez que se ejecuta ahí, esa computadora puede controlar y ejecutar a tu primer oficial.
La computadora que dejó sigue aceptando trabajo, y mantiene **Puede controlar a tu primer oficial** y **Puede ejecutar a tu primer oficial** activados, a menos que hayas desactivado uno de ellos para empezar la mudanza.
Conserva las suscripciones y los demás inicios de sesión que tu primer oficial tenía allí, así que acepta trabajo sin pedirte que vuelvas a iniciar sesión.
Para llevar tus [Secretos](/es/secrets/#when-your-first-mate-moves), confirma en la computadora que deja tu primer oficial o en la Mac o PC con Windows que usas si puede aprobar. En la nueva computadora, inicia sesión solo en las suscripciones que le faltan.
Lo que esa computadora ya ejecutaba para ti pasa a ser de tu primer oficial: sus suscripciones, sus otros inicios de sesión y sus tareas, así que sigue siendo una sola computadora en tu lista.
Si tu primer oficial se mudó ahí con una versión anterior, hace lo mismo la primera vez que se inicia después de una actualización, y Actividad lo dice una vez; si no puede, la fila de esa computadora en Configuración → **Dispositivos** lo dice, su trabajo sigue funcionando como antes y tu primer oficial lo vuelve a intentar después de su próxima actualización.
Cuando a una computadora le falta el espacio en disco que necesita la mudanza, **Buscar espacio para liberar** bajo esa línea le pide a tu primer oficial que revise ahí; su tarjeta lista lo que se puede quitar, y no se borra nada que no elijas.

## Guardar una copia en otra computadora {#keep-a-copy-on-another-computer}

Una computadora que hace trabajo puede guardar una copia en vivo del registro de tu primer oficial.
Si luego se pierde la computadora donde vive tu primer oficial, o queda fuera de alcance mucho tiempo, esa computadora puede [tomar el relevo](#take-over).

1. En cualquier ventana que controle a tu primer oficial, abre Configuración → **Dispositivos** y elige la computadora que guardará la copia.
2. Activa **Puede ejecutar a tu primer oficial** en su fila.

Hace una copia completa, y luego cada cambio que guarda tu primer oficial.
Bajo ese interruptor, su fila dice en qué punto está la copia, como **Copia al día** o **Copia poniéndose al día · 3 cambios**, y mientras está fuera de alcance, **Copia de** una hora.
Puedes guardar una copia en más de una computadora.

La copia contiene las tareas, tarjetas, conversación, conocimiento y automatizaciones de tu primer oficial.
Esa computadora nunca la abre hasta que toma el relevo.
Por sí sola, la copia no contiene ninguno de tus proyectos, inicios de sesión ni Secretos:

- Cuando toma el relevo, cada proyecto se vuelve a clonar desde donde se aloja.
  Un proyecto que solo se guardaba en la computadora perdida empieza vacío ahí.
- **Listo para tomar el relevo**, bajo el interruptor, enumera lo que esa computadora todavía necesitaría, como un inicio de sesión propio en cada suscripción que usa tu primer oficial, y en el sitio donde se alojan tus proyectos.
  Un botón para cada uno, como **Iniciar sesión en GitHub allí**, empieza ese inicio de sesión desde esta ventana.
- **Guardar los Secretos allí**, en la misma lista, guarda tus Secretos con la copia cuando confirmas en esa misma computadora.
  Consulta [Secretos](/es/secrets/#when-your-first-mate-moves).

Desactivar **Puede ejecutar a tu primer oficial**, o **Dejar de guardar una copia** en esa lista, la termina, y esa computadora elimina su copia cuando está al alcance.

Antes de una fusión, una inserción o un uso de un secreto, tu primer oficial espera hasta que cada copia al alcance tenga todos los cambios hasta ese momento.
Una computadora que toma el relevo sabe entonces lo que ya se hizo, y no lo vuelve a hacer.

## Tomar el relevo {#take-over}

Mientras la computadora que ejecuta a tu primer oficial está fuera de alcance, una computadora que puede ejecutar a tu primer oficial puede tomar el relevo: tu primer oficial empieza ahí desde su copia.
Nada toma el relevo por sí solo, y ningún temporizador lo decide: solo tu clic.

Abre Infinitary en una computadora que puede ejecutar a tu primer oficial, y abre Configuración → **Dispositivos**.
Si esa computadora no puede controlar a tu primer oficial, **Tomar el relevo** aparece en el centro de su ventana en su lugar.
Si su ventana muestra otro primer oficial, **Tomar el relevo** aparece en la fila del primer oficial que no puede controlar, en el menú de arriba de la ventana y en Configuración → **Dispositivos**.
En **Controlando**, **Tomar el relevo** dice de cuándo es esta copia, y si la computadora de tu primer oficial dijo que iba a entrar en reposo o que Infinitary se cerró ahí.
También enumera cada otra copia, marcada como **puede ser más reciente** cuando puede tener más cambios.
Si hay una copia más reciente al alcance, la computadora que estás usando la trae primero.

1. Presiona **Tomar el relevo**.
2. Presiona **Tomar el relevo** otra vez para confirmar, o **Quedarse** para dejar las cosas como están.
3. En una Mac, confirma con Touch ID o tu contraseña; en una PC con Windows, con Windows Hello o tu contraseña de Windows.

Tu primer oficial empieza entonces en la computadora que estás usando, que ahora ejecuta a tu primer oficial.
Tus otras computadoras y tu teléfono la encuentran ahí por sí solos, sin un enlace nuevo.
Una tarjeta ahí pide cada inicio de sesión que le falta, y vuelves a agregar tus Secretos a menos que los guardara.

Tu teléfono también puede pedirle a una computadora que tome el relevo.
Mientras la computadora donde vive tu primer oficial está fuera de alcance, toca la línea debajo de la barra superior del teléfono que lo dice, o abre Configuración en el teléfono y toca el nombre de esa computadora.
Ahí se ofrece **Tomar el relevo** para cada computadora que puede ejecutar a tu primer oficial, y luego se pide Face ID o tu código.

### Si la computadora perdida vuelve {#if-the-lost-computer-comes-back}

Cuando la computadora que se perdió vuelve, deja de ejecutar a tu primer oficial y guarda una copia en su lugar.
En **Relevado**, su Configuración → **Dispositivos** enumera lo que guardó después de la copia, que nunca llegó a tu primer oficial.
Apartó ese registro, y nada vuelve a abrirlo.
Para liberar su espacio, elimínalo en **Copias antiguas de una mudanza**, en Configuración → **General**.

Si dos computadoras dicen que ejecutan a tu primer oficial, Configuración → **Dispositivos** pregunta en **Dos primeros oficiales**: **Conservar este**, o conservar el otro.
En otra ventana, cada botón indica el nombre de la computadora que conservarás.
Las fusiones, las inserciones y los usos de un secreto esperan hasta que elijas, y el que no conservas deja de ejecutar a tu primer oficial y guarda una copia del otro.

## Cómo se encuentran las computadoras {#how-computers-find-each-other}

En la computadora donde vive tu primer oficial, Configuración → **Dispositivos** muestra **Cómo encuentran esta computadora otros dispositivos**: **En esta red** y **En tu red privada**.
**Por internet** dice «Nunca. Infinitary no abre esta computadora a internet».
Para controlar a tu primer oficial desde otro lugar, pon las dos computadoras en la misma red privada.

### Llegar a tu primer oficial en otra dirección {#reach-your-first-mate-at-another-address}

Una computadora puede pasar uno de sus puertos a otro, como una PC con Windows a un sistema Linux que ejecuta.
Tu primer oficial responde entonces en una dirección que su propia computadora no conoce.
En una computadora que lo controla, mientras está fuera de alcance, abre Configuración → **Dispositivos** y pulsa **Llegar a … en otra dirección** bajo su fila.
Escribe la dirección, o la dirección y el puerto, y pulsa **Probar**.
Infinitary guarda la dirección solo si tu primer oficial responde allí con su propia clave, y entonces se conecta allí.
Tu primer oficial ofrece entonces esa dirección a tus otros dispositivos después de las suyas, en **Direcciones que dieron tus dispositivos**, donde **Quitar** la quita.

## Tailscale integrado {#built-in-tailscale}

También puedes unir directamente a tu red de Tailscale una computadora con Infinitary sin instalar la app independiente de Tailscale en ella. Abre **Ajustes → Dispositivos**, activa **Tailscale** e inicia sesión en la página de Tailscale. Desde la computadora donde vive tu primer oficial o cualquier computadora de control, también puedes activar Tailscale integrado, iniciar sesión y cerrar sesión en la fila de cada computadora conectada en **Ajustes → Dispositivos**.
En una computadora que controla a tu primer oficial, el interruptor de la computadora que estás usando está en su propia fila de **Tus dispositivos**, con el título **Tailscale en esta computadora**. Sigue ahí mientras la computadora donde vive tu primer oficial está fuera de alcance, solo en esa fila.

**Tus dispositivos** muestra cuáles de tus dispositivos están en Tailscale. Cada línea entre dos dispositivos dice **Sin Tailscale** en naranja cuando uno de los dos extremos no está en Tailscale, y la barra cuenta cuántos de tus dispositivos lo están. Una computadora que no está en Tailscale dice en su fila que, desde otra red, no puede llegar a la computadora donde vive tu primer oficial. Una computadora con la app independiente de Tailscale cuenta como conectada. Un iPhone o iPad dice si está en Tailscale, en Infinitary o a través de la app de Tailscale, y uno que no lo está dice en su fila que lo actives allí en Infinitary, en **Configuración → Dispositivos**. Un teléfono con una versión anterior de Infinitary nunca avisa por sí solo.

Mientras Tailscale integrado está activo, la computadora aparece en tu tailnet como `infinitary-<computer>`, los nuevos enlaces de vinculación incluyen su dirección de Tailscale y una computadora de control o de trabajo con Tailscale integrado activado se conecta directamente desde su propio dispositivo cuando las direcciones locales no responden. El acceso sigue exigiendo la vinculación de Infinitary y las claves fijadas; el nombre de Tailscale solo se muestra como referencia.

Tailscale solo ve que la computadora está en línea en tu tailnet y retransmite paquetes WireGuard cifrados cuando no es posible la conexión directa; nunca ve tus tareas, mensajes, archivos ni claves, y el envío de registros de Tailscale está excluido en la compilación.

Consulta también [iPhone y iPad](/es/iphone-and-ipad/) y [Solución de problemas](/es/troubleshooting/).
