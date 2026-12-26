# A made-up account sign-in for Claude Code and Codex on a throwaway walk server.
import base64, json, os, sys, time, uuid
n, who_it_is = sys.argv[1], sys.argv[2]
part = lambda o: base64.urlsafe_b64encode(json.dumps(o).encode()).decode().rstrip("=")
auth = {"chatgpt_account_id": "made-up-" + who_it_is, "chatgpt_plan_type": "pro", "chatgpt_user_id": "made-up-user-" + who_it_is}
who = {"email": "walk@example.test", "exp": int(time.time()) + 28800, "https://api.openai.com/auth": auth, "https://api.openai.com/profile": {"email": "walk@example.test"}}
token = ".".join([part({"alg": "none", "typ": "JWT"}), part(who), "account-" + n + "-"])
home = os.path.expanduser("~")
claude = {"claudeAiOauth": {"accessToken": "made-up-account-" + n, "refreshToken": "made-up-refresh-" + n,
          "expiresAt": (int(time.time()) + 28800) * 1000, "scopes": ["user:inference", "user:profile"], "subscriptionType": "max"}}
codex = {"auth_mode": "chatgpt", "OPENAI_API_KEY": None, "tokens": {"id_token": token, "access_token": token, "refresh_token": "made-up-refresh-" + n,
         "account_id": "made-up-" + who_it_is, "login_owner_id": str(uuid.uuid4()), "oauth_provenance": {"issuer": "http://127.0.0.1:8765", "client_id": "app_EMoamEEZ73f0CkXaXp7hrann"}}, "last_refresh": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}
for path, what in ((home + "/.claude/.credentials.json", claude), (home + "/.brocrew/codex-home/auth.json", codex)):
    if os.path.isdir(os.path.dirname(path)):
        with open(os.open(path + ".new", os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w") as f: json.dump(what, f)
        os.replace(path + ".new", path)
print("made-up account", who_it_is, "sign-in", n)
