The Secrets view and the restart lock add an optional `seal` reading for Linux TPM custody.
The optional `copyLocked` flag offers ordinary Unlock after the keyring refused a replacement while the TPM still opened the home.
A home omits both fields from older or non-controlling windows; those windows cannot recover a seal or unlock its copy.
Only a window that sees `recover` sends `recover: true` inside the Unlock password, so an ordinary unlock never authorizes replacement and an older home never receives that field.
