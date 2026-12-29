<h1 align="center">Infinitary</h1>

<p align="center">
  <a href="https://github.com/infinitary-labs/infinitary-apps/releases/latest"
    ><img
      alt="Versión"
      src="https://img.shields.io/github/v/release/infinitary-labs/infinitary-apps?style=flat-square&label=release"
  /></a>
  <a href="https://getinfinitary.com/downloads/"
    ><img
      alt="Plataforma"
      src="https://img.shields.io/badge/platform-macOS%20%7C%20Linux%20%7C%20Windows-blue?style=flat-square"
  /></a>
  <a href="https://x.com/getinfinitary"
    ><img
      alt="X"
      src="https://img.shields.io/badge/X-@getinfinitary-black?style=flat-square"
  /></a>
  <a href="https://discord.gg/Wsy2NpnZDu"
    ><img
      alt="Discord"
      src="https://img.shields.io/discord/1439901831038763092?style=flat-square&label=discord"
  /></a>
</p>

<h3 align="center">Tu propio estudio de IA.</h3>

[English](README.md) · [العربية](README.ar.md) · [Deutsch](README.de.md) · [Español](README.es.md) · [Français](README.fr.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Português (Brasil)](README.pt-BR.md) · [Русский](README.ru.md) · [Tiếng Việt](README.vi.md) · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-Hant.md)

Ejecuta agentes a toda velocidad. El entorno definitivo para las mentes más ambiciosas.

<table>
  <tr>
    <td>
      <a href="https://youtu.be/qAfbI1Y8hzk">Ver la sesión de programación en YouTube</a><br />
Dos horas de trabajo real con Infinitary.
    </td>
    <td>
      <a href="https://youtu.be/qAfbI1Y8hzk"><img src="https://i.ytimg.com/vi/qAfbI1Y8hzk/maxresdefault.jpg" alt="Ver la sesión de programación en YouTube" width="240" /></a>
    </td>
  </tr>
</table>

Infinitary es una aplicación de escritorio gratuita y de código abierto para macOS, Linux y Windows. Dile a un único primer oficial qué quieres, por escrito o manteniendo pulsada una tecla mientras hablas. Él planifica el trabajo y asigna cada tarea a un tripulante, un agente de IA que se ocupa solo de esa tarea en su propia copia de trabajo. El trabajo vuelve en forma de tarjetas: una decisión que tomar o un resultado que ver.

Funciona con la IA que ya pagas: Claude, Codex (ChatGPT), Grok, Copilot, Kimi Code, OpenRouter, Amazon Bedrock o una API personalizada.

