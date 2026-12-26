#!/bin/bash
# servers.sh up | login <box> | hit <case> <box> | heal <case> <box> | look <box>
set -uo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
D() { sudo docker "$@"; }
ip() { D inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' "$1"; }
case "$1" in
up)
  mkdir -p ~/.ssh; [ -f ~/.ssh/walk ] || ssh-keygen -q -t ed25519 -N '' -f ~/.ssh/walk; cp ~/.ssh/walk.pub "$here/key.pub"
  D build -q -t walkbox "$here"
  for b in claude-box codex-box helper-box; do
    sudo truncate -s 4G /mnt/$b.img; sudo mkfs.ext4 -q -m 0 /mnt/$b.img; sudo mkdir -p /mnt/$b; sudo mount -o loop /mnt/$b.img /mnt/$b
    c=$(D create walkbox); D cp -a $c:/home /mnt/$b/ > /dev/null; D rm $c > /dev/null; sudo chown -R 1001:1001 /mnt/$b/home/walk; sudo mkdir -p /mnt/$b/tmp /mnt/$b/vartmp; sudo chmod 1777 /mnt/$b/tmp /mnt/$b/vartmp
    D run -d --name $b --privileged --cgroupns=private --tmpfs /run --tmpfs /run/lock -v /mnt/$b/home:/home -v /mnt/$b/tmp:/tmp -v /mnt/$b/vartmp:/var/tmp walkbox > /dev/null
    printf 'Host %s\n  HostName %s\n  User walk\n  IdentityFile ~/.ssh/walk\n  IdentitiesOnly yes\n  StrictHostKeyChecking accept-new\n' $b "$(ip $b)" >> ~/.ssh/config
  done
  chmod 600 ~/.ssh/config; sleep 6
  for b in claude-box codex-box helper-box; do for i in 1 2 3 4 5 6 7 8 9 10; do ssh -o BatchMode=yes $b 'mkdir -p ~/w ~/mock; systemctl --user is-system-running' && break; sleep 2; done; ssh -o BatchMode=yes $b 'cat > ~/mock/mock.mjs' < "$here/mock.mjs" || { echo "SERVER $b NOT REACHED"; D logs $b | tail; D exec $b ls -lan /home /home/walk; exit 1; }; done; echo SERVERS UP ;;
login)
  ssh $2 'C=$(find ~/.brocrew/codex -path "*vendor*" -name codex -type f 2>/dev/null | head -1)
    [ -z "$C" ] || printf %s sk-fictional-walk-not-a-real-key | CODEX_HOME=$HOME/.brocrew/codex-home "$C" login --with-api-key 2>&1 | tail -1
    N=$(ls -d ~/.brocrew/node/v24*/bin/node); mkdir -p ~/.config/systemd/user
    printf "[Service]\nExecStart=%s %s/mock/mock.mjs 8765 /run/user/1001/turns.log\nRestart=always\n[Install]\nWantedBy=default.target\n" "$N" "$HOME" > ~/.config/systemd/user/walk-mock.service
    systemctl --user daemon-reload; systemctl --user enable --now walk-mock 2>&1 | tail -1; sleep 1; tail -1 /run/user/1001/turns.log' ;;
hit)
  case "$2" in
  program) D exec $3 pkill -STOP -f 'server.mjs serve' ;;
  provider) D exec $3 bash -c 'for p in $(pgrep -u walk); do c=$(tr "\0" " " < /proc/$p/cmdline); case "$c" in *server.mjs*|*mock.mjs*|*systemd*|*sd-pam*|*sshd*|*dbus*) ;; *claude*|*codex*) kill -STOP $p; echo stopped $(ps -o comm= -p $p);; esac; done' ;;
  whole) D pause $3 > /dev/null ;;
  network) i=$(ip $3); sudo iptables -I INPUT -s $i -j DROP; sudo iptables -I OUTPUT -d $i -j DROP ;;
  answers) i=$(ip $3); sudo iptables -I INPUT -s $i -j DROP; sudo iptables -I OUTPUT -d $i -j DROP; sudo tc qdisc del dev docker0 root ;; # after "late": what is still on its way to the server is thrown away too
  disk) D exec $3 bash -c 'dd if=/dev/zero of=/home/fill bs=1M 2>/dev/null; dd if=/dev/zero of=/home/fill2 bs=1k 2>/dev/null; df -h /home | tail -1' ;;
  esac ;;
heal)
  case "$2" in
  ended) D exec $3 pkill -KILL -f 'server.mjs serve' ;;
  program) D exec $3 pkill -CONT -f 'server.mjs serve' ;;
  provider) D exec $3 bash -c 'pkill -CONT -u walk' ;;
  whole) D unpause $3 > /dev/null ;;
  network) i=$(ip $3); sudo iptables -D INPUT -s $i -j DROP; sudo iptables -D OUTPUT -d $i -j DROP ;;
  answers) i=$(ip $3); sudo iptables -D INPUT -s $i -j DROP; sudo iptables -D OUTPUT -d $i -j DROP ;;
  disk) D exec $3 bash -c 'rm -f /home/fill /home/fill2; df -h /home | tail -1' ;;
  esac ;;
