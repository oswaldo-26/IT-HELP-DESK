# Deploying to Hostinger

This app is ready for **Hostinger's Node.js Web App hosting** (Business Web Hosting or any Cloud plan).
No compilation is needed on the server: the database engine is pure JavaScript/WebAssembly (sql.js)
and the Tailwind CSS is already built into `public/css/styles.css`.

---

## Option A — Node.js Web App (hPanel), ZIP upload  ✅ recommended

1. **Log in to hPanel** → **Websites** → **Add Website** → **Node.js Web App**.
2. Choose **Upload your website files** and upload `it-helpdesk-hostinger.zip`
   (it already excludes `node_modules`).
3. Pick the domain or subdomain (e.g. `helpdesk.yourdomain.com`).
4. Check the **build settings** Hostinger detects. They should be:

   | Setting            | Value                                   |
   |--------------------|-----------------------------------------|
   | Framework preset   | Express (or **Other**)                  |
   | Node.js version    | **22.x** (20.x also works)              |
   | Root directory     | `./` (the folder containing `package.json`) |
   | Install command    | `npm install` (default)                 |
   | Build command      | `npm run build` (prints a message, nothing to build) — or leave empty |
   | Entry file         | **`server.js`**                         |
   | Output directory   | leave empty                             |

5. Open **Environment variables** and add at least:

   | Name          | Example value                                           |
   |---------------|---------------------------------------------------------|
   | `NODE_ENV`    | `production`                                            |
   | `JWT_SECRET`  | a long random string (see below)                         |
   | `SEED_DEMO`   | `true` for a demo/presentation, `false` for real use    |
   | `DB_PATH`     | *(recommended)* `/home/uXXXXXXXXX/helpdesk-data/helpdesk.db` |

   Generate a secret on your own computer:
   ```bash
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```
   If you set `SEED_DEMO=false`, also set `ADMIN_EMAIL` and `ADMIN_PASSWORD` for the first IT head account.

   Do **not** set `PORT` — Hostinger provides it automatically.

6. Click **Deploy**. When it finishes, open your domain. You should see the login page.
   Check `https://your-domain/api/health` → `{"status":"ok",...}`.

### Keeping the database safe across redeploys

The SQLite database is a single file. By default it is created at `data/helpdesk.db` inside the app
folder. A fresh ZIP upload or redeploy can replace the app folder, so set `DB_PATH` to an
**absolute path outside the app folder**, for example `/home/u123456789/helpdesk-data/helpdesk.db`
(your `u…` username is shown in hPanel → **Files** → **File Manager** path or under **SSH Access**).
The folder is created automatically on first start.

**Back up** by downloading that `.db` file from File Manager. You can open it with
[DB Browser for SQLite](https://sqlitebrowser.org/).

### Updating the app later

Upload a new ZIP (or redeploy) from the app's dashboard in hPanel. Your data is kept as long as
`DB_PATH` points outside the app folder.

---

## Option B — Hostinger VPS (Ubuntu)

```bash
# 1. Install Node.js 22 and PM2
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt-get install -y nodejs unzip nginx
sudo npm install -g pm2

# 2. Upload and unzip the project
mkdir -p ~/apps && cd ~/apps
unzip it-helpdesk-hostinger.zip -d it-helpdesk && cd it-helpdesk
npm install --omit=dev
cp .env.example .env && nano .env      # set JWT_SECRET, SEED_DEMO, DB_PATH ...

# 3. Start it and keep it running after reboots
pm2 start ecosystem.config.js
pm2 save && pm2 startup
```

Nginx reverse proxy (`/etc/nginx/sites-available/helpdesk`):

```nginx
server {
    listen 80;
    server_name helpdesk.yourdomain.com;
    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

```bash
sudo ln -s /etc/nginx/sites-available/helpdesk /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo apt-get install -y certbot python3-certbot-nginx && sudo certbot --nginx   # free HTTPS
```

---

## Troubleshooting

| Problem | Fix |
|---|---|
| Login works, but you're logged out after every restart | Set `JWT_SECRET` in environment variables. |
| Data disappeared after redeploying | Set `DB_PATH` to a folder outside the app folder (see above). |
| "Too many login attempts" | Wait 15 minutes (brute-force protection: 20 tries / 15 min per IP). |
| 503 / app not starting | In hPanel open the app's **Logs**. Check the entry file is `server.js` and Node is 18+. |
| Want to start over with fresh demo data | Delete the `.db` file in File Manager and restart the app. |

Run only **one instance** of the app (no cluster mode): SQLite is a single-file database.
