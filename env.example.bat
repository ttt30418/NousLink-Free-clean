@echo off
REM Скопируйте в env.local.bat и заполните. НЕ публикуйте env.local.bat.

REM --- Сервер ---
REM Локальный адрес по умолчанию. start_nous_server_online.bat переопределит его.
set "BOSS_HOST=127.0.0.1"
set "BOSS_PORT=8787"
REM Если оставить пустым, скрипты запуска сгенерируют токен сами и сохранят
REM его в защищённом env.local.bat (каталог данных). Для ручного задания укажите
REM случайный токен не короче 32 символов.
set "BOSS_ADMIN_TOKEN="
REM Do not set this for direct/public launches. The Cloudflare Tunnel launcher sets it itself.
REM set "BOSS_TRUST_CLOUDFLARE_IP=1"
REM Шлюз сам открывает точную ссылку browser challenge в браузере.
REM 1 = не открывать браузер автоматически (то же, что флаг -NoBrowser).
REM set "BOSS_NO_BROWSER=1"

REM --- Hosted user registration and login (Supabase Auth) ---
REM Set the project URL and public anon/publishable key. Never use a service-role key here.
set "SUPABASE_URL="
set "SUPABASE_ANON_KEY="

REM --- YooKassa (тестовый магазин) ---
set "YOOKASSA_SHOP_ID="
set "YOOKASSA_SECRET_KEY="

REM --- Stripe (тестовые ключи) ---
set "STRIPE_SECRET_KEY="
set "STRIPE_WEBHOOK_SECRET="

REM --- Node (если не в PATH) ---
REM set "BOSS_NODE=C:\Program Files\nodejs\node.exe"

