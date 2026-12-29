# A Bluetooth headset on Android 10 and 11

Android 10 and 11 let no app name the device a call plays on.
A call plays on a Bluetooth headset there, and hears its microphone, only while the headset's voice link is up.
So the app asks for that link (`startBluetoothSco`) and waits up to 5 seconds for it, as it waits for a headset on Android 12 (`routeByLink`, `PhoneCallSound.kt`).
A headset whose link does not come, or drops, leaves the call on the loudspeaker, and the app says so.
The app asks once each time a headset becomes the call's, and gives the link back when another device takes the call or it ends.

`PhoneCallLinkTest` holds the call against these versions' own routing rules.
A call waits for the headset's link and plays on the loudspeaker without it.
It tries every order of four events: a Bluetooth headset, wired headset or hearing aid coming or going, and the link coming, failing or dropping.
After each one the app says where the phone plays the call, which is never the earpiece.
