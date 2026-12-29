---
title: Lo que sale de tu computadora
description: Lo que envía Infinitary, adónde va, y el único interruptor que nos envía algo a nosotros.
---

Infinitary se ejecuta en tu computadora, a través de las suscripciones que ya tienes.
No necesita ninguna cuenta con nosotros, y tu trabajo no pasa por nosotros.
Esta página enumera lo que envía la app, y adónde.

## Tu trabajo va al proveedor que elegiste {#your-work-goes-to-the-provider-you-chose}

Tu primer oficial y tu tripulación piensan a través de las suscripciones de IA en las que iniciaste sesión.
Tus mensajes, y lo que un tripulante lee de tu proyecto para hacer su tarea, van a ese proveedor a través de tu suscripción.
Con Claude, Infinitary usa el Claude Code que instalaste, con la sesión iniciada en tu propia cuenta.
Con un proveedor personalizado, va a la dirección que escribiste.
Con Amazon Bedrock enviado a través de la dirección de tu organización, va a esa dirección en lugar de a AWS.

Tus inicios de sesión se quedan en tu computadora.

## Búsquedas web de tu tripulación {#web-searches-your-crew-makes}

Cuando un tripulante busca en la web, salen las palabras que busca, hacia una fuente que permites en **Búsqueda web** en Configuración → **Inteligencia**, y con ellas tu clave de API cuando esa fuente es un servicio que agregaste.
Una búsqueda con Codex o Claude va a OpenAI o Anthropic a través de tu plan.
Una búsqueda con **Exa Free** va a Exa, sin cuenta y sin nada tuyo más que las palabras; Exa puede guardarlas.
Una búsqueda con un servicio que agregaste, **Brave Search** o **Exa**, va a ese servicio con la clave de API que le diste y se cobra a esa clave.
Desactiva una fuente y ninguna búsqueda irá a ella.
Consulta [Búsqueda web](/es/subscriptions-and-quota/#web-search).

## Imágenes que crea tu tripulación {#pictures-your-crew-makes}

Cuando un tripulante crea una imagen, su indicación y las imágenes de referencia que nombra salen hacia OpenAI a través de tu plan de Codex o hacia xAI a través de tu suscripción de Grok, y la imagen vuelve.
Nada más de tu proyecto va con ellas.
Desactiva **Generación de imágenes** en Ajustes → **Inteligencia** y no sale nada.
Consulta [Generación de imágenes](/es/subscriptions-and-quota/#image-generation).

## Vídeos que crea tu tripulación {#videos-your-crew-makes}

Cuando un tripulante crea un vídeo, su indicación y la imagen inicial que nombra, si la hay, salen hacia xAI a través de tu suscripción de Grok, y el vídeo vuelve.
Nada más de tu proyecto va con ellas.
Desactiva **Generación de vídeos** en Ajustes → **Inteligencia** y no sale nada.
Consulta [Generación de vídeos](/es/subscriptions-and-quota/#video-generation).

## Tus proyectos van donde se alojan {#your-projects-go-where-they-live}

Un tripulante trabaja en una copia de trabajo de tu proyecto en tu computadora.
Cuando una tarea se ofrece como solicitud de incorporación de cambios, su rama se inserta donde se aloja tu proyecto, como GitHub, GitLab o Bitbucket, y la solicitud de incorporación de cambios se abre ahí.
Un proyecto que solo se guarda en la computadora donde vive tu primer oficial se queda allí.

Cuando un tripulante prepara una copia de trabajo o hace su tarea, puede obtener lo que tu proyecto necesita, como lo harías a mano.

## Tus otras computadoras y tu teléfono {#your-other-computers-and-your-phone}

Las computadoras y los teléfonos que agregas hablan con la computadora donde vive tu primer oficial.
Configuración → **Dispositivos** dice cómo la encuentran.
**Por internet** dice «Nunca. Infinitary no abre esta computadora a internet».

Cuando activas las notificaciones en un navegador que vinculaste, tu computadora envía el título y las primeras palabras de cada tarjeta nueva al servicio de notificaciones de ese navegador, operado por Google, Mozilla, Microsoft o Apple.
Van cifradas de extremo a extremo, así que solo ese navegador puede leerlas: el servicio sabe que llegó una, pero nunca lo que dice.

Un inicio de sesión que escribes para otra computadora va a esa computadora una vez.
La computadora donde vive tu primer oficial no guarda ninguna copia.
Consulta [Tus otras computadoras](/es/your-other-computers/).

## Una tarjeta que compartes como enlace {#a-card-you-share-as-a-link}

Cuando presionas **Crear enlace** o **Actualizar enlace** en el panel para compartir de una tarjeta, esa tarjeta sale hacia nuestro servicio para compartir, sellada en tu computadora con una clave que forma parte del enlace, así que no podemos leerla.
Solo lleva lo que el panel te mostró: lo que ocultaste sigue oculto, y el hilo, la tarea y los archivos adjuntos se quedan en tu computadora.
Los votos y las notas de la página se sellan de la misma forma, y tu computadora los vuelve a leer para mostrarlos en la tarjeta.
La excepción son la imagen y el título que el panel muestra en **Vista previa en publicaciones y chats**: quien vea el enlace los ve, y nuestro servicio para compartir puede leerlos mientras responde a una solicitud del enlace.
**Terminar enlace** lo borra todo.
Consulta [Compartir una tarjeta como enlace](/es/share-a-card/).

El menú **⋯** de una tarjeta también puede preguntar a nuestro servicio para compartir si acepta enlaces de tarjetas, sin llevar nada de la tarjeta.
Nunca pregunta mientras esté activa la política `disableCardSharing` de un administrador; consulta [Administrar Infinitary en tu organización](/es/manage-in-your-organization/).

## Las integraciones que conectas {#integrations-you-connect}

A una integración que conectas en Configuración → **Integraciones**, como Google, se llega con su propio inicio de sesión, que se queda en la computadora en la que iniciaste sesión.
Tu primer oficial y tu tripulación solo la leen cuando la conectas.
Consulta [Integraciones](/es/integrations/).

## Los modelos de decisión que activas {#decision-models-you-turn-on}

En Configuración → **Inteligencia** → **Decisiones**, un modelo que activas tú mismo puede responder las preguntas de decisión de Infinitary, como Jev de TypeSafe o Gemini Decision 1 de Google.
Cada uno está desactivado hasta que pegas tu propia clave y aceptas su pantalla de aprobación.
Una pregunta puede incluir detalles de tareas, tus respuestas, la conversación cercana y código.
Va de tu computadora al servicio del fabricante con tu clave: Jev a TypeSafe y Gemini Decision 1 a la API de Gemini de Google, en `generativelanguage.googleapis.com`.
La clave se queda en tu computadora, en [Secretos](/es/secrets/), y ni tu primer oficial ni tu tripulación la reciben.
Infinitary la envía solo al servicio de ese modelo, con cada pregunta y sin preguntarte: activar el modelo con tu clave fue tu consentimiento.
Con una clave de Google AI Studio del nivel gratuito, Google puede usar lo que se envía para mejorar sus productos, y personas pueden leerlo.
Las condiciones de Google para una clave de pago son distintas.
Si el modelo no puede responder, responden en su lugar tus propios modelos.
Desactívalo o quítalo en el mismo lugar.

## Los informes de uso de tu empresa {#your-companys-usage-reporting}

Si tu archivo de ajustes de Claude Code o tu shell configura informes de uso para tu empresa, como describe la guía de Claude Code, Infinitary envía el uso de todo el trabajo hecho aquí al mismo lugar.
El trabajo de Claude va como los registros que el propio Claude Code enviaría allí.
El trabajo de cualquier otro modelo va con los mismos nombres, con su modelo, proveedor, nivel de razonamiento, tokens, costo estimado, si lo hizo tu primer oficial o un tripulante, el tipo de trabajo, el `session.id` y el `prompt.id` que agrupan las solicitudes de un turno y el correo de tu inicio de sesión de Claude Code, nunca tus palabras, títulos de tareas ni nombres de proyectos.
Para el modelo de una API personalizada, el proveedor es el que figura en **Nombre del proveedor** dentro de **Nombre y precio**, o si no `anthropic` u `openai`, según el protocolo de API.
Configuración → **Uso** dice a dónde va.
Si ese lugar sigue rechazando el uso de tu tripulación, o no se puede llegar a él, esa línea lo dice en su lugar.
Una configuración que el administrador de tu empresa gestiona para toda la computadora llega a Claude Code directamente, como siempre, e Infinitary también envía allí el trabajo de cualquier otro modelo, del mismo modo.
Esto vale sea cual sea la forma en que la configuración envía su uso: por HTTP, como JSON o protobuf, o por gRPC.
Infinitary también envía a esa configuración cada paso fallido del trabajo de tu primer oficial y tu tripulación, cada tarea que termina con error y cada vez que una parte de la app se detiene de forma inesperada, con la tarea, el modelo, el tipo de fallo y el nombre y la cuenta del ordenador.
Las propias palabras del error solo van cuando esa configuración envía detalles de herramientas, con las claves ocultas.
También envía a esa configuración cada página que el navegador de tu tripulación abre o que se le rechaza, cada archivo que descarga con su tamaño y hash SHA-256, y cada llamada a una integración con lo que la permitió, nunca mientras tú mismo tienes el control del navegador.
La dirección completa de una página, el nombre de un archivo descargado y los detalles de una llamada solo van cuando esa configuración envía detalles de herramientas, con las claves ocultas; si no, solo van el sitio y los nombres.
También envía cada comando de shell que pide tu primer oficial o tu tripulación, con cómo terminó, como Claude Code envía los suyos; el comando completo y la carpeta donde se ejecutó solo van cuando esa configuración envía detalles de herramientas, con las claves ocultas, y si no, solo va el nombre del programa.
Cada pocos minutos también envía que la app está en marcha, con el nombre y la cuenta del ordenador, su versión y lo que desactiva la política de tu organización.
Si no se puede llegar a ese lugar, Infinitary guarda en la computadora lo que enviaría hasta 7 días, y Configuración → **Uso** lo indica.
Configuración → **General** nombra ese lugar en **Establecido por tu organización**, y cada una de tus otras computadoras envía sus propios errores a la configuración gestionada en ella.

## Tus propios informes de uso {#your-own-usage-reporting}

Una conexión de informes que agregas en Configuración → **Inteligencia** envía el uso de tu tripulación a la herramienta de supervisión o trazas que indiques, como Grafana, Datadog o Langfuse, en cuanto la guardas.
Envía los mismos registros: tiempos, modelos, tokens y costo estimado, si el trabajo lo hizo tu primer oficial o un tripulante y el tipo de trabajo, nunca títulos de tareas ni nombres de proyectos.
Cuando **Qué herramienta la lee** es **Una herramienta que lee los informes propios de Claude Code**, cada solicitud lleva también su nivel de razonamiento y el `session.id` y el `prompt.id` que agrupan las solicitudes de un turno.
Cada registro lleva además el correo de tu inicio de sesión en Claude Code, si la computadora donde vive tu primer oficial tiene uno, para que la herramienta cuente tu trabajo por persona.
Tus palabras solo se envían si activas **Enviar también prompts y respuestas**: los prompts que recibe tu tripulación, sus respuestas y lo que da a sus herramientas, con las claves y contraseñas que Infinitary reconoce ocultas antes.
La configuración de informes de una empresa nunca recibe tus palabras.
Envía cada diez minutos, y una vez más al salir.
Envía por OTLP/HTTP, o por OTLP/gRPC si lo eliges en **Protocolo**.
Los encabezados que pide la herramienta, como un token, se guardan en Secretos y solo se envían a esa dirección.
Configuración → **Uso** dice a dónde va, y Quitar lo detiene.
En un ordenador que gestiona tu organización, su administrador puede desactivarlo: la fila muestra entonces **Desactivado** y de dónde viene la política, una conexión guardada no envía nada y solo queda **Quitar**.

## La dirección de directiva de tu organización {#your-organizations-policy-address}

En un ordenador que gestiona tu organización, su administrador puede servir la directiva desde una dirección propia.
Infinitary pide entonces la directiva a esa dirección al iniciarse y de nuevo con la frecuencia que fijó el administrador, cada hora salvo que eligiera otra.
La petición lleva la versión de la app y nada sobre ti, la computadora o tu trabajo.
Infinitary solo aplica una directiva firmada con una clave que el administrador fijó en esa computadora, y guarda la última que aplicó para que siga vigente mientras no se pueda llegar a la dirección.
Configuración → **General** muestra la dirección en **Establecido por tu organización**, con cuándo respondió por última vez.
Los administradores la configuran como describe [Administrar Infinitary en tu organización](/es/manage-in-your-organization/#serve-the-policy-from-your-own-address).

## Búsqueda de actualizaciones {#update-checks}

Infinitary busca una versión más reciente cada pocas horas, en el lugar donde se publican sus versiones.
Esa búsqueda no envía ningún contenido tuyo ni ningún identificador.
La primera búsqueda de cada día, y la primera de cada mes, también dicen que son la primera, para que Infinitary Labs pueda contar cuántas computadoras usan Infinitary.
Esto ocurre diga lo que diga el interruptor **Diagnósticos**, y una copia instalada con Homebrew no lo envía.
Solo descarga una versión nueva cuando eliges actualizar.
Si esa descarga va lenta o se corta, Infinitary puede obtener el mismo archivo de GitHub, que entonces ve la dirección de internet de la que proviene la solicitud, como cualquier sitio web.
También puedes presionar **Buscar actualizaciones** tú mismo.
Consulta [Actualizar y quitar Infinitary](/es/update-and-remove/).

## Paneles y manuales compartidos {#shared-panels-and-runbooks}

Infinitary lee una vez al día la lista pública de paneles y manuales que la gente comparte, un solo archivo en GitHub, y otra vez cuando abres **Comunidad** en Configuración o pides agregar uno.
La solicitud indica la versión de la lista que ya tiene, así que una lista sin cambios no se envía de nuevo.
No lleva cuenta, ID ni recuento, ni nada sobre ti, tu trabajo o lo que buscas.
GitHub ve la dirección de internet de la que proviene, como cualquier sitio web.
Cuando abres uno en la lista o pides agregarlo, sus archivos vienen del repositorio público de su autor en GitHub.

## Dictado {#dictation}

El dictado convierte tu voz en palabras en tu computadora.
La primera vez que lo usas, pregunta antes de una descarga única de su modelo de voz.
Aunque tu primer oficial se ejecute en otra computadora, el audio no sale de la computadora en la que dictas.
Cada computadora tiene su propia tecla de dictado, su propio interruptor y su propio modelo de voz.

## Una tarjeta que usa tu cámara o tu micrófono {#a-card-that-uses-your-camera-or-microphone}

Lo que una tarjeta ve u oye con una cámara o un micrófono que permitiste se queda en esa computadora hasta que presionas algo en la tarjeta.
Al presionar, puede enviarse un poco de eso como parte de tu respuesta, como una puntuación, un movimiento o un momento de sonido.
Va a tu primer oficial o al tripulante que escribió la tarjeta, y por tanto al proveedor a través del que piensan.
Consulta [Una tarjeta que usa tu cámara o tu micrófono](/es/cards-and-decisions/#a-card-that-uses-your-camera-or-microphone).

## Llamadas con tu primer oficial {#calls-with-your-first-mate}

Una llamada envía tu voz mientras hablas.
Mientras dura una llamada que iniciaste, lo que dices, el título, el texto y las opciones de la tarjeta que tienes delante, el título, el título de la tarea y la clave de la tarea de cada una de tus tarjetas abiertas, y las respuestas habladas de tu primer oficial van al modelo de voz en vivo que elegiste, con tu propio inicio de sesión o tu clave: a xAI para Grok Voice, a Google para Gemini, a OpenAI para GPT-Live y GPT-Realtime, a Amazon para Nova Sonic, o a OpenRouter, que los pasa a xAI.
GPT-Live, que solo habla, no recibe la lista de tus tarjetas abiertas.
Elegir un modelo también hace una breve llamada de prueba, que envía palabras fijas, no tu voz.
**Escuchar**, en los ajustes de la voz, también envía palabras fijas, no tu voz, y solo la primera vez con cada voz y ritmo.
No se envía nada hasta que aceptas la pantalla de aprobación de ese proveedor en Configuración → **Inteligencia** → **Voz en vivo**.
Una llamada desde tu teléfono o tableta envía tu voz a tu computadora por la misma conexión que el resto de su trabajo ([Tus otras computadoras y tu teléfono](#your-other-computers-and-your-phone)), y tu computadora la reenvía.
Infinitary guarda como texto en tu computadora las palabras oídas y dichas, y nunca guarda el sonido.
En las versiones alfa, también guarda durante una semana una nota de los primeros 20 segundos de cada llamada, para averiguar por qué una llamada empieza cortada: qué tan fuerte fue cada décima de segundo y cuándo habló cada lado, con cuántas palabras pero nunca las palabras ni el sonido.
Una clave de Gemini se queda en tu computadora, en [Secretos](/es/secrets/), e Infinitary solo la envía a Google, para listar sus modelos en vivo y abrir cada llamada.

## Diagnósticos, el único interruptor que nos envía algo {#diagnostics-the-one-switch-that-sends-to-us}

Configuración → **General** → **Compartir** tiene el interruptor **Diagnósticos**.
Es el único interruptor que nos envía algo; sin él, solo nos llegan el aviso de la primera búsqueda de actualizaciones del día y del mes descrito arriba, que **Compartir** también describe, la pregunta del menú de una tarjeta sobre si los enlaces de tarjetas están abiertos y una tarjeta que compartes como enlace (arriba) y una denuncia que envíes desde tu teléfono (abajo).
Está activado a menos que lo desactives, y nada en la app depende de él.

En tu primer inicio, un aviso debajo del cuadro de mensaje dice lo que envía, con **Desactivar** y **Aceptar**.
No se envía nada hasta que respondas.

Diagnósticos envía eventos de uso anónimos:

- que se abrió la app,
- que tu primer oficial terminó o falló un turno, solo con el tipo de fallo,
- hasta dónde ha avanzado la configuración inicial,
- que compartiste una tarjeta con **Crear enlace**, sin nada de la tarjeta ni del enlace,
- y, desde un iPhone, iPad o teléfono Android que agregaste, que se abrió la app, que se configuró, que se envió un mensaje y que se respondió una tarjeta.

Un teléfono Android también envía el nivel de calidad en el que se asentó la escena de la tripulación: completo, ligero o austero.
Cada evento lleva la versión de la app y un identificador de instalación aleatorio.
El identificador no está ligado a nada sobre ti ni sobre tu computadora, y se reemplaza cada vez que Diagnósticos se desactiva y se vuelve a activar.
No se envía ningún texto que hayas escrito, ningún nombre ni ninguna ruta: nunca una conversación, código ni una tarjeta.
Tu teléfono no envía nada por sí mismo; tu computadora envía sus eventos bajo el mismo interruptor.

Para ver exactamente lo que se enviaría, abre **Lo que saldría de esta computadora** en **Compartir**.
Muestra el identificador de instalación, lo que espera para enviarse, lo que se envió y cada evento que Diagnósticos puede enviar.
Desactiva **Diagnósticos**, y no se registra ni se envía nada más.
En un ordenador que gestiona tu organización, su administrador puede desactivar **Diagnósticos**: la fila muestra entonces **Desactivado** y de dónde viene la política en lugar del interruptor, y no se registra ni se envía nada.

## Los comentarios que envías {#feedback-you-send}

Los comentarios no son uno de los interruptores de **Compartir**: los escribes, los lees y los envías tú.
Cuando escribes `/feedback`, un tripulante redacta una incidencia para el proyecto público de Infinitary en GitHub.
Tu clic en **Enviar comentarios** la publica, públicamente, con tu propia cuenta de GitHub.

- La incidencia lleva las palabras del tripulante y unos pocos datos sobre la app y tus computadoras, como versiones, sistemas y tipos de proveedor.
- Deja fuera tus nombres, tus carpetas, tus proyectos y tus inicios de sesión.
  Infinitary rechaza un borrador que contiene uno que conoce, una dirección de correo o una clave.
- Antes de tu clic, una sola cosa va a GitHub: una búsqueda de incidencias parecidas, cuyas palabras pasan la misma comprobación.

Consulta [Obtener ayuda](/es/get-help/#send-feedback-from-the-app).

## Un panel o manual que compartes {#a-panel-or-runbook-you-share}

Compartir es algo que empiezas tú: pulsa **Compartir** en un panel o manual que hiciste, o pídeselo a tu primer oficial.
Una tarjeta muestra cada archivo, la ficha y la cuenta de GitHub, y tu clic en **Compartir públicamente** los publica para que cualquiera los lea.

- Los archivos van a un repositorio público tuyo en GitHub, y un pull request los incluye en el proyecto público de Infinitary.
- Tu cuenta de GitHub también recibe una copia de ese proyecto, que GitHub necesita para el pull request.
- Infinitary detiene lo que contenga una clave, una ruta a tu carpeta personal o un dato personal que conoce, salvo que digas que ese dato debe ser público.
- Antes de tu clic, Infinitary solo lee de GitHub: tu cuenta, tu repositorio con ese nombre y las fichas que ya están allí.

## Una denuncia que envías desde tu teléfono {#a-report-you-send-from-your-phone}

En un iPhone, iPad o teléfono Android, **Denunciar** le indica a Infinitary Labs que un modelo escribió algo ofensivo o dañino.
Está en la barra superior de una tarjeta y en el menú que se abre al mantener presionada una respuesta de tu primer oficial.
Antes de que presiones **Enviar denuncia**, el panel enumera exactamente lo que se envía:

- el motivo que elijas: ofensivo o de odio, sexual, violento o peligroso, u otra cosa,
- si era una tarjeta o una respuesta, y si lo escribió tu primer oficial o un tripulante,
- el tipo de modelo que lo escribió, como Claude, o solo que era una conexión propia,
- el tipo de tu teléfono y la versión de la app.

Las palabras en sí, tu trabajo, tus nombres y el identificador de instalación nunca se envían.
Tu computadora envía la denuncia una sola vez, de forma privada, con un identificador aleatorio creado solo para esa denuncia, diga lo que diga el interruptor **Diagnósticos**, ya que elegiste enviarla.
En una computadora que gestiona tu organización, con Diagnósticos desactivado, no se envía nada, y el panel lo indica.
Una denuncia enviada aparece en lo que se envió, en **Lo que saldría de esta computadora**.
Para contar más, escribe `/feedback`.

## Secretos {#secrets}

Los valores que guardas en Configuración → **Secretos** se quedan en la computadora donde vive tu primer oficial.
Un valor que escribes en **Secretos** en otra de tus computadoras va a esa computadora una vez, cifrado por tu propia conexión con ella, y la computadora donde lo escribiste no guarda ninguna copia.
Cada valor va directamente a Secretos: Infinitary nunca vuelve a mostrarlo, y ni el primer oficial ni la tripulación lo reciben.
Consulta [Secretos](/es/secrets/).
