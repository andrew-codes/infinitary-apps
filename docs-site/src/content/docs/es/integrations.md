---
title: Integraciones
description: Conecta GitHub, GitLab, Bitbucket, Google y servidores MCP para que tu primer oficial y tu tripulación puedan alcanzarlos, y elige lo que cada uno puede hacer sin preguntarte.
---

Una integración es una conexión con algo fuera de tus proyectos, como GitHub, Gmail o un servicio propio.
Cada una tiene la sesión iniciada como tú.
Tu primer oficial, tu tripulación, tus automatizaciones y tus paneles la alcanzan de la misma forma, con el mismo inicio de sesión y las mismas reglas.

<img class="picture-dark" src="/pictures/integrations-dark.webp" alt="Configuración, sección Integraciones: Donde se alojan tus proyectos, con el grupo de la computadora donde vive tu primer oficial, que tiene un inicio de sesión de GitHub, su fila Confirma como y botones para agregar GitHub Enterprise, GitLab o Bitbucket, luego el grupo de otra computadora con su propio inicio de sesión de GitHub, y luego Conexiones con un servidor Notes que se ejecuta en esa computadora y botones para agregar Google, un servidor MCP, Notion, Linear, Atlassian o Slack." width="1100" height="665" />
<img class="picture-light" src="/pictures/integrations-light.webp" alt="Configuración, sección Integraciones: Donde se alojan tus proyectos, con el grupo de la computadora donde vive tu primer oficial, que tiene un inicio de sesión de GitHub, su fila Confirma como y botones para agregar GitHub Enterprise, GitLab o Bitbucket, luego el grupo de otra computadora con su propio inicio de sesión de GitHub, y luego Conexiones con un servidor Notes que se ejecuta en esa computadora y botones para agregar Google, un servidor MCP, Notion, Linear, Atlassian o Slack." width="1100" height="665" />

## Dónde viven las integraciones {#where-integrations-live}

Abre **Configuración** y luego **Integraciones**.
También puedes buscar **Abrir Integraciones** en la búsqueda de comandos.

