#!/bin/bash
# ══════════════════════════════════════════════════════════
# IRCTC — Start All Services Locally
# Runs all 6 services in background, tails combined logs
# ══════════════════════════════════════════════════════════
set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
LOG_DIR="$SCRIPT_DIR/logs"
mkdir -p "$LOG_DIR"

# Common env vars
export POSTGRES_HOST=localhost
export POSTGRES_PORT=5432
export POSTGRES_USER=irctc_admin
export POSTGRES_PASSWORD=irctc_secret_2026
export JWT_SECRET=super-secret-jwt-key-change-in-production
export REDIS_URL=redis://localhost:6379
export INTERNAL_SECRET=irctc-internal-secret

# Cleanup function
cleanup() {
  echo ""
  echo "Shutting down all services..."
  kill $(jobs -p) 2>/dev/null
  wait 2>/dev/null
  echo "All services stopped."
  exit 0
}
trap cleanup SIGINT SIGTERM

echo "═══════════════════════════════════════════════════════"
echo "  🚂 IRCTC E-Ticketing — Starting All Services"
echo "═══════════════════════════════════════════════════════"

# Ensure PG and Redis are running
sudo service postgresql start 2>/dev/null || true
sudo service redis-server start 2>/dev/null || true

# ── 1. Train Service (Django) — Port 8001 ─────────────
echo "[1/6] Starting Train Service (Django) on :8001..."
(
  cd "$SCRIPT_DIR/train-service"
  source venv/bin/activate
  export POSTGRES_DB=train_db
  export DJANGO_DEBUG=True
  python manage.py runserver 0.0.0.0:8001 2>&1 | sed 's/^/[TRAIN]  /'
) > "$LOG_DIR/train.log" 2>&1 &
TRAIN_PID=$!

sleep 3

# ── 2. Auth Service (Node.js) — Port 3001 ─────────────
echo "[2/6] Starting Auth Service on :3001..."
(
  cd "$SCRIPT_DIR/auth-service"
  export PORT=3001
  export POSTGRES_DB=auth_db
  node src/index.js 2>&1 | sed 's/^/[AUTH]   /'
) > "$LOG_DIR/auth.log" 2>&1 &
AUTH_PID=$!

sleep 2

# ── 3. Booking Service (Node.js) — Port 3002 ──────────
echo "[3/6] Starting Booking Service on :3002..."
(
  cd "$SCRIPT_DIR/booking-service"
  export PORT=3002
  export POSTGRES_DB=booking_db
  export TRAIN_SERVICE_URL=http://localhost:8001
  export PAYMENT_SERVICE_URL=http://localhost:3003
  node src/index.js 2>&1 | sed 's/^/[BOOK]   /'
) > "$LOG_DIR/booking.log" 2>&1 &
BOOKING_PID=$!

sleep 2

# ── 4. Payment Service (Node.js) — Port 3003 ──────────
echo "[4/6] Starting Payment Service on :3003..."
(
  cd "$SCRIPT_DIR/payment-service"
  export PORT=3003
  export POSTGRES_DB=booking_db
  export AUTH_SERVICE_URL=http://localhost:3001
  node src/index.js 2>&1 | sed 's/^/[PAY]    /'
) > "$LOG_DIR/payment.log" 2>&1 &
PAYMENT_PID=$!

sleep 1

# ── 5. Notification Service (Node.js) — Port 3004 ─────
echo "[5/6] Starting Notification Service on :3004..."
(
  cd "$SCRIPT_DIR/notification-service"
  export PORT=3004
  node src/index.js 2>&1 | sed 's/^/[NOTIF]  /'
) > "$LOG_DIR/notification.log" 2>&1 &
NOTIF_PID=$!

sleep 1

# ── 6. Gateway SSR (Node.js) — Port 3000 ──────────────
echo "[6/6] Starting Gateway on :3000..."
(
  cd "$SCRIPT_DIR/gateway"
  export PORT=3000
  export AUTH_SERVICE_URL=http://localhost:3001
  export TRAIN_SERVICE_URL=http://localhost:8001
  export BOOKING_SERVICE_URL=http://localhost:3002
  export PAYMENT_SERVICE_URL=http://localhost:3003
  export SESSION_SECRET=irctc-session-secret-local
  node server.js 2>&1 | sed 's/^/[GW]     /'
) > "$LOG_DIR/gateway.log" 2>&1 &
GW_PID=$!

# Wait for services to start
sleep 5

# ── Health Checks ──────────────────────────────────────
echo ""
echo "═══════════════════════════════════════════════════════"
echo "  Health Checks:"
echo "═══════════════════════════════════════════════════════"

check_health() {
  local name=$1 url=$2
  if curl -sf "$url" > /dev/null 2>&1; then
    echo "  ✓ $name"
  else
    echo "  ✗ $name (may still be starting...)"
  fi
}

check_health "Auth Service     :3001" "http://localhost:3001/health"
check_health "Train Service    :8001" "http://localhost:8001/health/"
check_health "Booking Service  :3002" "http://localhost:3002/health"
check_health "Payment Service  :3003" "http://localhost:3003/health"
check_health "Notification     :3004" "http://localhost:3004/health"
check_health "Gateway          :3000" "http://localhost:3000/health"

echo ""
echo "═══════════════════════════════════════════════════════"
echo "  🌐 Open in browser: http://localhost:3000"
echo ""
echo "  Logs:  tail -f logs/*.log"
echo "  Stop:  Ctrl+C"
echo "═══════════════════════════════════════════════════════"
echo ""
echo "  Tailing combined logs (Ctrl+C to stop all)..."
echo ""

# Tail all logs
tail -f "$LOG_DIR"/*.log 2>/dev/null

# Wait for background processes
wait
