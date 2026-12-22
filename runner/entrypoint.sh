#!/bin/sh
# Starts the virtual screen and sound for one game room, then the engine.
# Arguments are fixed by the image, so the controller cannot pass a command.
set -eu
mkdir -p "$XDG_RUNTIME_DIR"
chmod 0700 "$XDG_RUNTIME_DIR"
Xvfb "$DISPLAY" -screen 0 1280x720x24 -nolisten tcp &
pipewire &
wireplumber &
exec "$OPENBOR_HOME/OpenBOR" "$OPENBOR_HOME/game"