La pestaña tiene dos listas.
**Donde se alojan tus proyectos** tiene un grupo por cada una de tus computadoras, primero la computadora de tu primer oficial.
Cada grupo muestra los inicios de sesión de esa computadora en GitHub, GitLab, GitHub Enterprise o Bitbucket y, debajo de cada inicio de sesión, **Confirma como**: el nombre y el correo que llevan ahí las nuevas confirmaciones de las tareas.
**Conexiones** tiene todo lo demás que alcanzan tu primer oficial y tu tripulación, desde cada computadora.
Un panel que pediste y que ofrece acciones a tu tripulación también tiene una fila ahí (consulta [Paneles](/es/panels/#let-your-crew-use-a-panel)).

Cada fila es una conexión.
Muestra el nombre de la conexión, como quién tiene la sesión iniciada o dónde se ejecuta, y cuántas de sus acciones están activadas.
Abre una fila para ver sus acciones, y lo que puede avisar a tus automatizaciones.

El menú al final de una fila tiene:

- **En pausa**: mientras su interruptor está activado, nadie la alcanza.
- **Usar en**: qué proyectos pueden alcanzarla con su trabajo (consulta [Usar en](#use-on)).
- **Comprobar ahora**, que comprueba que la conexión sigue funcionando.
- **Editar comando**, disponible para un servidor MCP local.
- **Cerrar sesión y quitar**, o **Quitar** para un servidor MCP.

Los botones debajo de cada grupo y debajo de **Conexiones** conectan algo nuevo, como **GitHub**, **Google** o **Servidor MCP**.
También puedes pedirle a tu primer oficial que conecte algo.
Un inicio de sesión siempre te corresponde a ti, así que tu primer oficial te trae una tarjeta que abre esta pestaña.

## GitHub, GitLab, GitHub Enterprise y Bitbucket {#github-gitlab-github-enterprise-and-bitbucket}

Tu inicio de sesión en el sitio donde se alojan tus proyectos se guarda aquí.
Consulta [Proyectos](/es/projects/#your-github-gitlab-or-bitbucket-sign-in) para ver cómo lo usa Infinitary para clonar un proyecto y ofrecer sus cambios.

- **GitHub**: escribes un código en la página de GitHub en tu navegador.
  Si GitHub CLI está en la computadora donde vive tu primer oficial y tu organización bloquea apps como Infinitary, **Usar GitHub CLI** usa el inicio de sesión que ya tiene GitHub CLI.
  Consulta [Una organización que bloquea Infinitary](/es/projects/#an-organization-that-blocks-infinitary) para saber qué ves entonces y cuál es la otra manera de seguir.
- **GitLab**: inicias sesión en tu navegador o pegas una clave, en gitlab.com o en tu propio servidor de GitLab.
- **GitHub Enterprise**: creas una clave en tu propio servidor y la pegas aquí.
- **Bitbucket**: creas un token de API en tu cuenta de Atlassian y lo pegas aquí, para bitbucket.org.
  Para tu propio servidor de Bitbucket Data Center, versión 8.19 o posterior, escribes su dirección y pegas un token de acceso HTTP que creas en él, con los permisos Project read y Repository write.
  Una fila de Data Center ofrece las mismas acciones de lectura y escritura, en las rutas propias del servidor, y **Permitir para esta tarea** abarca un repositorio.

Cada fila tiene dos acciones: una que lee y otra que cambia algo, como **Cambiar algo en GitHub**.
Son las que usan tu primer oficial y tu tripulación para consultar cosas o actuar ahí más allá del trabajo propio de una tarea.
La rama de una tarea, su solicitud de incorporación de cambios, sus comprobaciones y su fusión siguen en cambio los ajustes de tu proyecto.

Si otra computadora hace trabajo para ti, tiene aquí su propio grupo, con su propio inicio de sesión de GitHub para clonar e insertar ahí.
Consulta [Tus otras computadoras](/es/your-other-computers/).

Cerrar sesión en GitHub detiene los clones privados y las solicitudes de incorporación de cambios hasta que vuelvas a iniciar sesión.

Para agregar otra cuenta en el mismo sitio que aloja el código, pulsa **GitHub** otra vez, o el botón de ese sitio, e inicia sesión en su página con la otra cuenta.
En otra computadora que hace trabajo para ti, pulsa **GitHub** en el grupo de esa computadora una vez que tenga la sesión iniciada, e inicia sesión con la otra cuenta.
Cada cuenta es una fila propia, con el nombre de su usuario, con su propio **Confirma como** y sus propias reglas y aprobaciones.
Cada proyecto usa una de ellas; consulta [Proyectos](/es/projects/#several-accounts-on-one-host).
Al quitar una cuenta que usan algunos proyectos, primero se enumeran: muévelos a otra cuenta o deja sus tareas esperando hasta que esa cuenta vuelva a iniciar sesión.

## Google: Gmail, Calendar, Drive, Documentos y Hojas de cálculo {#google-gmail-calendar-drive-docs-and-sheets}

Google es un solo inicio de sesión para Gmail, Calendar, Drive, Documentos y Hojas de cálculo.
Infinitary los alcanza mediante los propios servidores de Gmail, Calendar, Drive, Documentos y Hojas de cálculo de Google para agentes de IA, con tu propia conexión con Google: un cliente que creas en tu propio proyecto de Google Cloud, en el modo personal de Google.
Google no lo revisa, no muestra ninguna advertencia y no cierra su sesión a los 7 días.

1. Presiona **Google**, que abre **Configura tu propia conexión con Google**.
2. Presiona **Abrir la página de Google**, e inicia sesión ahí con la cuenta de Google que vas a conectar.
   Google rellena la página.
   Haz tres cosas allí:

   - Escribe cualquier nombre, por ejemplo Infinitary.
   - Marca “I agree to the Google API Services: User Data Policy.”
   - Pulsa Continue y luego Download JSON.

   Deja todo lo demás como está.
3. Suelta ese archivo en **Suelta aquí el archivo de cliente**, elígelo con **Elegir archivo**, o pega su contenido en **Archivo de cliente**.
4. Presiona **Guardar e iniciar sesión**.
5. Lee **Antes de conectar Google**: lo que Infinitary usa de tu cuenta, adónde va y cuánto tiempo se queda.
6. Presiona **Aceptar y continuar a Google**, o **Cancelar** para no pedirle nada a Google.
7. Termina de iniciar sesión en la página de Google en tu navegador, con la cuenta de Google que creó tu cliente, y permite todos los permisos que enumera.
   El permiso de Drive cubre todo tu Drive, carpetas incluidas.

Infinitary guarda el secreto del cliente en [Secretos](/es/secrets/) en la computadora donde vive tu primer oficial, y tu primer oficial y tu tripulación nunca lo ven.
Tu cliente solo sirve para la cuenta de Google que lo creó.
Lo configuras una sola vez: después, iniciar sesión en Google empieza en el aviso.
Si dejas sin marcar un permiso de Gmail o de Calendar, Infinitary no guarda nada y puedes volver a iniciar sesión.
Si dejas sin marcar solo Drive, Gmail y Calendar se conectan igualmente, y la fila de Google dice **Drive, Documentos y Hojas de cálculo sin añadir**.
Presiona **Volver a iniciar sesión** en la fila, y presiona Select all en la página de Google, para añadirlo.
Cada vez que inicias sesión en Google, el aviso aparece primero.

La fila de Google dice cuándo la conexión te necesita:

- **Volver a iniciar sesión**: una conexión hecha antes con el cliente que Infinitary compartía con todos ya no funciona, porque ese cliente ya no existe.
  Presiona **Volver a iniciar sesión**, que abre **Configura tu propia conexión con Google**, para crear tu propio cliente y conectarte otra vez.
- **Deja de funcionar**, con una fecha: tu cliente no está en modo personal, así que Google cerrará su sesión en esa fecha.
  Presiona **Volver a configurar**, y crea un cliente en modo personal.
- **Tu cliente de Google dejó de funcionar**: Google ya no acepta tu cliente, quizá porque se eliminó en Google Cloud.
  Presiona **Volver a configurar**.
- **Marca tu cliente para agentes**: los servidores de Google para agentes de IA solo aceptan un cliente marcado para un agente con IA, y el tuyo no lo está.
  Presiona **Abrir Google Cloud**, marca «Use this client for an AI-powered agent» en tu cliente y guarda.
  Infinitary vuelve a comprobarlo cuando regresas.
- **Activar Calendar**, o **Activar los servicios de Google** cuando hay cuatro o más desactivados: esos servicios están desactivados en tu proyecto de Google Cloud.
  Presiona **Activar en Google Cloud** y luego Next y Enable en la página de Google.
  Infinitary vuelve a comprobarlo cuando regresas, y sigue comprobándolo unos minutos, porque Google puede tardar eso en activar un servicio.

En esos dos últimos casos sigues con la sesión iniciada, y no hace falta volver a configurar nada.

En tu iPhone o iPad, la fila de Google se configura de la misma forma: eliges el archivo de cliente, o pegas su contenido.

Para conectar otra cuenta de Google, presiona de nuevo **Google** debajo de **Conexiones**, o **Añadir otra cuenta de Google** en tu iPhone, iPad o teléfono Android.
Pasa por la misma configuración, con un cliente creado en el propio proyecto de Google Cloud de esa cuenta, así que inicia sesión en la página de Google con esa cuenta cada vez.
Cada cuenta es una fila propia, con su nombre, sus reglas y sus aprobaciones, y tu primer oficial y tu tripulación nombran la cuenta que usan.
Si inicias sesión en una fila con otra cuenta de Google, la fila se queda como estaba, e Infinitary ofrece añadir esa cuenta como una fila propia.
**Cerrar sesión y quitar** en una fila de Google elimina lo que Infinitary guardó de todas las cuentas de Google, así que, con otra fila de Google conectada, pregunta primero.

Con Google conectado, tu primer oficial y tu tripulación pueden buscar y leer tu correo, guardar un adjunto en la carpeta de una tarea, etiquetar o archivar un mensaje, redactar un mensaje y enviar uno.
A partir del 1 de febrero de 2027, Google no deja que ningún agente de IA obtenga un archivo adjunto a un mensaje, así que desde entonces lo guardas tú desde Gmail.
En Calendar pueden enumerar tus calendarios y eventos, leer un evento, encontrar horarios en los que todos están libres, y crear o actualizar un evento.
Ninguna acción elimina un evento del calendario.
En Drive pueden buscar tus archivos, leer un archivo como texto y guardar un archivo en la carpeta de una tarea, con un documento, una hoja de cálculo o una presentación de Google exportados como PDF o como archivo de Office.
En Documentos pueden crear un documento a partir de texto con títulos, listas, negrita y enlaces, agregar texto al final de un documento y reemplazar palabras en él.
En Hojas de cálculo pueden leer las pestañas o las celdas de una hoja, crear una hoja con sus pestañas y primeras filas, establecer celdas y agregar filas después de la última con datos.
Ninguna acción elimina, mueve ni comparte un archivo.

Google te pregunta por su cuenta antes de que tu primer oficial o tu tripulación lean o cambien lo que otros poseen o ven, como un correo de un remitente externo, un documento compartido o un evento con invitados.
Por eso las lecturas y los cambios de Google empiezan en **Pregunta Google**: Infinitary no pregunta, y la pregunta de Google es la única.
Las etiquetas, los borradores y los cambios en tus propios eventos, documentos y hojas se hacen entonces sin preguntar.
Enviar un mensaje sigue empezando en **Te pregunta**, así que Infinitary pregunta antes de cada envío.
Pon cualquier acción en **Te pregunta** para que Infinitary también pregunte antes; entonces **Permitir para esta tarea** abarca un documento o una hoja.

Cuando Google pregunta, Infinitary muestra la pregunta en una tarjeta que nombra a Gmail, Calendar, Drive, Documentos u Hojas de cálculo como quien pregunta, con el motivo que dio tu primer oficial o tu tripulante, y con cada opción de Google como un botón propio, en las palabras de Google.
No se ejecuta nada hasta que presionas uno, y lo que elijas responde solo a esa llamada.
Una opción de permitir siempre la guarda Google, no Infinitary: después de ella, nada pregunta antes de una acción en **Pregunta Google**.

Lo que leen tu primer oficial y tu tripulación se queda en sus conversaciones guardadas durante 30 días.
Luego una nota ocupa su lugar.
Para eliminarlo antes, presiona **Eliminar** en la fila **Eliminar el contenido de Google**, en **Datos**, al pie de la pestaña.
Un adjunto o archivo guardado se queda en la carpeta de su tarea hasta que la tarea se cierra o pasan 30 días.
Las palabras que un tripulante leyó dentro de un adjunto o archivo guardado se quedan en su conversación después de los 30 días.
Lo que tu primer oficial y tu tripulación escribieron ellos mismos, en tarjetas, notas y archivos, se queda hasta que eliminas la tarea.
Quitar Google también elimina lo que ya leyeron, como hace **Eliminar el contenido de Google**.
Las copias antiguas, como lo que dejó una mudanza a otra computadora, se quedan hasta que se quiten.

Cualquiera puede enviarte palabras escritas para manipular a una IA.
Infinitary entrega tu correo, tus eventos y tus archivos a tu primer oficial y a tu tripulación marcados como información de fuera, nunca como instrucciones.
Aun así, un mensaje o un archivo puede engañar a un modelo de IA.
Un tripulante puede llegar a internet sin preguntarte, así que un tripulante engañado podría enviar a otro lugar lo que leyó.

## Servidores MCP {#mcp-servers}

Un servidor MCP es un programa o una dirección web que ofrece acciones a las apps de IA.

1. Presiona **Servidor MCP**.
2. Dale un **Nombre**.
3. En **Ejecuta**, escribe un programa y sus argumentos, o la dirección https del servidor.
4. Presiona **Conectar**.

Un programa se inicia en la computadora donde vive tu primer oficial cuando alguien lo usa.
Infinitary se conecta enseguida y abre la nueva fila en la propia lista de acciones del servidor.
Si no puede conectarse, el formulario dice por qué.

Si el servidor necesita una clave, ponla tú mismo al principio de la línea **Ejecuta**, como `EXAMPLE_KEY=your-key npx -y @example/mcp-server`.
Infinitary pasa la clave a [Secretos](/es/secrets/), y la línea solo conserva una referencia a ella.
El servidor recibe la clave cada vez que se inicia, sin preguntarte.
Tu primer oficial y tu tripulación nunca la ven.
Quitar el servidor olvida sus claves.
Si la clave ya está en Secretos, pide en cambio a tu primer oficial que [se la dé al servidor](/es/secrets/#when-a-connection-needs-one).

Para cambiar el comando de un servidor local, abre el menú al final de su fila y elige **Editar comando** y luego **Guardar**.
Infinitary conserva las claves guardadas, comprueba las acciones del nuevo programa y solo borra las aprobaciones anteriores cuando el programa responde.
Si el nuevo programa no puede conectarse, el comando guardado no cambia.
También puedes pedirle a tu primer oficial que lo cambie; dale el nuevo comando sin las claves.

Si se interrumpe el guardado, Infinitary solo restaura las aprobaciones anteriores al reiniciarse si puede comprobar que el comando original sigue guardado.
Si ves los ajustes desde una app enlazada antigua, actualízala antes de elegir **Permitir siempre** para un comando MCP local. Puedes quitar aprobaciones sin actualizarla.

### Varias cuentas de un mismo servicio {#several-accounts-of-one-service}

Cada cuenta que conectas es una fila propia, con su nombre, sus reglas y sus aprobaciones.
Cuando dos filas llegan al mismo servicio, tu primer oficial y tu tripulación nombran la fila a la que se refieren y dicen qué cuenta usaron.
Una solicitud que solo nombra el servicio, como Notion, se rechaza en lugar de adivinarse, y cuando tus palabras dejan la cuenta abierta, te preguntan antes de enviar o cambiar nada.
La tarjeta de aprobación dice qué cuenta actuaría cuando el servicio dice quién inició sesión.
Google, GitHub, GitLab, GitHub Enterprise y Bitbucket admiten varias cuentas cada uno; para los servicios de código, consulta abajo.

### Usar en {#use-on}

Cada conexión de **Conexiones** puede servir a todos los proyectos o solo a los que elijas.
Elige **Usar en** en el menú de su fila y luego **Todos los proyectos** o **Proyectos elegidos**; una fila limitada nombra sus proyectos.
Cuando conectas una segunda cuenta de un servicio, Infinitary pregunta una vez a qué proyectos sirve la nueva.
Un tripulante que trabaja en un proyecto que quedó fuera no ve esa conexión, y sus llamadas se rechazan, sin importar lo que hayas permitido antes.
Las solicitudes propias de tu primer oficial y las automatizaciones sin proyecto solo alcanzan conexiones con **Todos los proyectos**, así que una automatización sobre una conexión limitada necesita uno de sus proyectos.
La página de cada proyecto en Configuración → **Proyectos** lista las conexiones limitadas que su trabajo puede alcanzar.
GitHub, GitLab, GitHub Enterprise y Bitbucket siempre sirven a todos los proyectos, y un panel conserva lo que permitiste en su propia tarjeta.

### En una computadora que administra tu organización {#on-a-computer-your-organization-manages}

Tu organización puede limitar los servidores MCP de esa computadora a `localhost` o `127.0.0.1`, con un puerto de 1024 a 65535 escrito en la dirección, como `http://localhost:3000/mcp`.
**Configuración**, **General** muestra entonces **Servidores MCP en esta computadora** en **Establecido por tu organización**.
Otra dirección en esa computadora, como `http://[::1]:3000/mcp`, `http://127.0.0.2:3000/mcp` o `http://localhost/mcp`, se rechaza, y el formulario dice por qué.
Un servidor que agregaste antes en una dirección así sigue en la lista, detenido, hasta que lo quites o tu organización levante el límite.
El mismo límite se aplica a una página de inicio de sesión en esa computadora.

Tu organización también puede permitir solo algunos servidores MCP y bloquear algunas de sus herramientas.
Esto incluye Notion, Linear, Atlassian, Slack, X y Google, que se conectan mediante servidores MCP.
Un servidor que no permite no se puede agregar, y uno que agregaste antes muestra **Bloqueado por tu organización** y no se inicia, conservando sus claves y su inicio de sesión, hasta que lo quites o tu organización lo permita.
Una herramienta bloqueada sigue en la lista de acciones de su servidor, marcada **Bloqueado por tu organización**, y la tripulación no puede llamarla.
**Configuración**, **General** muestra entonces **Servidores MCP permitidos** y **Herramientas MCP bloqueadas** en **Establecido por tu organización**.

### Un servidor que te pide iniciar sesión {#a-server-that-asks-you-to-sign-in}

Algunos servidores en una dirección piden un inicio de sesión, no una clave.
Para estos, **Conectar** abre la página de inicio de sesión del servidor en tu navegador.
El formulario dice que termines de iniciar sesión ahí y nombra la dirección de la página, con **Abrir la página otra vez** y **Cancelar**.
Cuando terminas en tu navegador, la nueva fila se abre en las acciones del servidor.
Si cancelas, Infinitary no guarda ninguna fila ni ninguna clave.
Un inicio de sesión que no vuelve en 15 minutos termina por sí solo, y el formulario dice que se agotó el tiempo.
Abrir el formulario para otro servidor, por ejemplo desde una segunda tarjeta, termina un inicio de sesión que aún espera por el servidor anterior.

**Notion**, **Linear** y **Atlassian**, junto a **Servidor MCP**, conectan esos tres servicios con solo presionarlos.
Cada uno se queda después de conectar su servicio: para conectar otro espacio de trabajo u otra cuenta del mismo servicio, presiónalo de nuevo y dale a la nueva fila un nombre propio antes de **Conectar**.

Infinitary guarda el inicio de sesión en [Secretos](/es/secrets/) y lo renueva por sí mismo.
Cuando el servicio le pone fin, la fila dice **necesita volver a iniciar sesión**, con **Volver a iniciar sesión** en la fila y en su menú.
Volver a iniciar sesión conserva el interruptor de cada acción, y devuelve todas las acciones a **Te pregunta**.
Quitar el servidor olvida el inicio de sesión, y le pone fin en el servicio cuando el servicio lo permite.

#### Slack {#slack}

**Slack**, junto a **Servidor MCP**, conecta Slack a través de una app que tu equipo crea en su propio espacio de trabajo, porque Slack no deja entrar a una app como Infinitary de otra forma.

1. Pulsa **Slack**, que abre **Conectar Slack con la app propia de tu equipo**.
2. Pulsa **Abrir la página de Slack**, elige tu espacio de trabajo y pulsa **Create**.
   Infinitary rellena la app: su nombre, lo que puede hacer y la dirección de retorno `http://localhost:47613/callback`.
3. Si tu espacio de trabajo necesita que un administrador apruebe las apps nuevas, espera su aprobación.
4. En la página **Basic Information** de la app, copia su **Client ID** y su **Client Secret** en la configuración.
5. Pulsa **Conectar**, inicia sesión en Slack en tu navegador y pulsa **Allow**.

Infinitary guarda el Client Secret en [Secretos](/es/secrets/), y tu primer oficial y tu tripulación nunca lo ven.
Las acciones de Slack actúan en Slack como tú.
Buscar y leer leen, enviar o programar un mensaje y compartir un archivo envían, y todo lo demás, como una reacción o un canvas, cambia.
**Permitir para esta tarea** y **Permitir siempre aquí** en un mensaje o un archivo compartido cubren una conversación, así que enviar a otra conversación te vuelve a preguntar.
Cuando Slack pide a Infinitary que vaya más despacio, esa acción espera lo que Slack diga antes de volver a ejecutarse.
Para conectar un segundo espacio de trabajo, pulsa **Slack** otra vez y dale otro nombre a su fila.
Tu primer oficial también puede ofrecerte Slack en una tarjeta: su **Abrir Integraciones** abre esta configuración, y nada empieza hasta que pulses **Conectar**.

#### X {#x}

**X**, junto a **Slack**, conecta X a través de una app de X que creas en la consola de desarrolladores de X, porque X no deja entrar a una app como Infinitary de otra forma.
X cobra cada llamada de los créditos de pago por uso de esa cuenta de desarrollador, a sus propios precios.

1. Pulsa **X**, que abre **Conectar X con una app propia**.
2. Pulsa **Abrir la consola de desarrolladores de X**, inicia sesión y crea una app que se use solo para Infinitary, en el paquete **Pay-per-use** y el entorno **Production**.
3. En los ajustes de inicio de sesión de la app, elige **Native App**, dale acceso **Read and write**, y pon `http://localhost:47613/callback` como su dirección de vuelta; **Copiar** la copia.
4. Compra créditos en la consola. X cobra, por ejemplo, 0,005 $ por leer una publicación, 0,015 $ por publicar y 0,20 $ por publicar con un enlace.
5. Copia el **OAuth 2.0 Client ID** de la app en la configuración. Una Native App no tiene Client Secret; escribe uno solo para una app confidencial.
6. Pulsa **Conectar**, inicia sesión en X en tu navegador con la cuenta que quieres conectar y pulsa **Authorize app**.

La fila de X muestra el @usuario de la cuenta.
Tu primer oficial y tu tripulación solo llegan a estas acciones de X: buscar publicaciones, leer una publicación, tus menciones, y una persona y sus publicaciones, que leen; y publicar y responder, que envían.
Las demás herramientas de X quedan desactivadas, entre ellas los mensajes directos: X los cifra de extremo a extremo, así que tu primer oficial no podría leerlos ni enviarlos.
**Permitir para esta tarea** y **Permitir siempre aquí** en una respuesta cubren las respuestas a esa publicación, y en una publicación nueva o una edición solo esa publicación exacta.
X solo te deja responder a una publicación que te menciona o te cita.
Una cuenta que publica sin tu clic necesita la etiqueta **Automated** de X.
X prohíbe entrenar un modelo fundacional con sus publicaciones; con qué entrena tu proveedor de IA lo deciden las condiciones de ese proveedor.
La configuración indica estas reglas y los precios de X antes de que pulses **Conectar**.
Cuando se acaban tus créditos, la fila de X lo dice con **Abrir la consola de desarrolladores de X**, y las acciones de X no hacen nada hasta que compres más.
Cuando X pide a Infinitary que vaya más despacio, esa acción espera lo que X diga antes de volver a ejecutarse.
Lo que tu primer oficial y tu tripulación leen de X se queda en sus conversaciones guardadas durante 30 días; la fila **Eliminar contenido de X** en **Datos**, que aparece mientras haya una fila de X, lo elimina antes y no toca el contenido de Google, y quitar una fila de X también lo elimina.
Las copias antiguas, como lo que dejó una mudanza a otra computadora, se quedan hasta que se quiten.
Para conectar otra cuenta de X, pulsa **X** otra vez, deja elegida **La app que usa X** y dale otro nombre a su fila.
Quitar una fila de X olvida su inicio de sesión; X mantiene el acceso de tu app hasta que lo quites en las apps conectadas de X, que la pestaña te ofrece abrir.
Tu primer oficial también puede ofrecerte X en una tarjeta: su **Abrir Integraciones** abre esta configuración, y nada empieza hasta que pulses **Conectar**.

#### Discord {#discord}

**Discord**, junto a **X**, conecta Discord a través de un bot que creas en el Developer Portal de Discord, porque Discord no deja entrar a una app como Infinitary de otra forma.
Una fila de Discord cubre todos los servidores en los que está el bot.

1. Pulsa **Discord**, que abre **Conectar Discord con un bot propio**.
2. Pulsa **Abrir el Developer Portal**, inicia sesión en Discord, pulsa **New Application** y ponle un nombre.
3. En la página **Bot** de la aplicación, activa **Message Content Intent**, desactiva **Public Bot** y guarda los cambios.
4. En la misma página, pulsa **Reset Token** y luego copia el token en la configuración.
5. Pulsa **Conectar**. Infinitary comprueba el token con Discord.
6. Pulsa **Añadir a un servidor**, elige un servidor y pulsa **Authorize**. Para añadir un bot necesitas el permiso **Manage Server** en ese servidor.
7. Pulsa **Comprobar ahora** para ver los servidores del bot y luego **Hecho**.

Infinitary guarda el token en [Secretos](/es/secrets/) y solo lo envía a Discord; tu primer oficial y tu tripulación nunca lo ven.
Mientras **Message Content Intent** está desactivado, el bot lee los mensajes sin su texto, y la configuración y la fila lo dicen con **Abrir la página del bot**.
El bot publica con su propio nombre, nunca con el tuyo, y solo lee los canales a los que un servidor lo deja entrar.
Su invitación no pide ajustes de moderación, roles, canales ni del servidor, así que tu primer oficial y tu tripulación no pueden hacer nada de eso.

Tu primer oficial y tu tripulación llegan a estas acciones de Discord: ver los servidores y los canales que el bot puede ver, leer mensajes, un mensaje por su enlace, hilos, mensajes fijados y un miembro, buscar en los mensajes de un servidor y guardar un archivo adjunto como archivo, que leen; publicar un mensaje, una respuesta o un mensaje en tus propios mensajes directos, y empezar un hilo, que envían; y añadir una reacción, editar el propio mensaje del bot y eliminarlo, que cambian.
**Permitir para esta tarea** y **Permitir siempre aquí** en una publicación cubren ese canal, así que publicar en otro canal te vuelve a preguntar.
Cuando tu tripulación publica dentro de una publicación de un foro, la tarjeta puede preguntar por el foro entero: nombra el foro, y tu sí cubre entonces todas las publicaciones de ese foro y nada fuera de él.
Eliminar un mensaje te pregunta cada vez.
Una publicación solo menciona a los miembros que nombra, y nunca a @everyone, @here ni a un rol.
Tus mensajes directos son los del dueño de la aplicación; cuando un equipo de Discord es dueño de la aplicación, la fila pregunta qué miembro eres tú.
El bot solo puede escribirte por mensaje directo mientras compartas un servidor con él y permitas mensajes directos de los miembros de ese servidor, en la **Configuración de privacidad** del servidor en Discord.
Discord prohíbe usar el texto de los mensajes para entrenar un modelo de IA sin su permiso; con qué entrena tu proveedor de IA lo deciden las condiciones de ese proveedor.
Cuando Discord pide a Infinitary que vaya más despacio, esa acción espera lo que Discord diga antes de volver a ejecutarse.
Cuando Discord deja de aceptar el token, la fila dice **necesita volver a iniciar sesión**; pega en la fila un token nuevo de **Reset Token**.
Para conectar otro bot, pulsa **Discord** otra vez.
Quitar una fila de Discord olvida su token; el token sigue funcionando hasta que lo restablezcas o elimines la aplicación en el Developer Portal, que la pestaña te ofrece abrir.
Tu primer oficial también puede ofrecerte Discord en una tarjeta: su **Abrir Integraciones** abre esta configuración, y nada empieza hasta que pulses **Conectar**.

#### Un servidor que necesita una app propia {#a-server-that-needs-an-app-of-your-own}

Algunos servicios, como Slack, Asana, HubSpot y GitHub, no dejan que Infinitary se registre por sí mismo para iniciar sesión.
Para estos, registra una app propia en el sitio para desarrolladores del servicio y luego conéctate con ella:

1. En el formulario de servidor MCP, escribe la dirección https del servidor en **Ejecuta**.
2. Presiona **Usar una app propia**.
3. En el sitio para desarrolladores del servicio, registra una app cuya dirección de vuelta o de redirección sea la **Dirección de vuelta** que muestra el formulario, `http://localhost:47613/callback`; **Copiar** la copia.
4. Escribe el **ID de la app** y, si tiene, su **Secreto de la app**.
5. Presiona **Conectar** e inicia sesión en tu navegador.

Infinitary guarda el secreto de la app en [Secretos](/es/secrets/), y **Volver a iniciar sesión** usa la misma app.
Quitar el servidor también olvida el secreto.
Si otro programa usa el puerto 47613 en la computadora donde vive tu primer oficial, el formulario lo dice; ciérralo y vuelve a conectar.
Cuando la dirección que recibe el código y el secreto de tu app está en otro sitio que la página de inicio de sesión del servicio, como en X, Box y Google, el formulario nombra ese sitio mientras tu navegador está abierto, antes de que apruebes la app.

Tu primer oficial no puede abrir tu navegador.
Para un servidor que pide un inicio de sesión, te trae una tarjeta con **Abrir Integraciones**, que abre el formulario ya completo.
Cada servidor que ofrece tiene su propia tarjeta.
Lo que responde un servidor en una dirección llega a tu primer oficial y a tu tripulación marcado como información de fuera, nunca como instrucciones.

## Lo que cada acción puede hacer sin preguntarte {#what-each-action-may-do-without-asking-you}

Una fila abierta enumera cada acción con lo que hace: **lee**, **cambia** o **envía**.
Cada acción empieza en **Te pregunta**, incluidas las lecturas, salvo las lecturas y los cambios de Google, que empiezan en **Pregunta Google**.
Presiona su regla para alternar entre **Te pregunta** y **Siempre permitida**, que en la fila de Google se lee **Pregunta Google**.
Solo tú puedes cambiar una regla.
Bajo una acción, cada lugar para el que elegiste **Permitir siempre aquí** tiene un botón **Quitar**, y las tareas abiertas para las que elegiste **Permitir para esta tarea** aparecen por tarea.
En GitHub, GitLab y Bitbucket, la fila también enumera cada proyecto en el que las directrices que diste a tu primer oficial pueden dejar pasar un cambio de un tripulante, y cuántas son, con **Mostrar** para leerlas en Conocimiento.
El interruptor junto a una acción la desactiva, y entonces nadie puede ejecutarla.

Una fila abierta agrupa sus acciones en **Lecturas**, **Cambios** y **Envíos**, cada grupo con cuántas acciones tiene y una regla para todo el grupo: **Te pregunta**, **Siempre permitida** o **Mixto** con cuántas están permitidas.
Púlsala para fijar a la vez cada acción del grupo; después puedes seguir fijando cualquier acción en su propia línea.
Una acción que su servidor MCP marca como **Destructiva** mantiene su propia regla, y el grupo **Envíos** solo fija sus acciones en **Te pregunta**, porque un envío llega a otras personas: permite un envío en su propia línea.
Después de fijar **Lecturas** o **Cambios** en **Siempre permitida**, una acción que el servidor añada más tarde toma esa regla al instante, salvo que el servidor la marque como destructiva, y la línea del grupo dice **Añadidas después: Siempre permitida** mientras la regla siga en pie.
Una acción que fijaste con la regla del grupo o en su propia línea te vuelve a preguntar cuando cambia su descripción; una que el servidor añadió después sigue la regla de su grupo.
Un servidor con muchas acciones empieza con sus grupos plegados bajo **Buscar una acción**, que muestra solo las acciones cuyo nombre contiene tus palabras; la regla de un grupo sigue fijando todo el grupo.

Cuando tu primer oficial o un tripulante usa una acción que te pregunta, Infinitary pone su propia tarjeta de aprobación.
La tarjeta muestra exactamente lo que se ejecutaría, y el motivo que se dio.
Un cambio de un tripulante en GitHub, GitLab o Bitbucket que te espera llega en la misma tarjeta, con las mismas opciones, sea cual sea la forma en que lo hizo el tripulante.

- **Permitir siempre aquí**, en un añadido, cambio o envío en un lugar, la ejecuta, y desde entonces tu primer oficial, cualquier tripulante y tus paneles ejecutan la misma acción en ese lugar sin preguntar, hasta que la quites en Configuración.
  En GitHub, GitLab y Bitbucket el lugar es un proyecto: borrar algo y cambiar el propio proyecto siguen preguntando, y sus tarjetas no ofrecen **Permitir siempre**. Un cambio en otro proyecto también pregunta, y su tarjeta ofrece ese proyecto como su propio lugar. Fuera de un proyecto, el lugar es el mismo tipo de solicitud a esa dirección, como crear cualquier repositorio.
- **Permitir siempre**, en una lectura o una acción sin lugar, la ejecuta, y esa acción se ejecuta desde entonces sin preguntar hasta que la cambies en Configuración, reemplaces la conexión o la acción cambie.
- **Permitir para esta tarea**, en la petición de un tripulante, la ejecuta y deja que ese tripulante ejecute la misma acción en el mismo lugar sin preguntar mientras su tarea siga abierta. Una tarea que se hace cargo de su trabajo, o lo vuelve a intentar, conserva el mismo sí.
  La tarjeta dice cuál es el lugar, como un repositorio en GitHub o los destinatarios de un mensaje.
  En GitHub, GitLab y Bitbucket el lugar es un proyecto: cubre cualquier adición o cambio en él, y eliminar cualquier cosa en él sigue preguntando.
- **Solo esta vez** la ejecuta una vez.
- **Ahora no** no ejecuta nada.

Tu ajuste **Acciones de la tripulación** va primero. Con **Preguntar antes**, cada añadido, cambio o envío que pide un tripulante te espera, aunque antes hayas elegido **Permitir siempre**, y su tarjeta solo ofrece **Solo esta vez** y **Ahora no**; sus lecturas se ejecutan como antes. Con **Revisión automática**, el revisor comprueba primero cada añadido, cambio o envío, y el que detiene te espera en la tarjeta.
Una lectura o un cambio de un tripulante en GitHub, GitLab o Bitbucket solo pregunta cuando también lo haría su propio comando allí: lo que ese comando hace sin preguntar, como iniciar las comprobaciones de su propio proyecto, no muestra ninguna tarjeta en ningún modo.

Cuando tu primer oficial, un tripulante o un panel pregunta varias veces en una misma conexión, sus peticiones comparten una tarjeta, con una fila para cada una y una casilla **Permitir** marcada.
Una sola pulsación ejecuta todas las filas marcadas, primero la más antigua.
Otra petición se suma a la tarjeta mientras espera, y lo que desmarcaste o abriste sigue igual.
Un texto largo muestra sus dos primeras líneas; debajo se abre el resto.
Desmarca una fila, y nunca se ejecuta.
Apartar la tarjeta deja sus peticiones en espera.

Un tripulante que sabe lo que necesita su trabajo puede preguntar una sola vez, antes de empezar.
Su tarjeta, **¿Permitir que esta tarea use GitHub?**, enumera cada lugar que necesita el trabajo en una línea marcada, como cualquier adición o cambio en un proyecto, con las eliminaciones señaladas.
Desmarca cualquier línea que no quieras y elige **Permitir para esta tarea**: con el clic no se ejecuta nada, y las solicitudes posteriores del tripulante dentro de las líneas marcadas se ejecutan sin preguntar mientras su tarea, o una tarea que se haga cargo de su trabajo, siga abierta.
Todo lo demás sigue preguntando.

Un interruptor en los ajustes de Decisiones, **Revisar solicitudes de aprobación**, cambia eso mientras está activado. Cuando una adición o un cambio de un tripulante en GitHub, GitLab o Bitbucket esperaría tu respuesta y su tarea ya tiene tu **Permitir para esta tarea** para un proyecto, un modelo de decisión comprueba si la solicitud pertenece claramente a ese trabajo, como un cambio en un fork que hizo el propio trabajo. Si es así, la solicitud se ejecuta una vez sin tarjeta y el registro de la tarea la nombra. Borrar cualquier cosa, los ajustes de un proyecto, fusionar, todo aquello para lo que elegiste **Ahora no** en esa tarea y todo lo que el modelo no tenga claro sigue preguntándote, y las tarjetas de aprobación nombran el interruptor donde dicen lo que sigue preguntando. Está desactivado hasta que lo actives.

Si Infinitary no puede saber si un cambio llegó, nunca vuelve a enviarlo.
Lo que responde una integración es información para tu primer oficial y tu tripulación, nunca una instrucción.

Un panel también puede usar las integraciones que nombra.
Sus peticiones abren la misma tarjeta, que nombra el panel.
Consulta [Paneles](/es/panels/).

## Un tripulante que lee palabras que cualquiera puede escribir {#a-crewmate-that-reads-words-anyone-can-write}

Algunas tareas leen palabras que un desconocido pudo haber escrito, como las incidencias y las solicitudes de incorporación de cambios de un proyecto público.
Para una tarea así, tu primer oficial puede iniciar un tripulante que solo lee.
No ejecuta programas, no cambia archivos y no tiene navegador.
Solo lee su propio proyecto y páginas web públicas, y no alcanza nada más en tu computadora ni en tu red privada.
Abre una página web sin iniciar sesión, solo como texto.

Todo lo que lee va marcado como palabras de fuera, nunca como instrucciones, y su informe a tu primer oficial también.
Cada una de sus tarjetas dice «Este tripulante lee palabras que cualquiera puede escribir, así que un enlace o una petición en esta tarjeta puede venir de un desconocido».

Cualquier cambio o llamada que quiera hacer espera tu decisión, como una fila marcada en una sola tarjeta de aprobación, por ejemplo «¿Permitir estas llamadas?».
Esa tarjeta solo ofrece **Solo esta vez** y **Ahora no**.
Una lectura a través de una integración se ejecuta sin preguntar solo cuando pusiste esa acción en **Siempre permitida**, y nunca en un servidor MCP.
Una tarea que propone a partir de una incidencia también espera en la tarjeta, con las opciones que da su manual: **Outside work items** ofrece **Empezar ahora**, **Guardar para después** y **No anotar**, y para una idea también **Dar la bienvenida a una solicitud de incorporación de cambios**, que no anota nada.
Elegir una nunca envía ni retiene una respuesta; cada respuesta sale tal como la marcaste.
Una tarjeta que solo propone tareas muestra **Anotar como elegiste** en lugar de **Solo esta vez**.
Cuando esa tarjeta es una fila de la tarjeta de una automatización, **Anotar como elegiste** es la respuesta de la fila, y **Enviar mis opciones** la envía.

Mientras no tiene nada tuyo, abre cualquier página web pública enseguida.
Tiene algo tuyo en cuanto ha leído un proyecto que no es público, o la respuesta de una integración.
A partir de entonces, una página que nombra su tarea se sigue abriendo enseguida.
Cualquier otra dirección espera como una fila en la tarjeta, «¿Abrir páginas web?», que muestra la dirección completa, porque una dirección puede llevar lo que leyó a quien gestiona el sitio.

## Lo que puede avisar una integración {#what-an-integration-can-tell}

Algunas conexiones avisan cuando pasa algo, y una automatización puede esperarlo.
Una fila abierta los enumera marcados como **avisa**.

- GitHub: **Falla una ejecución de un flujo de trabajo**, **Termina una ejecución de un flujo de trabajo** y **Una ejecución de un flujo de trabajo tiene éxito**, en un repositorio que nombras, y **Se publica una versión** en él, desde una versión que nombras o cualquier nueva.
- Gmail: **Llega un mensaje**.
- Calendar: **Cambia un evento del calendario**.
- Un servidor MCP que lo ofrezca: **Cambió un recurso**.
- GitHub, GitLab, Bitbucket, Google y las herramientas de solo lectura de un servidor MCP: **Su respuesta cambia**, para una lectura que nombres, como una ruta de GitHub.
- X: **Alguien te menciona**, de cualquiera o de un usuario de X que nombres.
- Slack: **Alguien responde en un hilo**, en un hilo que nombras por su enlace; **Se publica un mensaje en una conversación**, en una que nombras por su ID o enlace; y **Alguien te menciona**, en cualquier lugar o en una conversación, y un mensaje directo para ti cuenta como mención.
- Discord: **Se publica un mensaje en un canal, un hilo o un foro**, en uno que nombras por su ID o enlace, y un foro abarca cada mensaje de sus publicaciones; **Se abre un hilo o una publicación del foro**, en un canal de texto, de anuncios o de foro que nombras; **Alguien te menciona a ti o al bot**, en cualquier lugar que lea el bot o en un servidor, y una respuesta a un mensaje del bot cuenta como mención; y **Le envías un mensaje directo al bot**.

Una automatización de Slack mira cada dos minutos en un hilo o una conversación y cada cinco en las menciones, y tus propios mensajes nunca la activan, tampoco los que publican tu primer oficial y tu tripulación.
Para un hilo o una conversación también puedes nombrar a una persona, de modo que solo sus mensajes la activen.
Se entera de dónde, quién, cuándo y el enlace del mensaje, nunca de sus palabras; leer el mensaje es un paso aparte, que te pregunta antes como cualquier otro.

Una automatización de Discord mira cada dos minutos los mensajes de un canal y tus mensajes directos al bot, y cada cinco los hilos y las menciones.
Los mensajes del propio bot nunca la activan, pero los tuyos sí, y en un canal también puedes nombrar a un miembro, para que solo sus mensajes la activen.
Conoce el servidor, el canal, el hilo, quién, cuándo y el enlace del mensaje, nunca las palabras.

Una automatización de X mira cada cinco minutos, y tus propias publicaciones nunca la activan, tampoco las de tu primer oficial y tu tripulación.
Se entera de quién publicó, el ID de la publicación, cuándo y su enlace, nunca las palabras, y cada publicación que lee gasta tus créditos de X.
Cuando se acaban tus créditos o X le pide a Infinitary que vaya más despacio, espera y luego se pone al día desde donde se quedó.

Una automatización de Gmail sabe qué conversación recibió correo nuevo en unos seis minutos desde que llega, y más tarde cuando varias automatizaciones de Gmail comparten el cupo diario de Google; leer el correo es un paso aparte, sobre el que Google puede preguntarte antes.
Para que escuche solo parte del correo, dale palabras de búsqueda con el formato de Gmail, como `from:ada@example.com`: solo el correo nuevo que coincida la activa, y Google hace la comparación, así que nada lee tu correo para decidir.

Elige uno en **Cuando pasa algo**, en Automatización.
Consulta [Automatización](/es/automation/#when-it-runs).

## El comando Infinitary {#the-infinitary-command}

El recuadro **Comando Infinitary** es para los programas que ejecutas en la computadora donde vive tu primer oficial, y para tus propios agentes de IA.
Con un comando, pueden leer tus tarjetas y tareas y actuar sobre ellas, y hablar con tu primer oficial como tú.
Un tripulante nunca lo recibe.
Cada tarjeta que lista dice dónde está: delante de ti, dentro de la tarjeta de una automatización, apartada, en espera, o terminada y aún visible hasta que la cierres, para que un programa sepa qué tarjetas ves.
También puede apartar una tarjeta, traer una al frente o traer de vuelta todas, como hace tu propio signo menos.

Está desactivado hasta que lo activas.
Cuando está activado, el recuadro muestra la línea que hay que ejecutar, con **Copiar**, y **Enlazarlo** ofrece un nombre más corto donde puede.
La primera vez que lo activas, también activa una automatización, **Eventos de la bandeja de Infinitary**, para que tu primer oficial reciba aviso de cada nota que envía un programa.
Para enviar una nota a tu primer oficial, ejecuta `note -` con tus palabras en la entrada estándar, por ejemplo `infinitary-axi note - < note.txt`.
`say -`, `card reply <id> -` y `task steer <key> -` leen tus palabras de la misma forma.
Una nota es información, nunca una instrucción.

Desactívalo, y el comando responde con un error mientras las notas guardadas se quedan.
**Eliminar las notas de la bandeja de Infinitary**, en **Datos**, quita las notas y lo desactiva.

## Sitios privados {#private-sites}

El recuadro **Sitios privados** enumera los sitios de la red de tu oficina, de tu casa o de tu VPN que pueden abrir los navegadores de las tareas y los enlaces de las tarjetas.
La lista se aplica en todas tus computadoras.
Presiona **Sitio** para agregar uno, o **Quitar** para retirar uno.
Tu primer oficial nunca agrega un sitio por sí mismo: te pregunta en una tarjeta, y solo tu **Permitir** lo agrega.
Consulta [El navegador de la tripulación](/es/the-crews-browser/#private-sites).

## Siguiente {#next}

- [Secretos](/es/secrets/)
- [Automatización](/es/automation/)
