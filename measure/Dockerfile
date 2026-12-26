FROM ubuntu:24.04
RUN apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq systemd systemd-sysv dbus dbus-user-session libpam-systemd openssh-server curl ca-certificates git sudo procps xz-utils iproute2 > /dev/null
RUN useradd -m -u 1001 -s /bin/bash -G sudo walk && mkdir -p /var/lib/systemd/linger /home/walk/.ssh && touch /var/lib/systemd/linger/walk && systemctl enable ssh.service && systemctl disable ssh.socket || true
COPY key.pub /home/walk/.ssh/authorized_keys
RUN chown -R walk:walk /home/walk && chmod 700 /home/walk/.ssh && chmod 600 /home/walk/.ssh/authorized_keys && ssh-keygen -A
RUN mkdir -p /etc/claude-code /etc/codex && printf 'openai_base_url = "http://127.0.0.1:8765/v1"\n' > /etc/codex/config.toml
COPY managed-settings.json /etc/claude-code/managed-settings.json
CMD ["/lib/systemd/systemd"]
