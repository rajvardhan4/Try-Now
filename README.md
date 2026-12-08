# Try Now: live virtual try-on store

A demo clothing store (20 men's + 20 women's items) with a live AR try-on mirror.

- **Live mirror:** runs fully in the browser. The camera feed and MediaPipe Pose stay on the shopper's device, so it costs nothing to run.
- **Create HD photo:** sends one camera frame and the garment photo to your own AI server (FASHN VTON v1.5, Apache-2.0) through the `/api/hd` proxy.
- **Try anything:** shoppers can drag and drop a photo of any garment and try it on.

## Run locally
```bash
npm install
cp .env.example .env.local
npm run dev
```
Open http://localhost:3000 in Chrome. The camera only works on `localhost` or HTTPS.

## Deploy on Vercel
1. Import this repository in Vercel (framework: Next.js, no extra settings).
2. Optional, for HD photos: add these environment variables in *Settings > Environment Variables*:
   - `AI_SERVER_URL`: public HTTPS URL of your FASHN VTON server
   - `AI_LICENSE_KEY`: a key from the server's `LICENSE_KEYS`
   - `HD_PER_IP_DAY`: HD photos per visitor per day (default 5)

Without these, the live mirror works and the HD button shows "AI server is not configured".

## Files
- `app/products.js`: product list (name, price, category). Photos are in `public/garments/`.
- `app/page.js`: store page and "Try anything" upload.
- `app/api/hd/route.js`: HD proxy. The license key never reaches the browser.
- `public/mirror.js`: shared try-on engine. Usage: `MirrorUI.open({ garments: [{ name, img, category }], index, hdUrl })`, where category is `tops`, `bottoms` or `one-pieces`.

## Tips for good results
- Garment photos with a plain white background, front view.
- Stand straight with shoulders and hips visible (whole body for bottomwear).