**[Descargar para macOS](https://getinfinitary.com/downloads/#macos)** · **[Linux](https://getinfinitary.com/downloads/#linux)** · **[Windows (experimental)](https://getinfinitary.com/downloads/#windows)** · **[iPhone y iPad](https://apps.apple.com/app/infinitary/id6838484382)**

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="resources/readme/studio-dark.webp" />
    <img src="resources/readme/studio-light.webp" alt="La ventana completa de Infinitary muestra una tarjeta de fusión con una comparación del antes y el después y otras dos tareas en curso" width="800" />
  </picture>
</p>

## No tienes que vigilar sesiones.

**Un primer oficial coordina todo tu trabajo.** Infinitary es del creador de [firstmate](https://github.com/kunchenguid/firstmate). Hablas con un solo primer oficial, que planifica tu pedido, asigna cada tarea a un equipo de tripulantes y hace el seguimiento. Varios tripulantes trabajan a la vez, cada uno en su propia tarea.

## Sin muros de texto.

**Las decisiones vuelven en un mazo de tarjetas.** No tienes que estar pendiente. Al volver encuentras el trabajo terminado o una tarjeta que muestra exactamente lo que necesitas decidir. Cada tarjeta muestra qué cambió y aporta pruebas: imágenes, grabaciones y resultados de pruebas.

## Sin diffs que revisar.

**La tripulación presenta riesgos, pruebas y arquitectura.** Infinitary orienta a tus modelos de lenguaje para que escriban buen código desde el principio, con un entorno de ingeniería riguroso. Un tripulante ejecuta las pruebas y comprobaciones de tu proyecto. Un cambio puede recibir una revisión independiente y se demuestra que funciona antes de que te llegue. Por defecto, tu tripulación te pregunta antes de fusionar. Tú decides cuánto hace por su cuenta.

## Sin ataduras a un proveedor.

**Tus equipos. Tus suscripciones de IA.** Los modelos de IA se ejecutan en tu proveedor con las suscripciones, claves o endpoints personalizados que ya tienes. Tu trabajo llega allí directamente desde tu equipo. Inicia sesión con Claude, Codex (ChatGPT), Grok, Copilot, Kimi Code, OpenRouter, Amazon Bedrock o una API personalizada. Añade una sola vez tus otros Mac, equipos Linux y PC con Windows: se conectan a través de tu propia red privada.

## Y más

- **Selección inteligente de modelos.** Aprovecha toda la potencia de cada modelo de IA que tengas. Infinitary elige el adecuado para cada tarea.
- **Pensamiento subconsciente.** Los modelos del Sistema 1, como Jev, toman las decisiones rápidas mientras tus modelos más grandes resuelven lo difícil.
- **Automatiza el trabajo repetitivo.** Delega las tareas rutinarias en tu primer oficial y observa cómo las resuelve. Sigue los horarios que configures, contesta preguntas de investigación en una tarjeta y maneja una página web mientras miras.
- **Adáptalo a ti.** Pide a tu primer oficial [widgets personalizados](https://docs.getinfinitary.com/panels/) para que Infinitary haga justo lo que necesitas. Dile cómo prefieres trabajar y lo recordará para todas las tareas posteriores.

Mira cómo funciona todo en [getinfinitary.com](https://getinfinitary.com).

## Instalación

Descarga Infinitary desde la página de descargas:

- **[Descargar para macOS](https://getinfinitary.com/downloads/#macos)**
- **[Descargar para Linux](https://getinfinitary.com/downloads/#linux)**
- **[Descargar para Windows (experimental)](https://getinfinitary.com/downloads/#windows)**

El instalador de Windows aún no está firmado con un certificado que Microsoft verifique, así que Windows muestra dos avisos antes de instalarlo. La página de descargas indica qué elegir en cada aviso.

Homebrew es una alternativa para instalarlo en un Mac si prefieres no usar la descarga. La copia instalada con Homebrew se actualiza a través de Homebrew, no desde la aplicación.

```sh
brew install --cask infinitary-labs/tap/infinitary
```

Qué necesitas:

- Un Mac con chip de Apple o Intel, un equipo Linux con chip x64 o ARM64, o un PC con Windows 11 y chip x64 (experimental).
- Al menos una suscripción de IA o una clave de API. Para usar Claude, instala primero Claude Code; Infinitary utiliza tu copia.
- Lo ideal es un equipo que permanezca encendido. El primer oficial trabaja mientras ese equipo está activo, y tus otros dispositivos se conectan a él allí.

Infinitary para iPhone y iPad está en el [App Store](https://apps.apple.com/app/infinitary/id6838484382).

## Qué sale de tu equipo

Tu trabajo va al proveedor de modelos que elijas y a GitHub o GitLab si el proyecto se aloja allí. No recibimos nada de lo que escribes. Una versión instalada envía eventos de uso anónimos, como la apertura de la aplicación o el avance en la configuración inicial, con un identificador de instalación aleatorio. Te avisa en el primer inicio. Puedes desactivarlo en Configuración → General → Compartir. Independientemente de este ajuste, la primera búsqueda de actualizaciones del día y del mes de una versión instalada indica que es la primera, sin identificador, para que podamos contar los equipos que usan Infinitary. Una versión que compiles desde este código fuente no envía nada. La [política de privacidad](https://getinfinitary.com/privacy/) y la página [Qué sale de tu equipo](https://docs.getinfinitary.com/what-leaves-your-computer/) dan más detalles.

## Documentación y comunidad

- [Documentación](https://docs.getinfinitary.com/): cómo se desarrolla una tarea, tarjetas, proyectos, automatización y paneles.
- [Discord](https://discord.gg/Wsy2NpnZDu): preguntas y lo que crea la comunidad.
- [X](https://x.com/getinfinitary): noticias y nuevas versiones.
- [Versiones](https://github.com/infinitary-labs/infinitary-apps/releases): qué cambió en cada versión.
- [Registro de paneles y manuales](https://github.com/infinitary-labs/infinitary-apps/tree/registry): paneles y manuales que la gente comparte, y cómo publicar los tuyos.

## Compilar desde el código fuente

```sh
git clone https://github.com/infinitary-labs/infinitary-apps.git
cd infinitary-apps
pnpm install
pnpm dev
```

Al ejecutarlo desde el código fuente, se abren [tus datos guardados](docs/saved-data-compatibility.md#a-run-from-source), igual que en la aplicación instalada. Cierra primero la aplicación instalada. Si prefieres usar datos desechables, asigna una carpeta vacía a `INFINITARY_USER_DATA_DIR`. Las páginas de [`docs/`](docs/README.md) cubren las [actualizaciones desde el código fuente](docs/alpha.md#updates-from-source) y la [firma local de código](docs/local-code-signing.md).

## Contribuir

Los pull requests son bienvenidos. [CONTRIBUTING.md](CONTRIBUTING.md) explica el acuerdo de licencia para colaboradores, cómo se comprueba un cambio y cómo notificar un problema de seguridad.

## Licencia

Infinitary Labs, Inc. publica su propio código y documentación bajo la [licencia MIT](LICENSE). [NOTICE](NOTICE) identifica los componentes con licencias independientes e indica los créditos.

## Historial de estrellas

<a href="https://www.star-history.com/?repos=infinitary-labs%2Finfinitary-apps&type=date&legend=top-left">
 <picture>
   <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/chart?repos=infinitary-labs/infinitary-apps&type=date&theme=dark&legend=top-left" />
   <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/chart?repos=infinitary-labs/infinitary-apps&type=date&legend=top-left" />
   <img alt="Gráfico del historial de estrellas" src="https://api.star-history.com/chart?repos=infinitary-labs/infinitary-apps&type=date&legend=top-left" />
 </picture>
</a>
