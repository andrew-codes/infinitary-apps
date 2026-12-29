# Web views under the frost

Android's OpenGL renderer ends the app when it draws a WebView straight into an offscreen layer, such as the one the frost copies the screen into, while none of the WebView shows there:
it asks for a scratch surface as large as the part that shows, gets none for an empty part and draws into it anyway (`GLFunctorDrawable::onDraw`).
So every WebView the app draws extends `ClippedWebView`, whose render node clips to its bounds, and the renderer skips one that does not show.
A view's node takes that clip from its parent, and Compose's `AndroidView` holder turns it off, so the class turns it on again each time it joins a window.
A new kind of WebView that shows on screen extends the class too; the Settings script's WebView is never drawn.

The renderer copies a WebView that has a layer of its own instead of drawing it again:
a card body gets one from its card's rounded corners, and a panel's page asks for a hardware layer (`PanelPage`).
A WebView can still be without one, as when it is taller than the GPU's largest texture, so the clip does not depend on it.

The `web-view-frost` part (`WebViewUnderFrostTest`) draws a card body's,
a panel's and a picture's WebView with no layer outside a frosted surface on the emulator,
and fails with the app's process when the renderer draws one.
