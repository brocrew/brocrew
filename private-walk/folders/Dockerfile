FROM ubuntu:24.04
ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update -qq && apt-get install -y --no-install-recommends \
    bubblewrap ca-certificates curl dbus dbus-user-session git iproute2 libpam-systemd nodejs \
    openssh-server procps sudo systemd systemd-sysv xz-utils zstd && \
    apt-get clean && rm -rf /var/lib/apt/lists/* && \
    systemctl disable ssh.socket && systemctl enable ssh.service
RUN useradd --create-home --shell /bin/bash walk && usermod -p '*' walk && \
    install -d -m 700 -o walk -g walk /home/walk/.ssh && \
    install -d -o walk -g walk /home/walk/shelf && \
    install -d /etc/codex /etc/claude-code /opt/walk
COPY mock.mjs /opt/walk/mock.mjs
COPY prepare-server.sh /opt/walk/prepare-server.sh
STOPSIGNAL SIGRTMIN+3
CMD ["/sbin/init"]
