#!/bin/bash
set -uo pipefail; umask 077
test "$GITHUB_ACTIONS" = true && test "$RUNNER_ENVIRONMENT" = github-hosted || exit 1
export HOME="$RUNNER_TEMP/codex-signin-fixture-home"
mkdir -p "$HOME"
export CFFIXED_USER_HOME="$HOME"
. measure/lib.sh
bash measure/setup.sh || exit 1
install_app
S="$OUT/standin"
floor() { echo "$1" | sudo tee "$S/refuse-below" >/dev/null; say "stand-in now refuses sign-ins below $1"; }
start
say "== first sign-in, from Providers"
w 10-codex-provider "await cy('rail-settings').click(); await cy('provider-tile-codex').click(); await wait(3)"
w 11-signing-in "if (await cy('connection-add').isVisible()) await cy('connection-add').click(); await cy('connection-add-sign-in').click(); const signin = page.getByRole('button', { name: 'Sign in', exact: true }).locator('visible=true').last(); if (await signin.isVisible()) await signin.click(); await wait(8)"
b last; b finish 1; sleep 15
w 12-signed-in ""
f after first sign-in; log
w 12-close-setup "const close = page.getByRole('button', { name: /^(Done|Finish|Close)$/ }).locator('visible=true').last(); if (await close.isVisible()) await close.click()"
say "== a Codex conversation"
w 13-new "await cy('new-conversation').click(); await wait(3); if (!(await cy('model-picker-panel').isVisible().catch(()=>false))) await cy('model-picker-face').click(); await wait(2); if (await cy('model-picker-choose-codex').isVisible().catch(()=>false)) await cy('model-picker-choose-codex').click(); await wait(4)"
w 14-picked "await page.locator('[data-cy=\"model-picker-row\"]:visible').first().locator('input').first().click(); await wait(2); await cy('model-picker-take').click(); await wait(2); if (await cy('choose-auto').isVisible().catch(()=>false)) await cy('choose-auto').click()"
w 15-first-answer "await cy('prompt-input').fill('hello one'); await cy('send-prompt').click(); await wait(25); console.log('transcript:', (await flat(cy('transcript'))).slice(-500))"
log
say "== case 4 and 1: the sign-in is refused"
floor 2
w 20-refused "await cy('prompt-input').fill('hello two'); await cy('send-prompt').click(); await wait(45); console.log('transcript:', (await flat(cy('transcript'))).slice(-900)); console.log('sign-in buttons:', await page.locator('[data-cy^=\"sign-in\"]:visible').allInnerTexts())"
w 21-new-conversation-after-refusal "await cy('new-conversation').click(); await wait(5); console.log('launcher text:', (await flat(page.locator('body'))).slice(0, 1200)); console.log('launcher sign-in actions:', await page.getByRole('button', { name: /sign in|provider|set up/i }).locator('visible=true').allInnerTexts())"
w 22-new-conversation-before-send "await wait(15); console.log('new screen after waiting:', (await flat(page.locator('body'))).slice(0, 950))"
w 23-send-in-new-conversation "await cy('prompt-input').fill('hello after my sign-in was refused'); const send = cy('send-prompt'); console.log('new send enabled:', await send.isEnabled()); if (await send.isEnabled()) { await send.click(); await wait(35) } console.log('new conversation result:', (await flat(cy('transcript'))).slice(-1000)); console.log('actions after send:', await page.getByRole('button', { name: /sign in|provider|set up/i }).locator('visible=true').allInnerTexts())"
f after the refusal; log
say "== try signing in again through Providers"
w 30-recovery-settings "await cy('rail-settings').click(); await cy('provider-tile-codex').click(); await wait(3); const row = page.locator('[data-cy=\"connection-row\"]:visible').filter({ hasText: /ChatGPT/i }).first(); if (await row.isVisible() && !(await cy('native-sign-in-again').isVisible()) && !(await cy('native-sign-in').isVisible())) await row.click(); await wait(5)"
w 31-recovery-sign-in "const sign = page.getByRole('button', { name: /^(Sign in for all agents|Sign in again|Sign in)$/i }).locator('visible=true').first(); await sign.waitFor({ timeout: 28000 }); console.log('Settings recovery action:', await sign.innerText()); await sign.click(); await wait(10)"
b last; b finish 2; sleep 15
w 32-recovery-settings-after-callback "console.log('Settings after callback:', (await flat(page.locator('body'))).slice(0, 1100))"
w 33-open-after-recovery "const close = page.getByRole('button', { name: /^(Done|Finish|Close)$/ }).locator('visible=true').last(); if (await close.isVisible()) await close.click(); await cy('rail-conversations').click().catch(()=>{}); const first = page.locator('[data-cy^=\"open-session-\"]:visible').filter({ hasText: 'hello one' }).first(); if (await first.isVisible()) { await first.click(); console.log('Resumed original conversation') } else { await cy('new-conversation').click(); console.log('Opened a new conversation') }; await wait(6); if (!(await cy('prompt-input').isVisible())) throw Error('No composer after new sign-in')"
w 34-send-after-recovery "await cy('prompt-input').fill('hello after signing in again in Settings'); await cy('send-prompt').click(); await wait(35); console.log('Settings recovery transcript:', (await flat(cy('transcript'))).slice(-1100))"
w 35-new-after-recovery "await cy('new-conversation').click(); await cy('prompt-input').fill('hello in a new conversation after Settings'); if (!(await cy('model-picker-panel').isVisible())) await cy('model-picker-face').click(); const codex = cy('model-picker-choose-codex'); if (await codex.isVisible()) await codex.click(); await page.locator('[data-cy=\"model-picker-row\"]:visible').first().locator('input').first().click(); await cy('model-picker-take').click(); if (await cy('choose-auto').isVisible()) await cy('choose-auto').click(); await cy('send-prompt').click(); await wait(25); console.log('New conversation recovery transcript:', (await flat(cy('transcript'))).slice(-1000))"
f after Settings recovery; log
stop
