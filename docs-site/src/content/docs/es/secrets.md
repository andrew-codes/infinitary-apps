---
title: Secretos
description: Guarda las contraseñas y claves que necesita tu tripulación, permite cada uso en una tarjeta y mira qué las usó.
---

Secretos guarda las contraseñas y claves que tu tripulación necesita para su trabajo, como la clave que publica tu sitio web.
Un tripulante usa un secreto por su nombre, y solo después de que permites ese uso.
Cada valor va directamente a Secretos en tu computadora: ni el primer oficial ni la tripulación lo reciben, y se queda oculto salvo que lo copies tú mismo.

<img class="picture-dark" src="/pictures/secrets-dark.webp" alt="Configuración, sección Secretos: tres secretos protegidos, la clave de correo del boletín para Production, la contraseña de la base de datos de la tienda para Staging y la clave del servicio del tiempo para Personal, ninguno usado todavía, la fila de la contraseña de la base de datos de la tienda abierta en Uso por la tripulación, con Te pregunta elegida junto a Siempre permitida, y en Copy value, Replace y Forget, con Search secrets, Add secret, Move from another tool y Access, history &amp; recovery, y una lista Signed-in sites vacía debajo." width="1186" height="667" />
<img class="picture-light" src="/pictures/secrets-light.webp" alt="Configuración, sección Secretos: tres secretos protegidos, la clave de correo del boletín para Production, la contraseña de la base de datos de la tienda para Staging y la clave del servicio del tiempo para Personal, ninguno usado todavía, la fila de la contraseña de la base de datos de la tienda abierta en Uso por la tripulación, con Te pregunta elegida junto a Siempre permitida, y en Copy value, Replace y Forget, con Search secrets, Add secret, Move from another tool y Access, history &amp; recovery, y una lista Signed-in sites vacía debajo." width="1186" height="667" />

## Dónde viven tus secretos {#where-your-secrets-live}

Abre **Configuración** y luego **Secretos**, o busca **Abrir Secretos** en la búsqueda de comandos.

**Secretos protegidos** enumera cada secreto por su nombre y su lugar, y dice qué tarea lo usó por última vez, y cuándo.
**Buscar secretos** encuentra uno por su nombre, su lugar o la tarea que lo usó por última vez.

Cuando tu primer oficial vive en una Mac, la línea debajo de la lista dice allí «Se guardan en esta computadora. Tu tripulación los usa pero nunca los ve, salvo que copies uno».
En una computadora que lo controla, la línea nombra esa Mac en su lugar, como «Se guardan en Mac mini, donde vive tu primer oficial. Tu tripulación los usa pero nunca los ve».
En Linux y Windows, dice que tu tripulación solo los usa con tu aprobación, pero que cualquier programa que ejecutes puede alcanzarlos mientras el almacén de secretos de tu sistema esté desbloqueado.

En Linux sin pantalla o después de arrancar con el llavero bloqueado, Infinitary usa el TPM del ordenador si está disponible una vez que desbloqueas el llavero.
Si el ordenador usa el TPM sin un almacén de secretos, no guarda una copia en el llavero.
El TPM abre Secretos al arrancar.
Desde entonces, los programas que se ejecutan con tu cuenta pueden leerlos.
Cifra el disco para protegerlos si alguien se lleva el ordenador.
systemd 250–255: Los demás miembros del grupo tss también pueden abrirlos.

En Ubuntu 24.04, por ejemplo, la tarjeta de reinicio puede ofrecerte `sudo usermod -aG tss` seguido del nombre de tu cuenta.
Esto da a tu cuenta acceso a todo el TPM.
Elige **Ejecutar por SSH** desde una computadora que controle a tu primer oficial, o elige **Copiar línea**, ejecuta el comando y elige **Lo ejecuté por mi cuenta**.
Si el comando se ejecuta correctamente, reinicia la computadora Linux y desbloquea el llavero una vez para que el TPM pueda abrir Secretos en los siguientes reinicios.
Si la tarjeta indica que faltan paquetes, instálalos primero.

