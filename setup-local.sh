#!/bin/bash
# ══════════════════════════════════════════════════════════
# IRCTC Local Setup Script
# Run once to create databases, install deps, run migrations
# ══════════════════════════════════════════════════════════
set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

echo "═══════════════════════════════════════════════════════"
echo "  🚂 IRCTC E-Ticketing — Local Setup"
echo "═══════════════════════════════════════════════════════"

# ── 1. Start PostgreSQL ────────────────────────────────
echo ""
echo "[1/6] Starting PostgreSQL..."
sudo service postgresql start 2>/dev/null || true
sleep 1
if pg_isready -q; then
  echo "  ✓ PostgreSQL is running"
else
  echo "  ✗ PostgreSQL failed to start!"
  exit 1
fi

# ── 2. Start Redis ─────────────────────────────────────
echo ""
echo "[2/6] Starting Redis..."
sudo service redis-server start 2>/dev/null || true
sleep 1
if redis-cli ping 2>/dev/null | grep -q PONG; then
  echo "  ✓ Redis is running"
else
  echo "  ✗ Redis failed to start!"
  exit 1
fi

# ── 3. Create Databases ───────────────────────────────
echo ""
echo "[3/6] Creating databases and user..."
sudo -u postgres psql -tc "SELECT 1 FROM pg_roles WHERE rolname='irctc_admin'" | grep -q 1 || \
  sudo -u postgres psql -c "CREATE USER irctc_admin WITH PASSWORD 'irctc_secret_2026' CREATEDB;"

for db in auth_db train_db booking_db; do
  sudo -u postgres psql -tc "SELECT 1 FROM pg_database WHERE datname='$db'" | grep -q 1 || \
    sudo -u postgres psql -c "CREATE DATABASE $db OWNER irctc_admin;"
  sudo -u postgres psql -c "GRANT ALL PRIVILEGES ON DATABASE $db TO irctc_admin;" 2>/dev/null || true
done
echo "  ✓ Databases ready: auth_db, train_db, booking_db"

# ── 4. Install Node.js dependencies ───────────────────
echo ""
echo "[4/6] Installing Node.js dependencies..."
for svc in auth-service booking-service payment-service notification-service gateway; do
  echo "  Installing $svc..."
  cd "$SCRIPT_DIR/$svc"
  npm install --silent 2>&1 | tail -1
done
echo "  ✓ All Node.js dependencies installed"

# ── 5. Install Python dependencies ────────────────────
echo ""
echo "[5/6] Setting up Train Service (Django)..."
cd "$SCRIPT_DIR/train-service"

if [ ! -d "venv" ]; then
  python3 -m venv venv
fi
source venv/bin/activate
pip install -q -r requirements.txt

# Run migrations
export POSTGRES_HOST=localhost
export POSTGRES_DB=train_db
export POSTGRES_USER=irctc_admin
export POSTGRES_PASSWORD=irctc_secret_2026
export REDIS_URL=redis://localhost:6379
export DJANGO_DEBUG=True

python manage.py migrate --run-syncdb 2>&1 | tail -3
echo "  ✓ Django migrations done"

# Seed train data
python manage.py seed_trains 2>&1 | tail -5
echo "  ✓ Train data seeded"

deactivate

# ── 6. Create .env file ───────────────────────────────
echo ""
echo "[6/6] Creating .env file..."
cd "$SCRIPT_DIR"
cat > .env << 'ENVFILE'
NODE_ENV=development
SECRET_KEY=irctc-local-secret-key-2026

POSTGRES_USER=irctc_admin
POSTGRES_PASSWORD=irctc_secret_2026
POSTGRES_HOST=localhost
POSTGRES_PORT=5432

REDIS_HOST=localhost
REDIS_PORT=6379
REDIS_URL=redis://localhost:6379

JWT_SECRET=super-secret-jwt-key-change-in-production
JWT_EXPIRY=1h

AUTH_SERVICE_URL=http://localhost:3001
TRAIN_SERVICE_URL=http://localhost:8001
BOOKING_SERVICE_URL=http://localhost:3002
PAYMENT_SERVICE_URL=http://localhost:3003
NOTIFICATION_SERVICE_URL=http://localhost:3004
GATEWAY_URL=http://localhost:3000

PAYMENT_SUCCESS_RATE=0.85
PAYMENT_MIN_LATENCY_MS=200
PAYMENT_MAX_LATENCY_MS=2000

DJANGO_SECRET_KEY=django-local-dev-key
DJANGO_DEBUG=True
ENVFILE
echo "  ✓ .env file created"

echo ""
echo "═══════════════════════════════════════════════════════"
echo "  ✅ Setup complete!"
echo ""
echo "  Now run:  bash start-services.sh"
echo "═══════════════════════════════════════════════════════"
