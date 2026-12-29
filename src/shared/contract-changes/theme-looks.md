A saved own color theme, in the look's `ownColorThemes` and in the own list's `themes`, may carry `look`: corners, lines, glow, quiet text and the scroll bar, each optional.
Each theme `inf:settings:own-themes:get` answers may carry `look` too: the properties the app worked out from it, which a view lays over the theme's `tokens` in cards and panels only.
A view without this change reads the themes strictly, so it is sent each one without its look and draws its six colors.
A home without this change is sent a joining list without looks, and keeps the colors.
