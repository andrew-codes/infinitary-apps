---
title: Compartir una tarjeta como enlace
description: Envía una tarjeta a quien quieras como una página web que puede leer, en la que puede votar y dejar notas, ve en Infinitary lo que dijeron y termina el enlace cuando acabes.
---

Puedes compartir una tarjeta como enlace.
Quien tenga el enlace ve la tarjeta en una página web, dibujada como la dibuja Infinitary, en una computadora o un teléfono.
Puede votar sus opciones y botones y dejar notas sobre sus palabras e imágenes, en vivo con todos los demás que tienen el enlace, y tú ves lo que dijeron en la tarjeta en Infinitary.
No hay cuentas ni permisos: el enlace es el acceso.

## Compartir una tarjeta {#share-a-card}

Abre el menú **⋯** de la tarjeta, en su esquina superior, y elige **Compartir…**, justo después de **Buscar en esta tarjeta**.
O presiona ⇧⌘S (Ctrl+Shift+S en Linux y Windows) para compartir la tarjeta que ves.
En un iPhone, iPad o teléfono Android, **Compartir…** está en el menú **⋯** de la tarjeta, en su barra superior.
Se abre el panel para compartir.
Nada sale de tu computadora hasta que presionas **Crear enlace**.

El panel muestra la página que verán los demás, y lo que puedes cambiar antes de que salga:

- **Palabras que ocultar**: selecciona palabras en la página y presiona **Ocultar palabras seleccionadas**, o escríbelas. Se ocultan en todos los lugares donde aparecen.
- **Datos privados encontrados**: las rutas de archivo, los nombres de tus computadoras, las direcciones de correo electrónico y las direcciones de red quedan ocultos hasta que los muestres. También queda oculto un valor que sigue a un nombre como `API_KEY=`, `token:` o `--password`: aparece en la lista como **Posible contraseña o clave**, porque puede ser texto normal. Las claves y los tokens en un formato que Infinitary conoce nunca se muestran.
- **Imágenes**: el texto dentro de una imagen no se detecta, así que excluye una imagen que muestre algo privado. Las imágenes pierden sus metadatos ocultos, como dónde se tomaron.
- **Tu nombre en la página**: opcional. Nadie lo comprueba.
- **Duración del enlace**: cuántos días sigue abierto el enlace.

Algunas cosas nunca salen: el hilo de la tarjeta, sus versiones anteriores, la tarea, el proyecto y el modelo, y tu respuesta.
Los archivos adjuntos se quedan en tu computadora, y la página solo muestra su nombre; una grabación o un sonido aparece como su imagen fija.
Una tarjeta que ejecuta scripts propios solo muestra una página de aviso en la web, y el panel lo dice antes de que crees el enlace.

Las tarjetas que inician sesión, pagan, abren un secreto o piden tu consentimiento no se pueden compartir, ni tampoco las tarjetas que plantea el propio Infinitary.

## Vista previa en publicaciones y chats {#preview-in-posts-and-chats}

Cuando publicas un enlace, las apps muestran con él una imagen y un título.
El panel para compartir muestra exactamente lo que mostrarán: tu nombre, si la tarjeta pide opinión o es para leer, cuántas opciones tiene y hasta cuándo está abierta, nunca una palabra de la tarjeta.
Quien vea el enlace los ve, las apps pueden conservarlos después de que el enlace termine, y nuestro servicio para compartir puede leerlos mientras responde a una solicitud del enlace.

Desactiva **Vista previa en publicaciones y chats** para mostrar la misma imagen que cualquier otro enlace; el siguiente enlace empieza con tu última elección.
Una tarjeta que ejecuta scripts siempre muestra esa imagen.
Para añadir una vista previa a un enlace que ya creaste, presiona **Actualizar enlace** y vuelve a copiar el enlace, porque su dirección cambió.
El panel ofrece esto solo mientras nuestro servicio para compartir acepta vistas previas.

## Después de compartir {#after-you-share}

Presiona **Copiar enlace** y envía el enlace como quieras.
En un teléfono, **Crear enlace** abre el menú para compartir del propio teléfono.

- **Actualizar enlace** envía la versión actual de la tarjeta, cuando cambió después de que la compartiste. La página dice que se actualizó.
- **Terminar enlace** borra de la web la tarjeta, sus votos y sus notas.
- **Mostrar lo que decida**: cuando respondes la tarjeta, la votación se cierra y la página solo dice que decidiste. Activa esto para mostrar también lo que elegiste. Una vez mostrado, sigue visible.

Configuración → **General** lista cada enlace abierto en **Enlaces de tarjetas**, debajo de **Compartir**, donde puedes copiar o terminar cada uno.
**Restablecer Infinitary** termina primero cada enlace abierto, y **Eliminar los datos de las tareas** termina los enlaces de las tarjetas que quita.

## Lo que puede hacer quien tiene el enlace {#what-people-with-the-link-can-do}

Una persona ve cómo se reparten los votos de una pregunta una vez que votó en ella; antes, solo cuántos votaron.
Los botones de la tarjeta pasan a ser **¿Qué harías tú?** debajo de la tarjeta, donde cada uno es un voto, nunca una acción.
Una nota señala palabras seleccionadas, una parte de la tarjeta o un lugar en una imagen, y otros pueden responderla.
Antes del primer voto o la primera nota de un navegador, una comprobación confirma que hay una persona.
El nombre es opcional, y la página siempre lo muestra como no comprobado.

Cualquiera con el enlace puede denunciarlo, y las denuncias desde tres redes pausan la página.

## Lo que llegó desde el enlace {#what-came-in-from-the-link}

Una tarjeta compartida muestra cuántos votos y notas tiene su enlace, justo antes de su menú **⋯**.
Presiónalo para abrir **Desde el enlace**: cada voto con los nombres de quienes votaron, y cada nota con su lugar en la tarjeta y sus respuestas.
**Usar en mi respuesta** cita una nota en tu respuesta, y **Quitar** borra una nota y sus respuestas de la página y de Infinitary.
Los votos y notas nuevos cambian los recuentos y no te envían ninguna notificación.
Lo que escriben los demás solo llega a tus ventanas y teléfonos, nunca a tu primer oficial ni a tu tripulación.

## Enlaces gratuitos {#free-links}

Compartir es gratis por ahora, con límites: hasta 10 enlaces abiertos, cada uno de hasta 30 días.
En tu primera semana compartiendo, el límite es de 3 enlaces de hasta 7 días; el panel para compartir dice cuándo crece.

## Sellada para que no podamos leerla {#sealed-so-we-cannot-read-it}

La tarjeta se sella en tu computadora con una clave que forma parte del enlace, después del `#`.
Los navegadores nunca envían esa parte, así que el servicio para compartir solo guarda lo que no puede abrir.
La primera vez que un navegador abre un enlace, su página lo indica, y el servicio para compartir cuenta un espectador, sin dirección y sin nada que identifique el enlace ni el navegador.
La imagen y el título de **Vista previa en publicaciones y chats** son la única parte que puede leer, y solo mientras responde a una solicitud del enlace.
Consulta [Lo que sale de tu computadora](/es/what-leaves-your-computer/#a-card-you-share-as-a-link).

Una organización puede desactivar la función de compartir con `disableCardSharing`; consulta [Administrar Infinitary en tu organización](/es/manage-in-your-organization/).
