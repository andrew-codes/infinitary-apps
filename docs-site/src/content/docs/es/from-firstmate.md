---
title: Migrar desde kunchenguid/firstmate
description: Trae tus proyectos, tareas en cola, preferencias fijas y archivos de secretos desde una carpeta de kunchenguid/firstmate a Infinitary sin modificar esa carpeta.
---

Si has estado llevando proyectos con [kunchenguid/firstmate](https://github.com/kunchenguid/firstmate) en un terminal, Infinitary puede migrar tu configuración en dos decisiones.
Tu carpeta de `kunchenguid/firstmate` nunca se modifica, así que sigue funcionando durante la migración y después de terminar.

## Cómo funciona una migración {#how-a-move-works}

1. Presiona **Traer mis proyectos** debajo de las sugerencias del primer inicio, presiona **Migrar una configuración de kunchenguid/firstmate** en Configuración → **Proyectos** (o ejecuta el comando con el mismo nombre), o pídeselo directamente al primer oficial indicando la ruta de tu carpeta de `kunchenguid/firstmate`.
   En la computadora de tu primer oficial, los botones y el comando abren el selector de carpetas y redactan el pedido con la ruta de esa carpeta en el cuadro de mensaje sin enviarlo.
2. Un tripulante lee esa carpeta y cualquier hogar local de segundos oficiales sin cambiar ningún archivo, y luego informa de los proyectos encontrados.
3. Tu primer oficial propone esos proyectos en la tarjeta de configuración de proyectos de Infinitary.
   Elige qué añadir y ajusta la configuración de cada proyecto antes de confirmar.
4. Cuando se hayan añadido los proyectos, el tripulante muestra una tarjeta para el resto: tareas en cola por proyecto, preferencias fijas redactadas como directrices, archivos de secretos por ruta y cualquier trabajo en curso.
5. Elige **Bring these over** para registrar las tareas elegidas, guardar las directrices elegidas e iniciar una tarea de traslado de secretos por cada archivo elegido.

Si no indicaste una carpeta, tu primer oficial te pide la ruta en una línea y nunca busca en tu disco.

## Qué se trae {#what-comes-over}

- **Proyectos**: cada proyecto registrado con un clon local pasa a ser un proyecto en Ajustes → **Proyectos**, con ajustes sugeridos de entrega, fusión y rigor según su postura en `kunchenguid/firstmate`.
  Un clon limpio con remoto llega como un clon nuevo en tu carpeta de proyectos; un proyecto sin remoto o con cambios solo locales se vincula donde está, con una nota que lo indica.
- **Tareas en cola**: los elementos en cola pasan a ser tareas planificadas conservando dependencias y notas, y los elementos retenidos a la espera de tu decisión pasan a ser tareas de plan que te preguntan en una tarjeta.
- **Preferencias fijas**: las preferencias de `data/captain.md` y los ámbitos de segundos oficiales se ofrecen una a una para que elijas qué se convierte en directriz fija.
  Una preferencia que permita a los agentes actuar sin preguntar nunca viene preseleccionada.
- **Archivos de secretos**: los archivos `.env` se ofrecen solo por su ruta y nunca se abren durante la migración.
  Cada archivo que marques inicia su propia tarea mediante [Secretos](/es/secrets/), donde eliges qué claves conservar sin que ningún agente vea un valor.

## Qué se queda atrás {#what-stays-behind}

- **Trabajo en curso**: las tareas activas en `kunchenguid/firstmate` se quedan allí de forma predeterminada para que dos sistemas nunca trabajen sobre la misma rama o pull request a la vez.
  Cuando una rama ya está subida sin nada pendiente, también puedes detener tú mismo ese agente y dejar que Infinitary tome el relevo.
- **Historial e informes**: las tareas terminadas, los archivos históricos y los informes pasados permanecen en tu carpeta de `kunchenguid/firstmate`.
- **Maquinaria sin equivalente**: vigilantes, backends de sesión, grupos de worktrees y modos ausente se sustituyen por la supervisión propia, las copias de trabajo y la app complementaria de Infinitary.
- **Hogares en otros ordenadores**: los hogares remotos de segundos oficiales accesibles por SSH se nombran sin leerse; añade ese ordenador en [Tus otros ordenadores](/es/your-other-computers/) para migrarlo también.

Retirar `kunchenguid/firstmate` o borrar su carpeta es siempre un paso tuyo una vez que haya aterrizado su trabajo en curso.

## Desactivar el manual {#turning-the-runbook-off}

El manual **Migrar desde kunchenguid/firstmate** empieza activado en Ajustes → **Manuales**.
Desactívalo allí si no piensas migrar desde `kunchenguid/firstmate`; consulta [Manuales](/es/runbooks/).
