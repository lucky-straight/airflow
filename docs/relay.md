# Run your own relay

The relay orders encrypted events, stores them, and passes them on. It cannot read them. The app uses `wss://airflow-net.it` unless you enter another address when you create your identity ("I host my own relay"). The web app at app.airflow-net.it works only with the public relay. For yours, build it with `AIRFLOW_WEB_RELAY=wss://relay.example.com npm run build:web` and serve `out/web` as [nginx-app.conf](../relay/nginx-app.conf) does, with your addresses in it.

Everybody in a Space must use the same relay.

```sh
cd relay
RELAY_ORIGIN=wss://relay.example.com docker compose up -d --build
```

It listens on `127.0.0.1:47810`. Put a reverse proxy with TLS in front of it: [nginx.conf](../relay/nginx.conf) is the configuration used on airflow-net.it. `RELAY_ORIGIN` must match the public address, because clients sign it when they log in.

| Variable | Default | |
|---|---|---|
| `RELAY_ORIGIN` | | Public `wss://` address |
| `MAX_DISK_MB` | `20000` | Total space for attachments |
| `TRUST_PROXY` | off | Set to `1` behind a proxy, so that limits apply to the real client address |
| `DATA_DIR` | `data` | SQLite database and attachments |
| `APP_URL` | off | Address of your web app. Invite links then open there, and signing in with GitHub goes straight back to it |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | off | An OAuth App of GitHub, with `https://relay.example.com/github/back` as callback, to let people sign in with GitHub |

One process is enough for a few thousand people. On a laptop, 5,000 people in Spaces of 50, with 400 messages a second, had 99% of the messages delivered within 5 ms, with 200 MB of memory. Behind nginx each person takes two of its `worker_connections`.

`GET /health` answers `{"ok":true}`. To back up, stop the container and copy the volume.
