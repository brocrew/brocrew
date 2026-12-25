# Files the copy check leaves out on purpose

`jscpd.json` can't hold comments, so the reasons stand here.

- `docs/install-macos.md` and `docs/install-windows.md`. Two guides for two systems are meant to say the same thing in the same words, because a reader has only one of them open. Nothing checks that they agree: change a shared step in both.