beats) # which commands left running still write, and which held turns were let go
  D exec $2 bash -c 'now=$(date +%s); for f in /home/walk/w/beat-*.txt; do [ -f "$f" ] && echo "$(basename "$f" .txt): $(wc -l < "$f") lines, last $((now-$(tail -1 "$f"))) s ago"; done; grep -oE "(BEGAN|LET GO|WHOLE) .*" /run/user/1001/turns.log | paste -sd"|"' | paste -sd'|' - ;;
hold) # name: every question to the model waits from now on; off: they are answered
  if [ "$3" = off ]; then D exec $2 rm -f /tmp/walk-hold; else D exec $2 bash -c "echo $3 > /tmp/walk-hold; chmod 644 /tmp/walk-hold"; fi; echo "hold $3" ;;
held) D exec $2 bash -c 'grep -oE "(HELD|LET GO) .*" /run/user/1001/turns.log | paste -sd"|"' ;;
sleepers) D exec $2 bash -c 'n=0; for p in $(pgrep -x sleep); do [ "$(tr "\0" " " < /proc/$p/cmdline)" = "sleep 3000 " ] && n=$((n+1)); done; echo $n' ;;
mem) D exec $2 bash -c 'for p in $(pgrep -u walk); do n=$(cat /proc/$p/comm 2>/dev/null); m=$(awk "/^Pss:/{print int(\$2/1024)}" /proc/$p/smaps_rollup 2>/dev/null); echo "$n:${m}MB"; done | grep -Ei "claude|codex|node|MainThread" | paste -sd" "' ;;
heard) D exec $2 bash -c 'grep -E "heard [0-9]+ times" /run/user/1001/turns.log | cut -c1-420' ;;
impatient) D exec $2 sysctl -w net.ipv4.tcp_retries2=${3:-8} ;;
ran) D exec $2 bash -c 'wc -l /home/walk/w/ran.txt 2>&1; cat /home/walk/w/ran.txt 2>/dev/null' ;;
door) # shut: the server refuses every new ssh connection and ends the old ones; open: as before
  if [ "$3" = shut ]; then D exec $2 bash -c 'systemctl stop ssh; pkill -f "sshd.*walk" || true'; else D exec $2 systemctl start ssh; fi; echo "door $3" ;;
version) D exec -u walk $2 bash -c 'for f in /home/walk/.brocrew/c/*/server.mjs; do sha256sum "$f" | cut -c1-12; done; systemctl --user show -p ActiveEnterTimestamp $(systemctl --user list-units --plain --no-legend "brocrew*" 2>/dev/null | cut -d" " -f1) 2>/dev/null >/dev/null' 2>/dev/null | sort | paste -sd, ;;
answers) D exec $2 bash -c 'grep -E "answered|holding|caller left" /run/user/1001/turns.log | tail -2 | paste -sd"|"' ;;
turns) D exec $2 bash -c 'grep -E "person messages" /run/user/1001/turns.log | cut -c12-900' ;;
jobs) D exec $2 bash -c 'grep -E " job |tools: " /run/user/1001/turns.log | cut -c12-560' ;;
late) sudo tc qdisc replace dev docker0 root netem delay ${2}ms limit 20000; echo "servers hear this computer ${2} ms later" ;;
slow) D exec $2 tc qdisc replace dev eth0 root netem delay ${3}ms && echo "$2 answers ${3} ms later" ;;
model) # off: nothing on the server reaches its model provider any more; on: as before
  D exec -u walk $2 bash -c "export XDG_RUNTIME_DIR=/run/user/1001; systemctl --user $([ "$3" = off ] && echo stop || echo start) walk-mock" && echo "model $3" ;;
skills) D exec $2 bash -c 'for d in /home/walk/.brocrew/c/*/profiles/*/*; do [ -d "$d" ] && echo "$(basename "$(dirname "$d")")/$(basename "$d"): $(find -L "$d" -maxdepth 6 -name SKILL.md 2>/dev/null | sed "s|/SKILL.md||;s|.*/||" | sort -u | paste -sd, -)"; done' | paste -sd'|' - ;;
address) ip $2 ;;
move) # the server is reached at another address from now on, and no longer at the old one
  D network inspect walk-new > /dev/null 2>&1 || D network create walk-new > /dev/null; D network connect walk-new $2 && D network disconnect bridge $2; echo "$2 is at $(ip $2)" ;;
byname) # what the help page says: the new address after HostName, then ssh once
  python3 - "$2" "$(ip $2)" <<'P'
