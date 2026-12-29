# Reginald's Forest Run

A 3D running game in the browser. Pick any of 26 forest animals and run one path through spring, summer, autumn and winter, alone or in a private race with up to 12 players.

## Put it on GitHub

1. On GitHub, make a new repository named `reginalds-forest-run`. Leave it empty.
2. Choose **uploading an existing file**.
3. Open this folder on your computer, select everything in it, and drag it onto the page. Drag the `public` folder itself, not only the files inside it.
4. Click **Commit changes**.

The front page of the repository should now show `public`, `package.json`, `package-lock.json`, `render.yaml` and `server.js`. If they sit inside another folder, Render will not find them.

`.gitignore` may be hidden on a Mac. It is fine to leave it out.

## Put it on Render

1. In the Render dashboard, choose **New**, then **Web Service**.
2. Connect the `reginalds-forest-run` repository.
3. Check these settings:

| Setting | Value |
| --- | --- |
| Language | Node |
| Build Command | `npm ci` |
| Start Command | `npm start` |
| Health Check Path (under Advanced) | `/healthz` |

4. Deploy. No environment variables are needed.

You can also choose **New**, then **Blueprint**. It reads the same settings from `render.yaml`, on the free plan.

Keep it to one instance. Each race lives in the memory of one server, so two servers would split the players.

## How races work

- **Race friends** makes a private race with its own link, ending in something like `?race=d4udwbvh`. Anyone with the link can join.
- **New race** makes a new, empty race with a new link.
- Nothing is stored on the server. A race is gone when the last player leaves. Names, chosen animals and best results stay in each player's own browser.
- After a restart of the server, players who still have the page open reconnect by themselves.

## Try it on your own computer

With Node 20 or newer:

```
npm ci
npm start
```

Then open http://localhost:3000.

## What is in here

| File | What it does |
| --- | --- |
| `server.js` | Serves the game and passes messages between the players of a race |
| `public/index.html` | The whole game |
| `public/cast.json`, `kit.json`, `layout.json` | The animals, the plants and rocks, and the map |
| `public/preview.jpg` | The picture shown when somebody shares the link |
| `render.yaml` | Settings for Render |
