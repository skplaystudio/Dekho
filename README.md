# Dekho

YouTube jaisa video platform. **Phase 1**: Google login, video/Short upload, feed, search, channel, like, subscribe.

- **Login:** Firebase Auth (Google)
- **Backend:** Cloudflare Worker (`src/worker.js`)
- **Database:** Cloudflare D1 (`schema.sql`)
- **Video + thumbnails:** Cloudflare R2
- **Frontend:** `public/` (plain HTML/JS, koi build step nahi)

## Setup (sab kuch mobile browser se ho jata hai)

### 1. Firebase
1. console.firebase.google.com → apna project kholo → **Build → Authentication → Get started → Sign-in method → Google → Enable → Save**.
2. **Project settings (gear) → General → Your apps → Web (`</>`)** → app banao. Jo `firebaseConfig` dikhe, uski 4 values (`apiKey`, `authDomain`, `projectId`, `appId`) `public/config.js` mein paste karo.
3. Project ID ko `wrangler.toml` mein `FIREBASE_PROJECT_ID` ki jagah likho.
4. Baad mein (step 4 ke baad): **Authentication → Settings → Authorized domains → Add domain** → apna `dekho.<naam>.workers.dev` domain daalo, warna login nahi chalega.

### 2. Cloudflare: storage
1. dash.cloudflare.com → **Storage & databases → R2 → Create bucket** → naam `dekho-media`.
2. **Storage & databases → D1 → Create database** → naam `dekho`. Uska **Database ID** copy karke `wrangler.toml` mein `database_id` ki jagah likho.
3. D1 `dekho` kholo → **Console** → `schema.sql` ka poora text paste karke **Execute**.

### 3. Cloudflare: Worker ko GitHub se jodo
1. **Workers & Pages → Create → Import a repository (Git)** → GitHub → `Dekho` repo chuno.
2. Project name `dekho`, build command khali, deploy command `npx wrangler deploy`. **Deploy**.
3. Har baar `main` branch mein change aane par ye apne aap dubara deploy hoga.

### 4. Test
`https://dekho.<aapka-subdomain>.workers.dev` kholo, Login dabao, ek chhoti video upload karke dekho.

## Limits (Phase 1)
- Upload max `MAX_VIDEO_MB` (default 500 MB), MP4/WebM/MOV. Video chunks mein (16 MB) upload hoti hai.
- Transcoding (alag quality 360p/720p) abhi nahi, jo file daalo wahi chalegi. Phase 2.
- Comments, Shorts ads, monetization Phase 2/3 mein.
- Views abhi seedha count hote hain (fake views se bachne ke liye Phase 3 mein check lagega).
- `unlisted` video ka link jisko pata ho wo dekh sakta hai.

## Tests
`npm test` (backend, fake D1/R2). Browser test: `test/e2e.js` (Playwright ki zaroorat hai).
