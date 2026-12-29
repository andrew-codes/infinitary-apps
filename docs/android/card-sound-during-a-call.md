# A card's sound clip during a call

A card's sound clip asks for the phone's sound as it starts (`CardSound`).
While a call with the first mate is on, it plays without asking,
since the call ends when its own request loses the sound (`PhoneCallSound`).
Once the call is over, the clip asks again at its next start (`CardSoundCallTest`).
