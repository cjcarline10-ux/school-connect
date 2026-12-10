# School Connect

A website where people sign up with a username (no password), add each other as
friends by username, then text, make group chats, and voice/video call. It pops up
notifications for calls, texts and friend requests, and nobody can get in without the
access code. Admins can remove or block people.

## Run it on your computer

1. Install Node.js (LTS) from https://nodejs.org
2. In this folder run:
   ```
   npm install
   npm start
   ```
3. Open http://localhost:3000. The codes are printed in the window.

## Codes

| Code | What it's for | Default | Setting |
| --- | --- | --- | --- |
| Access code | Everyone types this to get in | `SCHOOL123` | `ACCESS_CODE` |
| Admin code | Needed on the **Admin sign up** tab | `ADMIN123` | `ADMIN_CODE` |

**Change both before sharing the site.** Example:

```
$env:ACCESS_CODE = "MYSECRETCODE"; $env:ADMIN_CODE = "MYADMINCODE"; npm start
```

## Using it

- **Sign up / Log in:** name + username, no password. **Admin sign up** also needs the admin code
  (an existing account can use it to become an admin).
- **Admin button** (admins only, top of the sidebar): see everyone, **Remove** an account
  (they could sign up again) or **Block** a username (account deleted and that username can never
  sign up or log in until unblocked).
- **Groups:** press **+ New group**, name it, tick friends. Anyone in the group can add more of
  their friends with the ➕ button, or leave with ✕. Groups are text only (calls are 1-to-1).
- **Notifications:** after logging in, a box drops down from the top left asking to allow
  notifications. Choose **Allow** to get alerts for texts, calls, friend requests and groups.

## Putting it online so classmates can use it

Browsers only allow the microphone and camera on `https://` sites (or `localhost`), so
for other people to call, the site has to be hosted somewhere with https. Deploy this
repository to Render using the button below, then set private values for `ACCESS_CODE`
and `ADMIN_CODE` when prompted:

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/cjcarline10-ux/school-connect)

Render will build and start the web service from `render.yaml`. After deployment, it
will provide the public `https://...onrender.com` address for the app. Keep both codes
private and change the default values before sharing the site.

Notes:
- Without a password, anyone who knows someone's username and the access code can log in as
  them. Keep the access code private.
- Calls connect browser-to-browser. On some strict networks (some school Wi-Fi) calls may
  not connect without a "TURN" relay server; texting always works.
- Data (accounts, friends, messages) is saved in `data.json`. On free hosts that file can
  reset when the server restarts.
- Check your school's rules before sharing it around.
