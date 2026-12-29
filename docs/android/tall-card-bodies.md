# A card taller than Compose can measure

A card's page tells the app how tall it drew, and it can say any height:
a part as tall as its own window, such as `height:100vh`, beside other words grows for as long as it is shown, since the window follows the page.
`CardBody` hands on at most 100,000 dp.

Compose keeps a layout's width and height in one number.
In a window under 8,191 pixels wide it can measure 262,142 pixels of height, and it ends the app over more ("Can't represent a width of 0 and height of 350000 in Constraints").
That is 87,381 dp on a phone of 480 dpi and 74,898 on one of 560, so a limit in dp cannot hold for every phone.

`pageHeight` turns the height a page says into one Compose can measure, in pixels at the density of the layout.
It is worked out where the page is laid out, not as the page says its height, because Home saves that height to hold the card's place and a display size setting can change the density in between.
A new place laid out at a height a page says, with no limit of its own, uses it too.
The body and a merge card's status line do, and so does the place each keeps until it is drawn again.

A card past the limit keeps the app open and scrolls to the limit; what its page drew past that does not show.

`PageHeightTest` holds the limit at every height and density, and `TallCardBodyTest` holds Home's card and its status line to it on the JVM, with a stand-in for the web view.
