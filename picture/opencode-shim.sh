#!/bin/bash
# Stands where OpenCode is installed: every call but the running program stalls while asked to.
if [ "$1" != acp ] && [ -e "__PICTURES__/hang" ]; then /bin/sleep 90; fi
if [ "$1" = acp ]; then
  # What the app says to the program is kept; the program itself takes this process's place.
  exec "__REAL__" "$@" < <(/usr/bin/tee -a "__PICTURES__/acp-in.log")
fi
exec "__REAL__" "$@"
