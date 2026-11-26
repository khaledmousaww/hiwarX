Hiwar X - how to run
1. Make a folder "hiwarx" with a sub-folder "public".
2. server.js.txt -> hiwarx/server.js (remove the .txt)
3. public_index.html.txt, public_style.css.txt, public_app.js.txt, public_i18n.js.txt -> hiwarx/public/ as index.html, style.css, app.js, i18n.js (remove "public_" and ".txt")
4. Install Node.js 18+, then in the hiwarx folder run: node server.js
5. Open http://localhost:3000 and join a room (two tabs is enough to test).
For friends to join, host it on HTTPS (Render, Railway, Fly.io) or use a tunnel (cloudflared/ngrok): browsers block the camera on plain HTTP.