Los secretos se quedan en la computadora donde vive tu primer oficial.
En una computadora que controla a tu primer oficial desde otro lugar, **Configuración** y luego **Secretos** muestra los mismos secretos.
Ahí puedes agregar, reemplazar y olvidar un secreto, terminar un acceso, revisar o cancelar una petición en espera, y exportar o eliminar el **Historial de uso**.
Para desbloquear KWallet o KeePassXC, aún debes usar la pantalla de la computadora donde se ejecutan.
Si el almacén de secretos de tu primer oficial es GNOME Keyring en Linux, también puedes desbloquearlo o configurarlo desde allí ([Cuando Secretos no se abre](#when-secrets-cannot-open)).
Puedes [configurar tu primer dispositivo de aprobación](#when-your-computer-cannot-confirm-you) desde cualquier computadora que controle a tu primer oficial, incluso con Linux.
Una Mac o una PC con Windows configurada para aprobar también ofrece **Copiar valor**, **Copia de seguridad y restauración** y **Empezar de nuevo**.
Una ventana enlazada de una Mac o una PC con Windows ya configurada para aprobar te permite quitar una decisión guardada o detener las aprobaciones de un dispositivo con Touch ID, la contraseña o Windows Hello de esa computadora.
Los cambios en secretos, accesos e historial de uso aparecen en **Actividad** con el nombre de la computadora.

## Guardar un secreto {#keep-a-secret}

1. Elige **Agregar secreto**.
2. Dale un **Nombre**, como «Despliegue del sitio web».
3. Pega el valor en **Valor del secreto**.
4. Si guardas dos secretos con el mismo nombre, distínguelos con **Lugar (opcional)**, como staging o production.
5. Deja **Uso por la tripulación** en **Te pregunta**, o elige **Siempre permitida** para que la tripulación pueda usarlo sin tarjeta ([Siempre permitida](#always-allowed)).
6. Elige **Guardar secreto**.

El valor se queda oculto después de guardarlo.
Solo lo recibe un uso que permitas, salvo que lo copies tú mismo.
Abre la fila de un secreto para [copiar su valor](#copy-a-value), **Reemplazarlo** u **Olvidarlo**.
Olvidar lo quita de la computadora donde vive tu primer oficial, pero no desactiva la clave donde se creó.

### Cuando un tripulante necesita uno que no has guardado {#when-a-crewmate-needs-one-you-have-not-kept}

Un tripulante que necesita un secreto que no has guardado lo pide por su nombre, nunca por su valor.
Infinitary pone entonces su propia tarjeta, como «¿Añadir Despliegue del sitio web a Secretos?», con el motivo del tripulante en sus propias palabras.
Cuando tienes que crear o encontrar el secreto tú mismo, la tarjeta también muestra **Cómo conseguirlo**: los pasos, nombres o lugares que el tripulante preparó para este caso, y una línea que dice quién los escribió.
Revisa cada dirección que muestra antes de iniciar sesión ahí.

Escribe o pega cada valor en el campo oculto que Infinitary dibuja en la tarjeta, y luego elige **Guardar secreto**.
**No guardar** no guarda nada.
El tripulante recibe el nombre del secreto, nunca su valor, y cada uso sigue preguntándote.

Escribe un secreto solo en un campo que dibuje Infinitary, nunca en el campo de respuesta de una tarjeta ni en tu cuadro de mensaje.

## Copiar un valor {#copy-a-value}

Cuando necesitas tú mismo un valor, por ejemplo para pegar una clave en un sitio web, abre la fila del secreto y elige **Copiar valor**.
En la computadora del primer oficial, macOS acepta Touch ID o tu contraseña, Linux solicita tu contraseña y Windows acepta Windows Hello o tu contraseña de Windows.
En una computadora vinculada configurada para aprobar, usa Touch ID en una Mac o Windows Hello en una PC. La contraseña por sí sola no autoriza esa copia.

El valor va solo al portapapeles de la computadora en la que confirmaste la copia.
En una Mac y en Windows, no viaja a tus otros dispositivos.
En Linux, una herramienta de historial del portapapeles podría conservarlo de todos modos, y la fila lo dice.

La fila dice entonces «Copiado. Sale del portapapeles a las» y una hora, 90 segundos después de la copia.
Infinitary lo borra entonces, o cuando eliges **Borrar ahora**, o cuando sales de Infinitary.
Si desde entonces copiaste otra cosa, deja tu portapapeles como está.

En la computadora del primer oficial, la fila del secreto y el [Historial de uso](#use-history-and-backups) muestran **Copiado por ti**. En una Mac o una PC con Windows vinculada, la fila muestra cuándo autorizaste la copia y el historial indica qué computadora la autorizó, no si el valor llegó a su portapapeles.
Si tu computadora no puede confirmar que eres tú, el botón está desactivado y la fila dice por qué.

Tu primer oficial nunca copia un valor.
Pídele uno, y te trae una tarjeta, como «Abrir Despliegue del sitio web en Secretos», cuyo botón **Abrir Secretos** te abre la fila de ese secreto.

## Permitir un uso {#allow-a-use}

Cuando un tripulante quiere usar un secreto, Infinitary pone una tarjeta, como «¿Dar la clave de App Store Connect a python3?», con la tarea que lo pidió encima del título.
La tarjeta dice exactamente qué lo recibiría:

- **Secreto**: cada secreto, y el nombre con el que lo recibe el programa.
- **Ejecuta**: el comando exacto.
- **Se ejecuta en**: el contenedor propio de la tarea, cuando sus comandos [se ejecutan en uno](/es/projects/#working-copies).
  El programa se inicia ahí, y el secreto no queda protegido de los demás programas de ese contenedor mientras se ejecuta.
- **Motivo del tripulante**: el motivo del tripulante, con sus propias palabras.

**Todo lo que se comprobó** enumera lo que Infinitary comprobó sobre el programa, y lo que no pudo comprobar.
Luego elige:

- **Solo esta vez** da el secreto solo a esta ejecución.
- **Permitir para esta tarea** lo da a esta ejecución, y deja que cualquier programa de esa tarea vuelva a usar los mismos secretos hasta que la tarea se cierre, con cualquier argumento o script.
  Se mantiene aunque Infinitary se reinicie, hasta que la tarea se cierra, reemplazas el secreto o pulsas **Terminar acceso** en la fila del secreto en Configuración → Secretos.
  Solo se ofrece para la tarea de un tripulante, y nunca para un secreto configurado para preguntar cada vez.
  También puedes elegirlo en un teléfono, Mac o PC con Windows que aprueba usos de secretos, para que una serie de ejecuciones de una tarea te pregunte una sola vez.
  Cuando el programa se ejecuta en otra computadora que ejecuta trabajo, cubre solo las ejecuciones de esa tarea en esa computadora, y la línea junto al botón nombra la computadora.
- **Permitir siempre** lo da a esta ejecución y pone cada secreto de la tarjeta en [Siempre permitida](#always-allowed): cualquier programa, cualquier tarea, cualquiera de tus computadoras, hasta que lo desactives en Configuración.
  Solo se ofrece en Infinitary en la computadora donde vive tu primer oficial.
- **Ahora no** lo rechaza, y la próxima ejecución vuelve a preguntar.

Una línea encima de los botones dice hasta dónde llega cada uno.

Cada permiso te pide confirmar primero: en una Mac con Touch ID o tu contraseña, en Linux con tu contraseña, y en Windows con Windows Hello o tu contraseña de Windows.
Donde Windows Hello está configurado, Windows te pide tu cara, tu huella o tu PIN en lugar de tu contraseña.
Lo que recibe un secreto puede guardarlo.
Cuando el motivo del tripulante nombra una prueba, como probar una llamada de voz, permitir también le da a esa tarea tu sí para la prueba hasta que la tarea termine, así que el tripulante te pregunta solo en esta tarjeta.
Permitir nunca aprueba nada más, como desplegar o enviar algo.
El tripulante se entera de cuándo empieza su programa, para seguir trabajando, y de si la ejecución terminó, nunca de lo que imprimió.
Una petición te espera mientras su tarea siga abierta, así que puedes responderla horas después.
Si mientras tanto cambió algo que usaría, como el programa o el secreto, Infinitary no ejecuta nada y el tripulante vuelve a preguntar.
Un tripulante que vuelve a pedir el mismo programa con los mismos secretos actualiza su ejecución en espera en lugar de añadir otra.
Si Infinitary se cierra mientras una petición espera o su programa se ejecuta, el tripulante se entera de cómo terminó cuando Infinitary vuelve a abrirse.

Mientras una petición espera, Configuración → Secretos la muestra arriba, con **Revisar la petición** para abrir su tarjeta.

### Cuando esperan varias ejecuciones {#when-several-runs-wait}

Cuando los tripulantes piden varias ejecuciones a la vez, de una tarea o de muchas, una sola tarjeta muestra cada ejecución en una fila, con la tarea que la pidió.
Cada fila viene marcada, y el número encima de los botones dice cuántas estás permitiendo; desmarca la ejecución que no quieras.
Una sola confirmación permite cada ejecución marcada, cada una exactamente como la muestra su fila, y una ejecución desmarcada se rechaza, y su tripulante se entera.
**Permitir para cada tarea** y **Permitir siempre** aparecen solo cuando todas las ejecuciones de la tarjeta podrían tenerlos.
**Permitir siempre** pone en Siempre permitida cada secreto que nombran las ejecuciones marcadas.
Una ejecución que pide mientras la tarjeta está a la vista se suma a ella, y pulsar la tarjeta tal como estaba antes no hace nada, así que vuelve a leerla y elige.
Una petición que Infinitary hace para sí mismo, no para un tripulante, conserva una tarjeta propia.
Un teléfono, una Mac o una PC con Windows que aprueba por la computadora donde vive tu primer oficial permite todas las ejecuciones marcadas con una pulsación y una confirmación en ella, como Face ID, Touch ID o Windows Hello, para esta vez o para cada tarea.
Uno con una versión anterior de Infinitary permite una ejecución marcada por cada pulsación.

### Cuando una conexión necesita uno {#when-a-connection-needs-one}

Un servidor MCP que ejecuta un programa puede necesitar una clave que ya guardas en Secretos.
Pide a tu primer oficial que se la dé: Infinitary muestra una tarjeta con el secreto, la conexión, su programa y la variable en la que llega la clave.
**Permitir** te pide confirmar una vez, y desde entonces la conexión recibe la clave en cada inicio sin más preguntas.
Lo que tenías allí en Permitir siempre se mantiene, y puedes añadir un servidor nuevo con la misma pulsación.
Si el programa no se inicia con la clave, nada cambia.
La conexión guarda su propia copia: **Reemplazar** la actualiza también allí, mientras que **Olvidar** la deja allí hasta que elimines la conexión.

### Cuando otro servicio necesita uno {#when-another-service-needs-one}

Tu primer oficial también puede dar un secreto guardado a cualquier otra cosa de Configuración que pida una clave, así que nunca tienes que pegarla allí:

- un servicio de **Búsqueda web**, Gemini en **Voz en vivo**, un modelo de decisiones y los **Informes de uso**
- el bot de Discord, tu propio cliente de Google y tu propia aplicación para un servidor MCP
- un sitio que aloja código, como GitLab, y una API personalizada

La tarjeta nombra el secreto, qué lo recibe y cada dirección a la que se envía la clave.
**Permitir** te pide confirmar una vez; después Infinitary prueba la clave allí y guarda una copia solo si funciona.
La copia se usa sin más preguntas hasta que la quites en Configuración.
Google y un servidor MCP te siguen pidiendo iniciar sesión en tu navegador después.
**Reemplazar** actualiza la copia también allí, mientras que **Olvidar** la deja allí y dice dónde.
Todavía puedes escribir tú una clave en Configuración.

## Decisiones guardadas {#saved-decisions}

Abre **Acceso, historial y recuperación** debajo de la lista de secretos, y luego **Decisiones guardadas**.
Cada decisión que guardaste con **Permitir siempre** en una versión anterior de Infinitary aparece como una frase, y sigue cubriendo solo esa ejecución exacta.
**Permitir siempre** ya no guarda decisiones nuevas: pone los secretos en [Siempre permitida](#always-allowed).
Aquí puedes **Quitar** una: tu computadora te pide confirmar, y la tripulación vuelve a preguntarte antes de su próximo uso.

## Siempre permitida {#always-allowed}

Cada secreto está en **Te pregunta**, como empieza, o en **Siempre permitida**.
Un secreto en **Siempre permitida** lo usa sin tarjeta cualquier programa que ejecute tu tripulación, en cualquier tarea y en cualquiera de tus computadoras.
Conviene para una clave cuyo proveedor limita lo que puede gastar, como una clave de API con un límite de uso, donde aprobar cada uso solo te frena.
Lo que la recibe puede guardarla o enviarla, así que elige esto solo para una clave con límite de gasto en su proveedor.

Abre la fila del secreto en Configuración → **Secretos** y pulsa **Siempre permitida** junto a **Uso por la tripulación**: la fila dice qué riesgo supone, y cuando eliges **Permitir siempre** tu computadora te pide confirmar.
Su fila muestra entonces «Siempre permitida» antes de su último uso y mantiene esa advertencia bajo la opción.
Pulsa **Te pregunta** para volver atrás: la fila pregunta «¿Preguntar antes de usarlo?», y luego tu computadora te pide confirmar.
En un Mac o PC con Windows vinculado que aprueba usos de secretos también puedes activar o desactivar esta opción, quitar una decisión guardada o detener las aprobaciones.

Un uso con varios secretos se ejecuta sin tarjeta solo cuando todos están en Siempre permitida.
Siempre permitida es tu sí a que la tripulación use el secreto y a lo que gaste; cualquier otra cosa que haga la ejecución, como enviar, desplegar o publicar, sigue preguntando.
**Historial de uso** marca cada uso así con «Permitido por tu configuración».
**Copiar valor** sigue pidiéndote confirmar cada vez.
Reemplazar el secreto mantiene la opción, y olvidarlo la quita.
Tu organización puede desactivar Siempre permitida; entonces cada secreto vuelve a preguntar, y la opción regresa cuando se levanta la política ([Administrar Infinitary en tu organización](/es/manage-in-your-organization/)).

## Aprobar desde tu teléfono {#approve-from-your-phone}

Puedes permitir un uso desde tu iPhone o iPad mientras estás lejos de tu computadora.

1. En Configuración → **Dispositivos**, activa **Aprueba usos de secretos** en la fila de tu teléfono.
2. Abre Infinitary en el teléfono, que entonces muestra su código.
3. Elige **Comparar códigos**, y comprueba que el código de la tarjeta de tu computadora coincide con el de la Configuración del teléfono → **Este teléfono** → **Aprobaciones de Secretos**.
4. Elige **Confirmar y permitir** en tu computadora, que te pide confirmar.

A partir de entonces, la tarjeta de una petición en el teléfono ofrece **Solo esta vez** y **Ahora no**, y **Permitir para esta tarea** cuando la tarjeta lo ofrece.
Cada permiso pide Face ID, Touch ID o el código del teléfono.
Puedes permitir el uso siempre o durante 10 minutos y confirmar en el Mac o PC con Windows que aprueba los usos, aunque la computadora de tu primer oficial no tenga pantalla.
Una Mac que controla a tu primer oficial desde otro lugar también puede aprobar usos, configurada de la misma forma desde su fila.
También puede hacerlo una PC con Windows, con Windows Hello en cada permiso.
Si Windows Hello no está configurado en esa PC, su fila indica que primero lo configures allí; tu contraseña de Windows nunca aprueba en su lugar.

Para dejar de hacerlo, desactiva el interruptor, o elige **Dejar de aprobar** en **Dispositivos que aprueban**, en **Acceso, historial y recuperación**.

## Traer secretos de otra herramienta {#move-secrets-from-another-tool}

Si guardas secretos en otra herramienta, como Automic Vault, un archivo .env o el Llavero de tu Mac, un tripulante puede traerlos a Secretos sin ver ningún valor.

1. Elige **Traer de otra herramienta** en Configuración → Secretos, o **Traer secretos de otra herramienta** en la búsqueda de comandos.
2. Tu cuadro de mensaje empieza la petición a tu primer oficial; nombra la herramienta y envíala.
3. El tripulante pone una tarjeta, como «¿Traer 3 secretos de Automic Vault?», que nombra el comando que ejecuta o el archivo que lee, y por qué.
4. Marca cada secreto que quieras guardar, y luego elige **Traer a Secretos**, o **No traer**.

Infinitary ejecuta el comando o lee el archivo por sí mismo, y solo guarda lo que marcas.
Para un archivo como un .env, **Leerlo** enumera primero los nombres que contiene.
El tripulante recibe nombres, nunca un valor, y la copia de la otra herramienta se queda como está.
Puedes elegirlos en la ventana de Infinitary de la computadora donde vive tu primer oficial, o en la tarjeta de tu iPhone o iPad.
Cuando el comando necesita una clave que guarda Secretos, como la clave de desbloqueo de tu bóveda, **Traer a Secretos** te pide confirmar donde lo eliges, como lo hace un permiso: un teléfono, un Mac o una PC con Windows necesita tener activado **Aprueba usos de secretos** primero.

Si la herramienta está en otra de tus computadoras que hacen trabajo, nombra esa computadora en tu petición, y un tripulante que trabaja allí trae los secretos desde ella.
La tarjeta sigue apareciendo en la computadora donde vive tu primer oficial, con una línea **En la computadora** que nombra la computadora donde se ejecuta el comando.
Cuando eliges **Traer a Secretos**, esa computadora ejecuta el comando y envía solo los secretos que marcaste, una vez, por la conexión entre tus computadoras.
**Leerlo** envía una vez cada valor que contiene el archivo, para que la tarjeta pueda enumerar sus nombres, y Secretos sigue guardando solo lo que marcas.
Cuando ese comando necesita una clave que guarda Secretos, lo confirmas de la misma manera, e Infinitary envía la clave a esa computadora solo para esa ejecución.

## Traer una clave de un sitio web {#move-a-key-from-a-website}

Cuando creas una clave nueva en un sitio del navegador de una tarea, el tripulante ve que la página muestra una clave, nunca la clave en sí.
Puede poner una tarjeta que trae la clave a Secretos, así que no copias nada.

1. Lee la tarjeta: nombra el sitio, la página, las palabras junto a la clave, el nombre con que se guarda y por qué.
2. Elige **Traer a Secretos**, o **No traer**.

Cuando eliges, Infinitary vuelve a leer la clave de la página, y no guarda nada si la página cambió.
El tripulante recibe el nombre de la clave, nunca la clave.
El texto escrito en una página, como un número de tarjeta, un código o una contraseña, nunca se trae así.
Cuando un sitio solo da su clave con su propio botón Copiar o dentro de un cuadro de texto, el tripulante te pide en una tarjeta que la pegues en Secretos.

## Claves de tus integraciones {#keys-for-your-integrations}

Cuando inicias sesión en Google, GitHub, GitLab, Bitbucket o en un servidor MCP, o agregas un servidor MCP con claves, en Configuración → **Integraciones**, Infinitary guarda esas claves en Secretos.
También guarda el secreto del cliente de Google que configuras ahí.
Secretos las enumera con **Gestionar en Integraciones** en lugar de Reemplazar y Olvidar.
La clave de un servidor también ofrece **Copiar valor**; la entrada de un inicio de sesión, no.
Infinitary las usa sin preguntar, porque iniciar sesión, o agregar el servidor con sus claves, fue tu consentimiento.
Tu tripulación no puede verlas ni pedir usarlas.
Cierra sesión, o quita el servidor, en Integraciones para olvidarlas.
Consulta [Integraciones](/es/integrations/).

## Historial de uso y copias de seguridad {#use-history-and-backups}

**Historial de uso** enumera cada uso: qué secretos, el motivo, el programa, cómo se permitió y cómo terminó, nunca un valor.
Cuando la ejecución de un tripulante falla por un motivo que Infinitary puede identificar, como un archivo que necesita y que su copia dejó fuera, la fila también dice ese motivo, nunca la salida de la ejecución.
Los usos que la app hace por su cuenta con una clave o un inicio de sesión que le diste, como **Búsqueda web** o un modelo de decisión, muestran sus diez más recientes uno por uno y cuentan los anteriores en una línea por día, con cómo terminaron.
Se queda hasta que lo eliminas, con **Exportar historial** y **Eliminar historial**.

**Copia de seguridad y restauración** tiene **Guardar copia de seguridad cifrada**, que guarda una copia cifrada y una clave de recuperación aparte.
Guárdalas por separado: cualquiera que tenga las dos puede leer los valores guardados, y la clave no se puede restablecer.
En una Mac o una PC con Windows configurada para aprobar, elige ambos archivos y confirma en esa computadora. La copia de seguridad se queda donde la guardas.
**Restaurar desde una copia de seguridad** reemplaza tus valores guardados, y borra las decisiones guardadas, Siempre permitida, las aprobaciones de dispositivos y el acceso temporal.

## Cuando tu computadora no puede confirmar que eres tú {#when-your-computer-cannot-confirm-you}

Algunas computadoras no tienen forma de confirmar que eres tú, como una computadora Linux que ejecuta la AppImage, o una PC con Windows sin Windows Hello cuya cuenta no tiene contraseña.
Allí, Secretos sigue guardando los inicios de sesión de **Integraciones**, pero no se puede permitir ningún uso nuevo de tu tripulación.
Un aviso arriba de la sección Secretos lo dice, y cómo cambiarlo, por ejemplo instalando el paquete .deb, .rpm o Arch.
En una computadora Linux con el paquete .deb, .rpm o Arch que no tiene escritorio en su propia pantalla, o a la que llegas por un escritorio remoto o SSH, el aviso indica en su lugar configurar un dispositivo que apruebe usos de secretos, como se describe abajo.
En una PC con Windows así, el aviso indica poner una contraseña en Configuración de Windows, en Cuentas → Opciones de inicio de sesión, donde también puedes configurar Windows Hello.
Después de cada inicio de Infinitary, aparece cuando pulsas Aceptar en Seguridad de Windows sin escribir una contraseña.
**Agregar secreto** y **Traer de otra herramienta** quedan desactivados, y también **Aprueba usos de secretos** en Configuración → **Dispositivos** en esa computadora, **Quitar** en **Decisiones guardadas** y **Dejar de aprobar**.
Un uso que cubre una decisión guardada, o cuyos secretos están todos en Siempre permitida, sigue ejecutándose.
Si un teléfono, Mac o PC con Windows ya aprueba usos de secretos, la sección lo nombra, y también cada uso en espera: permite cada uso desde allí, una vez o para su tarea, y **Agregar secreto** y **Traer de otra herramienta** siguen activados.
En una Mac o PC con Windows configurada para aprobar, también puedes elegir **Permitir siempre** o **Permitir durante 10 minutos** cuando aparezcan, o activar o desactivar **Siempre permitida** para una clave.
Si una ventana enlazada de Mac o de PC con Windows ya puede aprobar, Quitar y Dejar de aprobar vuelven a estar disponibles en Secretos del primer oficial.
Responde la pregunta allí y abre Secretos en la computadora indicada para confirmar con su Touch ID, contraseña o Windows Hello.

Para el primer dispositivo, usa cualquier computadora que controle a tu primer oficial y pueda confirmar tu identidad. Para agregar otro, usa una Mac o PC con Windows que controle a tu primer oficial y ya tenga configuradas las aprobaciones. Si ninguna las tiene y la computadora de tu primer oficial no puede confirmar tu identidad, puedes confirmar en cualquier Mac o PC con Windows que lo controle.

1. En Configuración → **Dispositivos** en esa computadora, activa **Aprueba usos de secretos** en la fila del teléfono, Mac o PC con Windows que debe aprobar.
2. Cuando aparezca la tarjeta, comprueba que su código coincide con el que muestra ese dispositivo.
3. Elige **Confirmar y permitir** en la tarjeta, en la computadora que estás usando, que pide su propio Touch ID, Windows Hello o contraseña.

**Actividad** nombra luego la computadora que lo confirmó.

## Cuando Secretos no puede abrirse {#when-secrets-cannot-open}

Si Secretos sigue bloqueado cuando tu primer oficial se inicia en Linux, aparece una tarjeta en cada ventana.
Hasta que lo desbloquees, la tripulación no puede usar los secretos guardados, los inicios de sesión de Integraciones ni las claves de Google y MCP.
Con GNOME Keyring, escribe la contraseña del llavero en la tarjeta, incluso desde otra computadora.
Con KWallet o KeePassXC, desbloquea el almacén en la propia computadora con Linux.
La tarjeta desaparece de todas las ventanas en cuanto se abre Secretos.

Si se cambia o borra el TPM, elige **Recuperar secretos** en la tarjeta o en Ajustes → Secretos e introduce tu contraseña de GNOME Keyring.
Infinitary bloquea el llavero para comprobar tu contraseña.
Si es incorrecta, queda bloqueado.
La recuperación conserva los valores, pero restablece los permisos guardados, «Siempre permitida» y los dispositivos de aprobación.
Si olvidaste la contraseña, usas KWallet o KeePassXC o no tienes una copia útil, restaura una copia de seguridad o elige **Empezar de nuevo** en Ajustes → Secretos. La computadora debe confirmar tu identidad. Empezar de nuevo borra los valores. Si tu computadora usa un llavero, Infinitary guarda allí una nueva copia de recuperación. Si está bloqueado, la guarda la próxima vez que lea los secretos con el llavero desbloqueado.

Si el TPM abre los secretos pero el llavero impide reemplazarlos, pulsa **Desbloquear** y vuelve a intentarlo. Si falla el TPM de una computadora que ejecuta trabajo, vuelve a iniciar sesión ahí en el servicio que aloja tu código.

Si el almacén de secretos de tu computadora está bloqueado, Secretos muestra **Almacenamiento bloqueado**, con **Desbloquear o volver a revisar**.
Las peticiones siguen esperando hasta que se abra.

Si Secretos no pudo confirmar si un guardado se conservó, se detiene hasta que reinicies Infinitary: Ajustes te pide reiniciar y no ofrece **Desbloquear o volver a revisar**, porque desbloquear no lo recupera.
Tras el reinicio, Secretos conserva el guardado solo si tu almacén de secretos lo aceptó.

En Linux, si el almacén de secretos aún no tiene llavero, Secretos muestra **Sin llavero**, con **Configurar llavero**: tu sistema te pide, en el propio ordenador Linux, la contraseña del nuevo llavero; elige tu contraseña de inicio de sesión para que el llavero se abra cada vez que inicies sesión.
Si no hay un almacén de secretos ni se puede usar el TPM, Secretos muestra **Sin almacén de secretos**: instala GNOME Keyring, o activa el almacén de secretos en KWallet o KeePassXC, y pulsa **Comprobar de nuevo**.
Una tarjeta que te pide añadir un secreto muestra el mismo paso en lugar de **Guardar secreto**.

Si tu primer oficial vive en una computadora Linux sin pantalla, el aviso del propio almacén de secretos no tiene dónde mostrarse.
Si ese almacén es GNOME Keyring, abre **Configuración** y luego **Secretos** en la computadora desde la que controlas a tu primer oficial: **Configurar llavero** pide dos veces una contraseña de llavero nueva, y **Desbloquear** pide la contraseña del llavero.
La contraseña va una sola vez a la computadora sin pantalla y no se guarda en ningún sitio.
Con otro almacén de secretos, Secretos dice que solo la propia pantalla de esa computadora lo abre.

Si Infinitary ya no puede leer lo que guardó, Secretos muestra **Se necesita recuperación** y no permite ningún uso.
**Opciones de recuperación** abre **Copia de seguridad y restauración**, para restaurar desde una copia de seguridad.
**Empezar de nuevo** borra tus secretos guardados, las decisiones guardadas, las aprobaciones de dispositivos y el acceso temporal, y no se puede deshacer.
Puedes confirmar **Restaurar desde una copia de seguridad** o **Empezar de nuevo** en una Mac o una PC con Windows configurada para aprobar si tu primer oficial aún puede verificar su aprobación. Sin ese registro, debes confirmar en la computadora de tu primer oficial.

## Sitios con sesión iniciada {#signed-in-sites}

El pie de Secretos enumera **Sitios con sesión iniciada**: los sitios en los que iniciaste sesión en el navegador de una tarea.
Se quedan en el perfil del navegador de esa computadora, no en el almacenamiento protegido.
En una computadora que no guarda secretos protegidos, Secretos solo contiene esta lista.
Consulta [El navegador de la tripulación](/es/the-crews-browser/#signed-in-sites).

## Cuando tu primer oficial se muda {#when-your-first-mate-moves}

Antes de la mudanza, revisa si tus Secretos se van con él. Al pulsar **Mudar ahora**, confirma una vez en la computadora que usas.
Puede ser la computadora que deja tu primer oficial o una Mac o PC con Windows configurada para aprobar el uso de secretos. Usa Touch ID o tu contraseña en Mac, Windows Hello en Windows o tu contraseña en la computadora con Linux que deja tu primer oficial.
También puedes mudar a tu primer oficial desde otra ventana sin permiso para aprobar. Tus Secretos se quedan donde están, salvo que la nueva computadora ya los guarde con su copia.
Cuando confirmas, los secretos pasan sellados para que solo la nueva computadora pueda abrirlos.
Si el llavero de esa computadora está bloqueado cuando tu primer oficial arranca ahí, una tarjeta ahí te pide desbloquearlo y pulsar **Volver a intentar**.
Tus dispositivos que aprueban se mudan también, y una Mac que deja tu primer oficial pasa a ser uno de ellos.
Las decisiones guardadas empiezan vacías en la nueva computadora, y cada secreto vuelve a preguntar hasta que lo pongas ahí en Siempre permitida.
Si no confirmas, tu primer oficial se queda donde está.
Una computadora más antigua, o una que no puede guardarlos, no recibe ninguno: tus secretos se quedan entonces en la computadora que deja tu primer oficial, y vuelves a agregarlos en la nueva.

Una computadora que [guarda una copia de tu primer oficial](/es/your-other-computers/#keep-a-copy-on-another-computer) también puede guardar tus secretos.
Elige **Guardar los Secretos allí** en su lista **Listo para tomar el relevo**, en Configuración → **Dispositivos**, y luego confirma en esa misma computadora.
Si más adelante tu primer oficial se muda ahí, o [empieza desde esa copia](/es/your-other-computers/#take-over), se lleva los valores.
Si esa computadora ya guarda secretos propios, una tarjeta ahí pregunta qué conjunto usar.
No se lleva decisiones guardadas ni dispositivos que aprueban, así que cada uso vuelve a preguntarte y cada teléfono se vuelve a configurar.

Consulta también [Tus otras computadoras](/es/your-other-computers/#move-your-first-mate) y [Lo que sale de tu computadora](/es/what-leaves-your-computer/#secrets).