import re,sys,os
p=os.path.expanduser('~/.ssh/config'); s=open(p).read(); s=re.sub(r'(Host '+re.escape(sys.argv[1])+r'\n  HostName )\S+',r'\g<1>'+sys.argv[2],s); open(p,'w').write(s)
P
  grep -A2 "^Host $2\$" ~/.ssh/config | paste -sd'|' - ;;
asks) sed -i 's/StrictHostKeyChecking accept-new/StrictHostKeyChecking ask/' ~/.ssh/config; echo "ssh asks about an address it doesn't know" ;;
once) # a person runs ssh once and answers yes
  ssh -o StrictHostKeyChecking=accept-new "$2" 'echo in: $(hostname)' 2>&1 | paste -sd'|' - ;;
anykey) printf 'Host *\n  IdentityFile ~/.ssh/walk\n  IdentitiesOnly yes\n  StrictHostKeyChecking ask\n' >> ~/.ssh/config ;;
byaddress) # the old address after Host, the new one after HostName
  printf 'Host %s\n  HostName %s\n%s' "$3" "$(ip $2)" "$(cat ~/.ssh/config)" > ~/.ssh/config.new && printf '\n' >> ~/.ssh/config.new && mv ~/.ssh/config.new ~/.ssh/config && chmod 600 ~/.ssh/config
  head -2 ~/.ssh/config | paste -sd'|' - ;;
rules) D exec $2 bash -c 'find /home/walk -name "settings.local.json" -o -name "default.rules" -o -name "*tool-approvals*" 2>/dev/null | while read -r f; do echo "$f: $(tr -s "\n " " " < "$f" | cut -c1-400)"; done; [ -n "$(find /home/walk -name kept-a.txt)" ] && echo "kept-a.txt was made"' | paste -sd'|' - ;;
made) D exec $2 bash -c 'f=$(find / -name "made-by-the-agent.txt" -not -path "/proc/*" -not -path "/mnt/*" 2>/dev/null); [ -n "$f" ] && ls -l $f || echo "no such file anywhere"; echo "the home folder: $(ls -A /home/walk | paste -sd" " -)"; ls -d /home/walk/.brocrew/c/*/profiles/*/* 2>/dev/null; grep -o "runs .*\|tool answered.*\|works in .*" /run/user/1001/turns.log | tail -4 | cut -c1-300' | paste -sd'|' - ;;
wipe) # the help page's own lines, word for word
  D exec -u walk $2 bash -c 'export HOME=/home/walk XDG_RUNTIME_DIR=/run/user/1001; for f in ~/.config/systemd/user/brocrew-server-*.service; do systemctl --user disable --now "$(basename "$f")"; done
rm -f ~/.config/systemd/user/brocrew-server-*.service
systemctl --user daemon-reload
rm -rf ~/.brocrew; echo "done $?"' 2>&1 | paste -sd'|' - ;;
put) D exec $2 bash -c "mkdir -p /home/walk/$(dirname "$3"); printf '%s\n' \"$4\" > /home/walk/$3; chown -R walk /home/walk/$(dirname "$3"); ls -l /home/walk/$3" ;;
file) D exec $2 bash -c 'find /home/walk /tmp -name "*walk-note*" -type f 2>/dev/null | while read -r f; do echo "$f: $(cat "$f")"; done; grep -c "walk-note" /run/user/1001/turns.log' | paste -sd'|' - ;;
results) D exec $2 bash -c 'grep -o "tool answered.*" /run/user/1001/turns.log | uniq | tail -6 | cut -c1-400' | paste -sd'|' - ;;
refuse) # on: the stand-in on the server refuses the made-up key; off: as before
  if [ "$3" = on ]; then D exec $2 bash -c 'touch /tmp/walk-refuse; chmod 644 /tmp/walk-refuse'; else D exec $2 rm -f /tmp/walk-refuse; fi; echo "refuse $3" ;;
tries) D exec $2 bash -c 'grep -E "asks, try|Which flour|Rye" /run/user/1001/turns.log | grep -v "input kinds" | tail -8 | cut -c1-500' ;;
newkey) # a second made-up key is kept on the server, which the stand-in takes also while it refuses the first
  D exec $2 bash -c 'sed -i "s/sk-ant-fictional-walk-not-a-real-key/sk-ant-fictional-walk-second-key/" /etc/claude-code/managed-settings.json'
  D exec -u walk $2 bash -c 'export HOME=/home/walk; C=$(find ~/.brocrew/codex -path "*vendor*" -name codex -type f 2>/dev/null | head -1); [ -z "$C" ] || printf %s sk-fictional-walk-second-key | CODEX_HOME=$HOME/.brocrew/codex-home "$C" login --with-api-key 2>&1 | tail -1'; echo new key ;;
