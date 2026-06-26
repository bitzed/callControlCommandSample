> ⚠️ The following sample application is a personal, open-source project shared by the app creator and not an officially supported Zoom Communications, Inc. sample application. Zoom Communications, Inc., its employees and affiliates are not responsible for the use and maintenance of this application. Please use this sample application for inspiration, exploration and experimentation at your own risk and enjoyment. You may reach out to the app creator and broader Zoom Developer community on https://devforum.zoom.us/ for technical discussion and assistance, but understand there is no service level agreement support for this application. Thank you and happy coding!

> ⚠️ このサンプルのアプリケーションは、Zoom Communications, Inc.の公式にサポートされているものではなく、アプリ作成者が個人的に公開しているオープンソースプロジェクトです。Zoom Communications, Inc.とその従業員、および関連会社は、本アプリケーションの使用や保守について責任を負いません。このサンプルアプリケーションは、あくまでもインスピレーション、探求、実験のためのものとして、ご自身の責任と楽しみの範囲でご活用ください。技術的な議論やサポートが必要な場合は、アプリ作成者やZoom開発者コミュニティ（ https://devforum.zoom.us/ ）にご連絡いただけますが、このアプリケーションにはサービスレベル契約に基づくサポートがないことをご理解ください。

# Zoom Call Control — User OAuth Sample

A tiny, **zero-dependency** Node.js server that demonstrates driving the Zoom
**Call Control APIs** with a **User-managed OAuth** token (no admin scope required).
It runs the Authorization Code flow, stores the token locally, then lets you
fetch your online Zoom clients and send call commands as user `me`.

## Prerequisites

- Node.js 18+ (uses built-in modules only).
- A paid Zoom account with a **Zoom Phone** licensed user.
- Web portal setting **Automatically Call From 3rd Party Apps** enabled
  (otherwise commands fail with `Error 10001`).
- Zoom desktop client **5.8.3+** (for call commands).
- A tunnel to receive the OAuth redirect (this sample uses [ngrok](https://ngrok.com/)).

## 1. Create a Marketplace app (General / User-managed OAuth)

- App type: **General App** (User-managed OAuth).
- **Redirect URL** (and OAuth allow list): `https://<your-tunnel-host>/oauth`
- Add these scopes on the app:
  - `user:read:user` — view the authorized user
  - `phone:read:list_user_online_clients` — list the user's online Zoom clients
  - `phone:write:user_call_command` — send call commands

> For a General (User-managed OAuth) app you do **not** pass `scope` in the
> authorize request; Zoom applies the scopes configured on the app.

## 2. Configure

```bash
cp .env.example .env
# edit .env: set ZOOM_CLIENT_ID and ZOOM_CLIENT_SECRET
# set ZOOM_REDIRECT_URI to match the Redirect URL registered on the app
```

## 3. Run

```bash
node server.js                                          # terminal 1
ngrok http --url=https://<your-tunnel-host> 3000        # terminal 2
```

Open `https://<your-tunnel-host>/` → **Authorize with Zoom** → consent →
you are redirected back to `/oauth` and the token is saved to `.token.json`.

## 4. Try it

1. **GET /users/me** — confirms `user:read:user`.
2. **GET /phone/users/me/clients** — pick a `device_id` of an online client.
3. **Call commands** — e.g. `make_call` with `device_id` + `phone_number`.

> ⚠️ **First-time approval required.** The first time you send a call command,
> your Zoom desktop client shows a permission prompt. Choose **"Always"** to
> grant this app permission to control your calls. Until you approve on the
> client, commands are rejected (e.g. error `10017`).

## Files

| File | Purpose |
|------|---------|
| `server.js` | OAuth flow + API proxy + test UI (no dependencies) |
| `.env.example` | Copy to `.env` and fill in your credentials |
| `.gitignore` | Excludes `.env` and `.token.json` |

## Security notes

- `.env` (client secret) and `.token.json` (access/refresh tokens) are
  git-ignored — never commit them.
- This is a local testing tool, not a production-ready service.