refusals) D exec $2 bash -c 'grep -c "> 401" /run/user/1001/turns.log' ;;
stuck) D exec $2 touch /home/walk/stuck && echo "the first conversation asked about gets no answer" ;;
restart) D exec -u walk $2 bash -c 'export XDG_RUNTIME_DIR=/run/user/1001; pkill -KILL -f "server.mjs serve"; sleep 2; systemctl --user list-units --plain --no-legend "brocrew*" | cut -c1-90' ;;
signout)
  # only the made-up sign-ins of these throwaway servers
  D exec $2 bash -c 'printf "%s" "{\"env\": {\"ANTHROPIC_BASE_URL\": \"http://127.0.0.1:8765\", \"CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC\": \"1\"}}" > /etc/claude-code/managed-settings.json'
  D exec -u walk $2 bash -c 'export HOME=/home/walk; C=$(find ~/.brocrew/codex -path "*vendor*" -name codex -type f 2>/dev/null | head -1); [ -z "$C" ] || CODEX_HOME=$HOME/.brocrew/codex-home "$C" logout 2>&1 | tail -1; rm -f /home/walk/.claude/.credentials.json'; echo signed out ;;
close) # nothing on the server reaches a provider any more; its programs are installed by now
  D exec $2 bash -c 'grep -q api.anthropic.com /etc/hosts || echo "127.0.0.1 api.anthropic.com platform.claude.com console.anthropic.com claude.ai auth.openai.com api.openai.com chatgpt.com" >> /etc/hosts'; echo closed ;;
account) # a made-up account sign-in, number $3 of account $4, in the place each program keeps its own
  D cp "$here/account.py" $2:/tmp/account.py; D exec -u walk $2 bash -c "HOME=/home/walk python3 /tmp/account.py $3 ${4:-$3}"
  D exec -u walk $2 bash -c 'export XDG_RUNTIME_DIR=/run/user/1001; systemctl --user set-environment CODEX_REFRESH_TOKEN_URL_OVERRIDE=http://127.0.0.1:8765/oauth/token CODEX_CA_CERTIFICATE=/tmp/walk-tls/ca.pem
  [ -d /tmp/walk-tls ] || { mkdir /tmp/walk-tls; cd /tmp/walk-tls; openssl req -x509 -newkey rsa:2048 -nodes -days 5 -subj "/CN=Made-up authority" -keyout ca.key -out ca.pem; openssl req -newkey rsa:2048 -nodes -subj "/CN=stand-in" -keyout leaf.key -out leaf.csr; printf "subjectAltName=IP:127.0.0.1,DNS:localhost\nbasicConstraints=CA:FALSE\nextendedKeyUsage=serverAuth\n" > leaf.ext; openssl x509 -req -in leaf.csr -CA ca.pem -CAkey ca.key -CAcreateserial -days 5 -extfile leaf.ext -out leaf.pem; systemctl --user restart walk-mock; } > /dev/null 2>&1'
  D exec $2 bash -c 'printf "openai_base_url = \"https://127.0.0.1:8767/v1\"\nchatgpt_base_url = \"https://127.0.0.1:8767/backend-api/\"\n" > /etc/codex/config.toml' ;;
refusekey) D exec $2 bash -c "printf '%s' '$3' > /tmp/walk-refuse-these; chmod 644 /tmp/walk-refuse-these"; echo "refused: $3" ;;
settingskey) # a key that stands only in the account's own settings file
  D exec -u walk $2 bash -c 'rm -f ~/.claude/.credentials.json /home/walk/.claude/.credentials.json; mkdir -p /home/walk/.claude; printf "%s" "{\"env\": {\"ANTHROPIC_API_KEY\": \"sk-ant-fictional-walk-not-a-real-key\"}}" > /home/walk/.claude/settings.json; echo written' ;;
signin)
  D cp "$here/managed-settings.json" $2:/etc/claude-code/managed-settings.json
  D exec -u walk $2 bash -c 'export HOME=/home/walk; C=$(find ~/.brocrew/codex -path "*vendor*" -name codex -type f 2>/dev/null | head -1); [ -z "$C" ] || printf %s sk-fictional-walk-not-a-real-key | CODEX_HOME=$HOME/.brocrew/codex-home "$C" login --with-api-key 2>&1 | tail -1'; echo signed in ;;
off) D stop -t 3 $2 > /dev/null; echo stopped ;;
look)
  timeout 20 sudo docker exec $2 bash -c 'echo "-- turns"; grep -E "turn|call" /run/user/1001/turns.log | cut -c1-700; echo "-- programs"; ps -eo pid=,stat=,etimes=,comm= | grep -Ei "claude|codex|node|MainThread" ; echo "-- journal"; journalctl --no-pager -n 25 _UID=1001 2>/dev/null | cut -c1-300' ;;
esac
